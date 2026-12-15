import type { StopListItem } from "@rearview/shared";

export function statusLabel(stop: StopListItem): string {
  if (stop.status === "interrupted") {
    return stop.summaryReady ? "Interrupted · Summary ready" : "Interrupted";
  }
  return stop.summaryReady ? "Summary ready" : "In progress";
}
