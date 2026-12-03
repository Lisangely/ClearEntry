import { describe, expect, it } from "vitest";
import {
  boxesIntersect,
  clientPointToNormalized,
  mergeNormalizedBoxes,
  normalizedBoxFromPoints,
} from "./selection-coordinates";

describe("selection coordinates", () => {
  it("normalizes client points inside a page rect", () => {
    const rect = {
      left: 100,
      top: 50,
      width: 200,
      height: 100,
    } as DOMRect;
    expect(clientPointToNormalized(100, 50, rect)).toEqual({ x: 0, y: 0 });
    expect(clientPointToNormalized(200, 100, rect)).toEqual({ x: 0.5, y: 0.5 });
    expect(clientPointToNormalized(300, 150, rect)).toEqual({ x: 1, y: 1 });
  });

  it("clamps points outside the page", () => {
    const rect = { left: 0, top: 0, width: 100, height: 100 } as DOMRect;
    expect(clientPointToNormalized(-10, 120, rect)).toEqual({ x: 0, y: 1 });
  });

  it("builds a normalized box from drag points", () => {
    const box = normalizedBoxFromPoints({ x: 0.4, y: 0.6 }, { x: 0.1, y: 0.2 });
    expect(box.x).toBeCloseTo(0.1);
    expect(box.y).toBeCloseTo(0.2);
    expect(box.width).toBeCloseTo(0.3);
    expect(box.height).toBeCloseTo(0.4);
  });

  it("detects intersecting OCR boxes", () => {
    expect(
      boxesIntersect(
        { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
        { x: 0.2, y: 0.2, width: 0.2, height: 0.2 },
      ),
    ).toBe(true);
    expect(
      boxesIntersect(
        { x: 0.1, y: 0.1, width: 0.1, height: 0.1 },
        { x: 0.5, y: 0.5, width: 0.1, height: 0.1 },
      ),
    ).toBe(false);
  });

  it("merges multiple boxes", () => {
    const box = mergeNormalizedBoxes([
      { x: 0.1, y: 0.1, width: 0.1, height: 0.1 },
      { x: 0.3, y: 0.2, width: 0.1, height: 0.2 },
    ]);
    expect(box?.x).toBeCloseTo(0.1);
    expect(box?.y).toBeCloseTo(0.1);
    expect(box?.width).toBeCloseTo(0.3);
    expect(box?.height).toBeCloseTo(0.3);
  });
});

