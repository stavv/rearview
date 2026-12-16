export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * True for a tap on the dimmed backdrop. A tap on the sheet's own padding also targets the
 * dialog element, so the point is checked against the sheet's box.
 */
export function isBackdropTap(
  targetIsDialog: boolean,
  point: { x: number; y: number },
  box: Box,
): boolean {
  if (!targetIsDialog) return false;
  return (
    point.x < box.left ||
    point.x > box.right ||
    point.y < box.top ||
    point.y > box.bottom
  );
}
