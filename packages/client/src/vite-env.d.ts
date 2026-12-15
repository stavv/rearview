/// <reference types="vite/client" />

// Typed explicitly: Vite's own fallback types unknown VITE_ keys as `any`.
interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY: string | undefined;
  readonly VITE_FIREBASE_AUTH_DOMAIN: string | undefined;
  readonly VITE_FIREBASE_PROJECT_ID: string | undefined;
}
