import { createCanvas } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { preprocessOcrImage } from "./image-preprocess";

function makePng(width: number, height: number, shade = 180) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#111111";
  ctx.fillRect(10, 10, Math.max(4, width / 4), Math.max(4, height / 8));
  return canvas.toBuffer("image/png");
}

describe("OCR image preprocessing", () => {
  it("upscales small images and records applied transforms", async () => {
    const input = makePng(400, 300, 120);
    const result = await preprocessOcrImage(input, {
      enabled: true,
      grayscale: true,
      contrast: true,
      upscaleMinWidth: 800,
      threshold: false,
      adaptive: false,
    });
    expect(result.width).toBeGreaterThanOrEqual(800);
    expect(result.applied.some((item) => item.startsWith("upscale_"))).toBe(
      true,
    );
    expect(result.applied).toContain("grayscale");
    expect(result.buffer.subarray(0, 8).toString("hex")).toBe(
      "89504e470d0a1a0a",
    );
  });

  it("skips aggressive transforms when adaptive contrast is already high", async () => {
    const input = makePng(1600, 1200, 240);
    // Force high contrast content
    const canvas = createCanvas(1600, 1200);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 1600, 1200);
    ctx.fillStyle = "#000000";
    ctx.fillRect(100, 100, 600, 400);
    const highContrast = canvas.toBuffer("image/png");

    const result = await preprocessOcrImage(highContrast, {
      enabled: true,
      grayscale: true,
      contrast: true,
      upscaleMinWidth: 1400,
      threshold: true,
      adaptive: true,
    });
    expect(result.applied).not.toContain("threshold");
    expect(result.width).toBe(1600);
    void input;
  });

  it("can disable preprocessing entirely", async () => {
    const input = makePng(500, 400);
    const result = await preprocessOcrImage(input, {
      enabled: false,
      grayscale: true,
      contrast: true,
      upscaleMinWidth: 1400,
      threshold: true,
      adaptive: true,
    });
    expect(result.applied).toEqual([]);
    expect(result.width).toBe(500);
  });
});
