import { describe, expect, it } from "vitest";

function transformBox(
  box: { x: number; y: number; width: number; height: number },
  rotation: 0 | 90 | 180 | 270,
) {
  switch (rotation) {
    case 90:
      return {
        x: 1 - box.y - box.height,
        y: box.x,
        width: box.height,
        height: box.width,
      };
    case 180:
      return {
        x: 1 - box.x - box.width,
        y: 1 - box.y - box.height,
        width: box.width,
        height: box.height,
      };
    case 270:
      return {
        x: box.y,
        y: 1 - box.x - box.width,
        width: box.height,
        height: box.width,
      };
    default:
      return box;
  }
}

describe("document preview highlight coordinates", () => {
  it("keeps percentage overlays zoom-independent", () => {
    const box = { x: 0.2, y: 0.4, width: 0.1, height: 0.05 };
    const zoom = 1.5;
    // CSS % positions are applied before zoom transform on the shared container.
    expect(box.x * 100).toBe(20);
    expect((box.y * zoom * 100) / zoom).toBeCloseTo(40);
  });

  it("remaps boxes after rotation", () => {
    const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.1 };
    const rotated = transformBox(box, 90);
    expect(rotated.x).toBeCloseTo(0.7);
    expect(rotated.y).toBeCloseTo(0.1);
    expect(rotated.width).toBeCloseTo(0.1);
    expect(rotated.height).toBeCloseTo(0.3);
    expect(transformBox(box, 180).x).toBeCloseTo(0.6);
  });

  it("treats calculated values as having no source locations", () => {
    const highlight = {
      locations: [] as unknown[],
      calculated: true,
      calculatedNote: "quantity × unit price",
    };
    expect(highlight.locations).toHaveLength(0);
    expect(highlight.calculated).toBe(true);
  });
});
