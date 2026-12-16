import { describe, expect, it } from "vitest";
import { type Api, ApiError } from "../api/api";
import { isDeletedOnServer, resendPending } from "./resend";
import type { LocalBuffer, StoredEncounter, StoredWindow } from "./store";

/** An in-memory buffer holding one stop with one unsent window. */
function memoryBuffer(encounter: StoredEncounter): {
  buffer: LocalBuffer;
  forgotten: string[];
} {
  const forgotten: string[] = [];
  let encounters = [encounter];
  const window: StoredWindow = {
    encounterId: encounter.encounterId,
    seq: 0,
    tStartMs: 0,
    tEndMs: 5000,
    wav: new ArrayBuffer(4),
    savedAt: 0,
  };
  const none = async (): Promise<void> => undefined;
  return {
    forgotten,
    buffer: {
      putEncounter: none,
      updateEncounter: none,
      deleteEncounter: none,
      forgetEncounter: async (id) => {
        forgotten.push(id);
        encounters = encounters.filter((e) => e.encounterId !== id);
      },
      clear: none,
      encounters: async () => encounters,
      putWindow: none,
      deleteWindow: none,
      windowsAfter: async () => [window],
      countWindows: async () => (encounters.length > 0 ? 1 : 0),
    },
  };
}

function refusingApi(status: number): Api {
  const refuse = async (): Promise<never> => {
    throw new ApiError(status, `HTTP ${status}`);
  };
  return {
    createEncounter: refuse,
    listStops: refuse,
    getSummary: refuse,
    getAudio: refuse,
    deleteStop: refuse,
    deleteAccount: refuse,
    checkSignature: refuse,
    putSignature: refuse,
  };
}

const stop: StoredEncounter = {
  encounterId: "e1",
  ownerUid: "alice",
  startedAt: 0,
  stoppedByUser: true,
  endSent: false,
};

describe("resendPending", () => {
  it("drops the audio of a stop the server says is gone", async () => {
    const { buffer, forgotten } = memoryBuffer(stop);
    await resendPending({
      api: refusingApi(404),
      buffer,
      ownerUid: "alice",
      activeEncounterId: null,
    });
    expect(forgotten).toEqual(["e1"]);
  });

  it("keeps the audio when the server refuses for another reason", async () => {
    const { buffer, forgotten } = memoryBuffer(stop);
    await resendPending({
      api: refusingApi(403),
      buffer,
      ownerUid: "alice",
      activeEncounterId: null,
    });
    expect(forgotten).toEqual([]);
  });
});

describe("isDeletedOnServer", () => {
  it("is true only for a 404", () => {
    expect(isDeletedOnServer(new ApiError(404, "x"))).toBe(true);
    expect(isDeletedOnServer(new ApiError(500, "x"))).toBe(false);
    expect(isDeletedOnServer(new Error("x"))).toBe(false);
  });
});
