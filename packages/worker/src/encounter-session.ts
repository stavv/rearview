import { DurableObject } from "cloudflare:workers";

/** One per encounter: live WebSocket, incident log, audio intake. Implemented in track A. */
export class EncounterSession extends DurableObject<Env> {}
