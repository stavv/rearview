/** True when Rearview runs from the Home Screen (installed PWA). */
export function isStandalone(): boolean {
  if (window.matchMedia("(display-mode: standalone)").matches) return true;
  // iOS Safari before display-mode support: a non-standard flag.
  return "standalone" in navigator && navigator.standalone === true;
}
