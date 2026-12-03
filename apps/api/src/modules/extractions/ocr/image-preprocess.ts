import {
  createCanvas,
  loadImage,
  type Canvas,
  type Image,
} from "@napi-rs/canvas";
import type { OcrPreprocessOptions } from "./types";

export const DEFAULT_OCR_PREPROCESS: OcrPreprocessOptions = {
  enabled: true,
  grayscale: true,
  contrast: true,
  upscaleMinWidth: 1400,
  threshold: false,
  adaptive: true,
};

function clampByte(value: number) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function readJpegOrientation(buffer: Buffer): number | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 8 < buffer.length) {
    if (buffer[offset] !== 0xff) break;
    const marker = buffer[offset + 1]!;
    const size = buffer.readUInt16BE(offset + 2);
    if (marker === 0xe1 && size >= 8) {
      const exifHeader = buffer.subarray(offset + 4, offset + 10).toString("ascii");
      if (exifHeader.startsWith("Exif")) {
        const tiffStart = offset + 10;
        if (tiffStart + 8 >= buffer.length) return null;
        const little = buffer.toString("ascii", tiffStart, tiffStart + 2) === "II";
        const read16 = (pos: number) =>
          little ? buffer.readUInt16LE(pos) : buffer.readUInt16BE(pos);
        const read32 = (pos: number) =>
          little ? buffer.readUInt32LE(pos) : buffer.readUInt32BE(pos);
        const ifdOffset = read32(tiffStart + 4);
        const ifdStart = tiffStart + ifdOffset;
        if (ifdStart + 2 >= buffer.length) return null;
        const entries = read16(ifdStart);
        for (let i = 0; i < entries; i += 1) {
          const entry = ifdStart + 2 + i * 12;
          if (entry + 12 > buffer.length) break;
          const tag = read16(entry);
          if (tag === 0x0112) {
            return read16(entry + 8);
          }
        }
      }
    }
    if (size < 2) break;
    offset += 2 + size;
  }
  return null;
}

function applyOrientation(
  image: Image,
  orientation: number | null,
): { canvas: Canvas; applied: string[] } {
  const applied: string[] = [];
  const width = image.width;
  const height = image.height;
  const swap = orientation === 5 || orientation === 6 || orientation === 7 || orientation === 8;
  const canvas: Canvas = createCanvas(
    swap ? height : width,
    swap ? width : height,
  );
  const ctx = canvas.getContext("2d");
  ctx.save();
  switch (orientation) {
    case 2:
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
      applied.push("orientation_flip_h");
      break;
    case 3:
      ctx.translate(width, height);
      ctx.rotate(Math.PI);
      applied.push("orientation_180");
      break;
    case 4:
      ctx.translate(0, height);
      ctx.scale(1, -1);
      applied.push("orientation_flip_v");
      break;
    case 5:
      ctx.rotate(0.5 * Math.PI);
      ctx.scale(1, -1);
      applied.push("orientation_5");
      break;
    case 6:
      ctx.rotate(0.5 * Math.PI);
      ctx.translate(0, -height);
      applied.push("orientation_90_cw");
      break;
    case 7:
      ctx.rotate(0.5 * Math.PI);
      ctx.translate(width, -height);
      ctx.scale(-1, 1);
      applied.push("orientation_7");
      break;
    case 8:
      ctx.rotate(-0.5 * Math.PI);
      ctx.translate(-width, 0);
      applied.push("orientation_90_ccw");
      break;
    default:
      break;
  }
  ctx.drawImage(image, 0, 0);
  ctx.restore();
  return { canvas, applied };
}

function estimateContrast(data: Uint8ClampedArray) {
  let min = 255;
  let max = 0;
  for (let i = 0; i < data.length; i += 16) {
    const gray = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
    if (gray < min) min = gray;
    if (gray > max) max = gray;
  }
  return max - min;
}

/**
 * Lightweight OCR image preprocessing using @napi-rs/canvas.
 * Preserves original bytes; returns a new PNG buffer.
 * Full geometric deskew is not implemented without OpenCV — documented as limitation.
 */
export async function preprocessOcrImage(
  imageBuffer: Buffer,
  options: OcrPreprocessOptions = DEFAULT_OCR_PREPROCESS,
): Promise<{ buffer: Buffer; applied: string[]; width: number; height: number }> {
  if (!options.enabled) {
    const image = await loadImage(imageBuffer);
    return {
      buffer: imageBuffer,
      applied: [],
      width: image.width,
      height: image.height,
    };
  }

  const orientation = readJpegOrientation(imageBuffer);
  const image = await loadImage(imageBuffer);
  const oriented = applyOrientation(image, orientation);
  let canvas: Canvas = oriented.canvas;
  const applied = [...oriented.applied];

  let width = canvas.width;
  let height = canvas.height;

  if (options.upscaleMinWidth > 0 && width < options.upscaleMinWidth) {
    const scale = options.upscaleMinWidth / width;
    const next: Canvas = createCanvas(
      Math.round(width * scale),
      Math.round(height * scale),
    );
    const ctx = next.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(canvas, 0, 0, next.width, next.height);
    canvas = next;
    width = canvas.width;
    height = canvas.height;
    applied.push(`upscale_${scale.toFixed(2)}`);
  }

  const ctx = canvas.getContext("2d");
  const imageData = ctx.getImageData(0, 0, width, height);
  const data = imageData.data;
  const contrastSpan = estimateContrast(data);
  const alreadyReadable = options.adaptive && contrastSpan >= 140;

  if (alreadyReadable && !orientation) {
    // Keep mild grayscale only when requested; skip aggressive transforms.
    if (!options.grayscale) {
      return {
        buffer: canvas.toBuffer("image/png"),
        applied,
        width,
        height,
      };
    }
  }

  if (options.grayscale || options.contrast || options.threshold) {
    let min = 255;
    let max = 0;
    const gray = new Float32Array(width * height);
    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      const value = 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
      gray[p] = value;
      if (value < min) min = value;
      if (value > max) max = value;
    }

    const span = Math.max(1, max - min);
    let thresholdValue = 0;
    if (options.threshold && !(options.adaptive && contrastSpan >= 160)) {
      // Simple mean threshold (Otsu-lite) — only when contrast is weak.
      let sum = 0;
      for (let i = 0; i < gray.length; i += 1) sum += gray[i]!;
      thresholdValue = sum / gray.length;
      applied.push("threshold");
    }

    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      let value = gray[p]!;
      if (options.contrast && !(options.adaptive && contrastSpan >= 160)) {
        value = ((value - min) / span) * 255;
      }
      if (options.grayscale) {
        // no-op beyond gray conversion
      }
      if (options.threshold && thresholdValue > 0) {
        value = value >= thresholdValue ? 255 : 0;
      }
      const byte = clampByte(value);
      data[i] = byte;
      data[i + 1] = byte;
      data[i + 2] = byte;
    }

    if (options.grayscale) applied.push("grayscale");
    if (options.contrast && !(options.adaptive && contrastSpan >= 160)) {
      applied.push("contrast");
    }
    ctx.putImageData(imageData, 0, 0);
  }

  if (orientation == null && applied.length === 0) {
    applied.push("passthrough");
  }

  return {
    buffer: canvas.toBuffer("image/png"),
    applied: [...new Set(applied)],
    width,
    height,
  };
}

export type PreprocessVariantName =
  | "default"
  | "contrast_threshold"
  | "upscale_only"
  | "grayscale_soft";

export interface PreprocessVariantResult {
  name: PreprocessVariantName;
  buffer: Buffer;
  applied: string[];
  width: number;
  height: number;
}

/**
 * Produce a small set of preprocessing variants for poor first-pass OCR.
 * Original bytes are never mutated; each variant is a new PNG buffer.
 * Geometric deskew is not available without OpenCV — callers should document
 * that limitation when orientation EXIF is absent and pages remain skewed.
 */
export async function preprocessOcrImageVariants(
  imageBuffer: Buffer,
  base: OcrPreprocessOptions = DEFAULT_OCR_PREPROCESS,
): Promise<PreprocessVariantResult[]> {
  const variants: Array<{
    name: PreprocessVariantName;
    options: OcrPreprocessOptions;
  }> = [
    {
      name: "default",
      options: { ...base, enabled: true },
    },
    {
      name: "contrast_threshold",
      options: {
        ...base,
        enabled: true,
        grayscale: true,
        contrast: true,
        threshold: true,
        adaptive: false,
      },
    },
    {
      name: "upscale_only",
      options: {
        ...base,
        enabled: true,
        grayscale: false,
        contrast: false,
        threshold: false,
        upscaleMinWidth: Math.max(base.upscaleMinWidth, 1800),
        adaptive: true,
      },
    },
    {
      name: "grayscale_soft",
      options: {
        ...base,
        enabled: true,
        grayscale: true,
        contrast: false,
        threshold: false,
        adaptive: true,
      },
    },
  ];

  const results: PreprocessVariantResult[] = [];
  for (const variant of variants) {
    const processed = await preprocessOcrImage(imageBuffer, variant.options);
    results.push({
      name: variant.name,
      buffer: processed.buffer,
      applied: [...processed.applied, `variant:${variant.name}`],
      width: processed.width,
      height: processed.height,
    });
  }
  return results;
}
