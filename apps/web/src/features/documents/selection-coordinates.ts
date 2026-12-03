import type { SourceBoundingBox } from "@clearentry/shared";

export type NormalizedBox = SourceBoundingBox;

/**
 * Convert a pointer position inside a page element's axis-aligned box
 * into normalized document coordinates [0,1]. Rotation must be 0 for
 * reliable mapping (selection mode resets rotation).
 */
export function clientPointToNormalized(
  clientX: number,
  clientY: number,
  pageRect: DOMRect,
): { x: number; y: number } {
  if (pageRect.width <= 0 || pageRect.height <= 0) {
    return { x: 0, y: 0 };
  }
  const x = (clientX - pageRect.left) / pageRect.width;
  const y = (clientY - pageRect.top) / pageRect.height;
  return {
    x: clamp01(x),
    y: clamp01(y),
  };
}

export function normalizedBoxFromPoints(
  a: { x: number; y: number },
  b: { x: number; y: number },
): NormalizedBox {
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const right = Math.max(a.x, b.x);
  const bottom = Math.max(a.y, b.y);
  return {
    x: clamp01(left),
    y: clamp01(top),
    width: clamp01(right - left),
    height: clamp01(bottom - top),
  };
}

export function boxesIntersect(
  a: NormalizedBox,
  b: NormalizedBox,
  minOverlap = 0.15,
): boolean {
  const ax2 = a.x + a.width;
  const ay2 = a.y + a.height;
  const bx2 = b.x + b.width;
  const by2 = b.y + b.height;
  const ix = Math.max(0, Math.min(ax2, bx2) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(ay2, by2) - Math.max(a.y, b.y));
  const intersection = ix * iy;
  if (intersection <= 0) return false;
  const smaller = Math.max(1e-9, Math.min(a.width * a.height, b.width * b.height));
  return intersection / smaller >= minOverlap;
}

export function mergeNormalizedBoxes(boxes: NormalizedBox[]): NormalizedBox | null {
  if (boxes.length === 0) return null;
  const minX = Math.min(...boxes.map((box) => box.x));
  const minY = Math.min(...boxes.map((box) => box.y));
  const maxX = Math.max(...boxes.map((box) => box.x + box.width));
  const maxY = Math.max(...boxes.map((box) => box.y + box.height));
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value));
}
