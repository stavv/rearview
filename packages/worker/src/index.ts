import { firebaseKeyGetter } from "./http/auth/firebase-keys";
import { handleRequest } from "./http/router";

export { UserAccount } from "./account/user-account";
export { EncounterSession } from "./session/encounter-session";
export { EncounterSummary } from "./summary/encounter-summary";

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
