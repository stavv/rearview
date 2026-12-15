import { firebaseKeyGetter } from "./auth";
import { handleRequest } from "./router";

export { EncounterSession } from "./encounter-session";
export { EncounterSummary } from "./encounter-summary";
export { UserAccount } from "./user-account";

// Module scope, so the certificate cache lives as long as the isolate.
const getKey = firebaseKeyGetter();

export default {
  fetch(request, env): Promise<Response> {
    return handleRequest(request, env, {
      projectId: env.FIREBASE_PROJECT_ID,
      getKey,
    });
  },
} satisfies ExportedHandler<Env>;
