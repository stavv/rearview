import "./style.css";
import { App } from "./app";
import { AuthService } from "./auth";
import { readConfig } from "./config";
import { messageScreen } from "./screens/signin";
import { LocalBuffer } from "./store";

async function boot(root: HTMLElement): Promise<void> {
  const config = readConfig();
  if (!config.ok) {
    root.replaceChildren(
      messageScreen(
        "Rearview",
        "Rearview isn't configured yet.",
        `Missing: ${config.missing.join(", ")}. Copy packages/client/.env.example to .env and fill it in.`,
      ).el,
    );
    return;
  }
  registerServiceWorker();
  let buffer: LocalBuffer | null = null;
  try {
    buffer = await LocalBuffer.open();
  } catch (error) {
    console.error("IndexedDB unavailable", error);
  }
  new App(root, new AuthService(config.firebase), buffer);
}

function registerServiceWorker(): void {
  // Dev serves modules straight from source; only the built app has /sw.js.
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
    console.error("Service worker registration failed", error);
  });
}

const root = document.getElementById("app");
if (!root) throw new Error("#app element missing from index.html");
boot(root).catch((error: unknown) => {
  console.error("Rearview failed to start", error);
  root.textContent = "Rearview failed to start. Reload the page.";
});
