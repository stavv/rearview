import { DurableObject } from "cloudflare:workers";

/** One per user ID: the user's list of stops. Implemented in track A. */
export class UserAccount extends DurableObject<Env> {}
