import {
  apiPaths,
  type CreateEncounterResponse,
  type EncounterSummary,
  type ListStopsResponse,
  type ParseResult,
  type SignatureCheck,
} from "@rearview/shared";
import { parseSignatureCheckResponse } from "./parse/signature";
import {
  parseCreateEncounterResponse,
  parseListStopsResponse,
} from "./parse/stops";
import { parseEncounterSummary } from "./parse/summary";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Supplies the Firebase ID token. `forceRefresh` asks Firebase for a new one. */
export type TokenSource = (forceRefresh: boolean) => Promise<string>;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface Api {
  createEncounter(encounterId: string): Promise<CreateEncounterResponse>;
  listStops(): Promise<ListStopsResponse>;
  /** Null while the summary isn't ready (404). */
  getSummary(encounterId: string): Promise<EncounterSummary | null>;
  getAudio(encounterId: string, seq: number): Promise<Blob>;
  /** Deletes the stop for good. ApiError 409 while it is still recording. */
  deleteStop(encounterId: string): Promise<void>;
  /** Deletes every stop of the user on the server. */
  deleteAccount(): Promise<void>;
  /** Asks the server whether a recording holds the voice signature phrase. Stores nothing. */
  checkSignature(wav: Uint8Array<ArrayBuffer>): Promise<SignatureCheck>;
  /** Gives the stop its copy of the voice signature, for the summary. */
  putSignature(
    encounterId: string,
    wav: Uint8Array<ArrayBuffer>,
  ): Promise<void>;
}

export function createApi(
  getToken: TokenSource,
  fetchFn: FetchLike = (input, init) => fetch(input, init),
): Api {
  /** Sends the Bearer token; on 401 refreshes it once and retries. */
  async function authedFetch(
    path: string,
    init: RequestInit = {},
  ): Promise<Response> {
    const send = async (forceRefresh: boolean): Promise<Response> => {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${await getToken(forceRefresh)}`);
      return fetchFn(path, { ...init, headers });
    };
    const first = await send(false);
    if (first.status !== 401) return first;
    await first.body?.cancel();
    return send(true);
  }

  async function readJson<T>(
    response: Response,
    parse: (value: unknown) => ParseResult<T>,
  ): Promise<T> {
    if (!response.ok) {
      throw new ApiError(response.status, `HTTP ${response.status}`);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ApiError(response.status, "response is not JSON");
    }
    const parsed = parse(body);
    if (!parsed.ok) {
      throw new ApiError(response.status, `bad response: ${parsed.error}`);
    }
    return parsed.value;
  }

  return {
    async createEncounter(encounterId) {
      const response = await authedFetch(apiPaths.encounter(encounterId), {
        method: "POST",
      });
      return readJson(response, parseCreateEncounterResponse);
    },

    async listStops() {
      return readJson(
        await authedFetch(apiPaths.encounters()),
        parseListStopsResponse,
      );
    },

    async getSummary(encounterId) {
      const response = await authedFetch(apiPaths.summary(encounterId));
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }
      return readJson(response, parseEncounterSummary);
    },

    async getAudio(encounterId, seq) {
      const response = await authedFetch(apiPaths.audio(encounterId, seq));
      if (!response.ok) {
        throw new ApiError(response.status, `HTTP ${response.status}`);
      }
      return response.blob();
    },

    async deleteStop(encounterId) {
      await expectNoContent(
        await authedFetch(apiPaths.encounter(encounterId), {
          method: "DELETE",
        }),
      );
    },

    async deleteAccount() {
      await expectNoContent(
        await authedFetch(apiPaths.account(), { method: "DELETE" }),
      );
    },

    async checkSignature(wav) {
      const response = await authedFetch(apiPaths.signatureCheck(), {
        method: "POST",
        headers: { "content-type": "audio/wav" },
        body: wav,
      });
      return (await readJson(response, parseSignatureCheckResponse)).result;
    },

    async putSignature(encounterId, wav) {
      await expectNoContent(
        await authedFetch(apiPaths.signature(encounterId), {
          method: "PUT",
          headers: { "content-type": "audio/wav" },
          body: wav,
        }),
      );
    },
  };
}

async function expectNoContent(response: Response): Promise<void> {
  await response.body?.cancel();
  if (!response.ok) {
    throw new ApiError(response.status, `HTTP ${response.status}`);
  }
}

/** The WebSocket URL for an encounter, on the page's own host. */
export function socketUrl(
  encounterId: string,
  ticket: string,
  ticketParam: string,
  pageUrl: string,
): string {
  const url = new URL(apiPaths.socket(encounterId), pageUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set(ticketParam, ticket);
  return url.toString();
}
