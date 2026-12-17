import { env } from "cloudflare:test";
import {
  SIGNATURE_MAX_MS,
  SIGNATURE_PHRASE,
  type SignatureCheckResponse,
} from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { SIGNATURE_CHECKS_PER_DAY } from "../../src/account/user-account";
import { encodeWav } from "../../src/audio/wav";
import { signatureKey } from "../../src/config";
import { handleRequest } from "../../src/http/router";
import {
  acceptSignatureUnchecked,
  checkSignature,
  type DailyChecks,
} from "../../src/http/routes/signature";
import type { SpeechToText } from "../../src/speech/whisper";
import { tone } from "../fixtures/audio";
import { signToken, testAuth } from "../fixtures/tokens";

const ORIGIN = "https://rearview.test";

function checkRequest(wav: Uint8Array): Request {
  return new Request(`${ORIGIN}/api/signature/check`, {
    method: "POST",
    body: wav,
  });
}

/** Daily checks with `left` remaining, counting what is given back. */
function dailyChecks(left: number): DailyChecks & { givenBack: () => number } {
  let givenBack = 0;
  return {
    take: async () => left-- > 0,
    giveBack: async () => {
      givenBack++;
    },
    givenBack: () => givenBack,
  };
}

/** The route with a user who has checks left today. */
function check(request: Request, stt: SpeechToText): Promise<Response> {
  return checkSignature(request, stt, dailyChecks(5));
}

/** STT that hears `text` as one word, and counts its calls. */
function hearing(text: string): { stt: SpeechToText; calls: () => number } {
  let calls = 0;
  return {
    stt: async () => {
      calls++;
      return [{ text, startMs: 0, endMs: 1000 }];
    },
    calls: () => calls,
  };
}

async function authed(
  path: string,
  init: RequestInit,
  uid: string,
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${await signToken(uid)}`);
  return handleRequest(
    new Request(`${ORIGIN}${path}`, { ...init, headers }),
    env,
    testAuth,
  );
}

const speech = encodeWav(tone(12_000, 0.2));

describe("POST /api/signature/check", () => {
  it("accepts a recording that holds the phrase", async () => {
    const { stt } = hearing(SIGNATURE_PHRASE);
    const response = await check(checkRequest(speech), stt);
    expect(response.status).toBe(200);
    expect(await response.json<SignatureCheckResponse>()).toEqual({
      result: "accepted",
    });
  });

  it("answers unclear when too little of the phrase was heard", async () => {
    const { stt } = hearing("Hello officer");
    const response = await check(checkRequest(speech), stt);
    expect(await response.json<SignatureCheckResponse>()).toEqual({
      result: "unclear",
    });
  });

  it("answers quiet without calling speech-to-text", async () => {
    const short = hearing(SIGNATURE_PHRASE);
    const response = await check(
      checkRequest(encodeWav(tone(2000, 0.2))),
      short.stt,
    );
    expect(await response.json<SignatureCheckResponse>()).toEqual({
      result: "quiet",
    });
    expect(short.calls()).toBe(0);
  });

  it("answers 502 when speech-to-text fails, and gives the check back", async () => {
    const failing: SpeechToText = async () => {
      throw new Error("3040: capacity");
    };
    const checks = dailyChecks(5);
    const response = await checkSignature(
      checkRequest(speech),
      failing,
      checks,
    );
    expect(response.status).toBe(502);
    expect(checks.givenBack()).toBe(1);
  });

  it("answers 429 when the daily AI allocation is used up", async () => {
    const overQuota: SpeechToText = async () => {
      throw new Error(
        "4006: you have used up your daily free allocation of 10,000 neurons",
      );
    };
    const response = await check(checkRequest(speech), overQuota);
    expect(response.status).toBe(429);
  });

  it("refuses a body that isn't 16 kHz mono WAV, and one that is too long", async () => {
    const { stt } = hearing(SIGNATURE_PHRASE);
    const bad = await check(checkRequest(new Uint8Array([1, 2, 3])), stt);
    expect(bad.status).toBe(400);
    const long = await check(
      checkRequest(encodeWav(tone(SIGNATURE_MAX_MS + 1000, 0.2))),
      stt,
    );
    expect(long.status).toBe(413);
  });

  it("answers 429 without calling speech-to-text when today's checks are used up", async () => {
    const { stt, calls } = hearing(SIGNATURE_PHRASE);
    const response = await checkSignature(
      checkRequest(speech),
      stt,
      dailyChecks(0),
    );
    expect(response.status).toBe(429);
    expect(calls()).toBe(0);
  });

  it("stops reading a chunked body without content-length at the size limit", async () => {
    const { stt, calls } = hearing(SIGNATURE_PHRASE);
    const chunk = new Uint8Array(64 * 1024);
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent++;
        controller.enqueue(chunk);
      },
    });
    const response = await check(
      new Request(`${ORIGIN}/api/signature/check`, {
        method: "POST",
        body: endless,
      }),
      stt,
    );
    expect(response.status).toBe(413);
    expect(calls()).toBe(0);
    // About 1 MB allowed: the reader stopped soon after, not at the end of an endless body.
    expect(sent).toBeLessThan(40);
  });

  it("requires a token and POST", async () => {
    const anonymous = await handleRequest(checkRequest(speech), env, testAuth);
    expect(anonymous.status).toBe(401);
    const get = await authed(
      "/api/signature/check",
      { method: "GET" },
      "alice",
    );
    expect(get.status).toBe(405);
  });
});

describe("POST /api/signature/check with SIGNATURE_CHECK off", () => {
  it("accepts speech without speech-to-text or the daily limit", async () => {
    const response = await acceptSignatureUnchecked(checkRequest(speech));
    expect(response.status).toBe(200);
    const body: SignatureCheckResponse = await response.json();
    expect(body.result).toBe("accepted");
  });

  it("still answers quiet for silence, and refuses a bad body", async () => {
    const silent = await acceptSignatureUnchecked(
      checkRequest(encodeWav(tone(12_000, 0))),
    );
    const body: SignatureCheckResponse = await silent.json();
    expect(body.result).toBe("quiet");
    const bad = await acceptSignatureUnchecked(
      checkRequest(new Uint8Array([1, 2, 3])),
    );
    expect(bad.status).toBe(400);
  });

  it("goes through the router when the switch is off, in local dev", async () => {
    const response = await handleRequest(
      checkRequest(speech),
      { ...env, SIGNATURE_CHECK: "off" },
      testAuth,
    );
    expect(response.status).toBe(401);
    const headers = new Headers({
      authorization: `Bearer ${await signToken("bob")}`,
    });
    const accepted = await handleRequest(
      new Request("http://localhost:5173/api/signature/check", {
        method: "POST",
        body: speech,
        headers,
      }),
      { ...env, SIGNATURE_CHECK: "off" },
      testAuth,
    );
    const body: SignatureCheckResponse = await accepted.json();
    expect(body.result).toBe("accepted");
  });
});

describe("UserAccount.takeSignatureCheck", () => {
  it("allows the daily number of checks, then refuses until the next UTC day", async () => {
    const account = env.USER_ACCOUNT.getByName(`user-${crypto.randomUUID()}`);
    const day = Date.UTC(2026, 11, 16, 23, 0);
    for (let i = 0; i < SIGNATURE_CHECKS_PER_DAY; i++) {
      expect(await account.takeSignatureCheck(day)).toBe(true);
    }
    expect(await account.takeSignatureCheck(day)).toBe(false);
    const nextDay = Date.UTC(2026, 11, 17, 0, 1);
    expect(await account.takeSignatureCheck(nextDay)).toBe(true);
  });

  it("lets a check given back be used again", async () => {
    const account = env.USER_ACCOUNT.getByName(`user-${crypto.randomUUID()}`);
    const day = Date.UTC(2026, 11, 16, 12, 0);
    await account.giveBackSignatureCheck(day); // nothing to give back: stays at 0
    for (let i = 0; i < SIGNATURE_CHECKS_PER_DAY; i++) {
      expect(await account.takeSignatureCheck(day)).toBe(true);
    }
    await account.giveBackSignatureCheck(day);
    expect(await account.takeSignatureCheck(day)).toBe(true);
    expect(await account.takeSignatureCheck(day)).toBe(false);
  });
});

describe("PUT /api/encounters/{id}/signature", () => {
  it("stores the stop's copy for the owner only, and deleting the stop removes it", async () => {
    const id = crypto.randomUUID();
    const created = await authed(
      `/api/encounters/${id}`,
      { method: "POST" },
      "alice",
    );
    expect(created.status).toBe(201);

    const other = await authed(
      `/api/encounters/${id}/signature`,
      { method: "PUT", body: speech },
      "mallory",
    );
    expect(other.status).toBe(404);
    expect(await env.AUDIO.head(signatureKey(id))).toBeNull();

    const own = await authed(
      `/api/encounters/${id}/signature`,
      { method: "PUT", body: speech },
      "alice",
    );
    expect(own.status).toBe(204);
    const stored = await env.AUDIO.get(signatureKey(id));
    expect(new Uint8Array((await stored?.arrayBuffer()) ?? [])).toEqual(speech);
    // The audio route serves numbered windows only, never the signature.
    const read = await authed(
      `/api/encounters/${id}/audio/signature`,
      { method: "GET" },
      "alice",
    );
    expect(read.status).toBe(404);

    // A closed stop can be deleted; deletion takes the signature with it.
    const stub = env.ENCOUNTER_SESSION.getByName(id);
    const deleted = await stub.deleteStop("alice", { force: true });
    expect(deleted).toEqual({ ok: true });
    expect(await env.AUDIO.head(signatureKey(id))).toBeNull();
  });

  it("answers 404 for a stop that doesn't exist yet", async () => {
    const response = await authed(
      `/api/encounters/${crypto.randomUUID()}/signature`,
      { method: "PUT", body: speech },
      "alice",
    );
    expect(response.status).toBe(404);
  });
});
