import { env } from "cloudflare:test";
import {
  SIGNATURE_PHRASE,
  type SignatureCheckResponse,
} from "@rearview/shared";
import { describe, expect, it } from "vitest";
import { encodeWav } from "../../src/audio/wav";
import { signatureKey } from "../../src/config";
import { handleRequest } from "../../src/http/router";
import { checkSignature } from "../../src/http/routes/signature";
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
    const response = await checkSignature(checkRequest(speech), stt);
    expect(response.status).toBe(200);
    expect(await response.json<SignatureCheckResponse>()).toEqual({
      result: "accepted",
    });
  });

  it("answers unclear when too little of the phrase was heard", async () => {
    const { stt } = hearing("Hello officer");
    const response = await checkSignature(checkRequest(speech), stt);
    expect(await response.json<SignatureCheckResponse>()).toEqual({
      result: "unclear",
    });
  });

  it("answers quiet without calling speech-to-text", async () => {
    const short = hearing(SIGNATURE_PHRASE);
    const response = await checkSignature(
      checkRequest(encodeWav(tone(2000, 0.2))),
      short.stt,
    );
    expect(await response.json<SignatureCheckResponse>()).toEqual({
      result: "quiet",
    });
    expect(short.calls()).toBe(0);
  });

  it("answers 502 when speech-to-text fails, so the phone can try again", async () => {
    const failing: SpeechToText = async () => {
      throw new Error("3040: capacity");
    };
    const response = await checkSignature(checkRequest(speech), failing);
    expect(response.status).toBe(502);
  });

  it("answers 429 when the daily AI allocation is used up", async () => {
    const overQuota: SpeechToText = async () => {
      throw new Error(
        "4006: you have used up your daily free allocation of 10,000 neurons",
      );
    };
    const response = await checkSignature(checkRequest(speech), overQuota);
    expect(response.status).toBe(429);
  });

  it("refuses a body that isn't 16 kHz mono WAV, and one that is too long", async () => {
    const { stt } = hearing(SIGNATURE_PHRASE);
    const bad = await checkSignature(
      checkRequest(new Uint8Array([1, 2, 3])),
      stt,
    );
    expect(bad.status).toBe(400);
    const long = await checkSignature(
      checkRequest(encodeWav(tone(31_000, 0.2))),
      stt,
    );
    expect(long.status).toBe(413);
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
