import type { FirebaseOptions } from "firebase/app";

export type ConfigResult =
  { ok: true; firebase: FirebaseOptions } | { ok: false; missing: string[] };

/** Reads the Firebase web config that Vite injects from packages/client/.env. */
export function readConfig(): ConfigResult {
  const {
    VITE_FIREBASE_API_KEY: apiKey,
    VITE_FIREBASE_AUTH_DOMAIN: authDomain,
    VITE_FIREBASE_PROJECT_ID: projectId,
  } = import.meta.env;
  if (apiKey && authDomain && projectId) {
    return { ok: true, firebase: { apiKey, authDomain, projectId } };
  }
  const missing: string[] = [];
  if (!apiKey) missing.push("VITE_FIREBASE_API_KEY");
  if (!authDomain) missing.push("VITE_FIREBASE_AUTH_DOMAIN");
  if (!projectId) missing.push("VITE_FIREBASE_PROJECT_ID");
  return { ok: false, missing };
}
