export { EncounterSession } from "./encounter-session";
export { EncounterSummary } from "./encounter-summary";
export { UserAccount } from "./user-account";

// Placeholder router: every request is 404 until the API is implemented in track A.
export default {
  async fetch(): Promise<Response> {
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
