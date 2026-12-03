import { createCanvas, loadImage, type Image } from "@napi-rs/canvas";
import { preprocessOcrImage } from "./image-preprocess";
import {
  createTesseractOcr,
  type LocalOcrEngine,
} from "./tesseract-ocr";

export interface SpatialGridRow {
  rowIndex: number;
  y0: number;
  y1: number;
  pageWidth: number;
  pageHeight: number;
  text: string;
  /** Optional cell texts aligned to detected major columns. */
  cells: string[];
  /** Normalized page bbox for the full row. */
  boundingBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface SpatialGridTableResult {
  rows: SpatialGridRow[];
  gridYs: number[];
  columnXs: number[];
  pageWidth: number;
  pageHeight: number;
  warnings: string[];
}

function darkProjectionY(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  x1: number,
  lumThreshold = 40,
) {
  const values = new Array<number>(height).fill(0);
  for (let y = 0; y < height; y += 1) {
    let dark = 0;
    for (let x = x0; x < x1; x += 3) {
      const i = (y * width + x) * 4;
      const lum =
        0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
      if (lum < lumThreshold) dark += 1;
    }
    values[y] = dark;
  }
  return values;
}

function findPeaks(
  values: number[],
  options: {
    threshold: number;
    minSeparation: number;
    peakRadius?: number;
  },
) {
  const radius = options.peakRadius ?? 4;
  const peaks: number[] = [];
  for (let i = radius; i < values.length - radius; i += 1) {
    const v = values[i]!;
    if (v < options.threshold) continue;
    let isPeak = true;
    for (let d = 1; d <= radius; d += 1) {
      if (v < values[i - d]! || v < values[i + d]!) {
        isPeak = false;
        break;
      }
    }
    if (!isPeak) continue;
    const last = peaks[peaks.length - 1];
    if (last != null && i - last < options.minSeparation) {
      if (v > values[last]!) peaks[peaks.length - 1] = i;
      continue;
    }
    peaks.push(i);
  }
  return peaks;
}

function detectMajorColumnXs(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  y0: number,
  y1: number,
) {
  const values = new Array<number>(width).fill(0);
  const step = Math.max(1, Math.floor((y1 - y0) / 40));
  for (let x = 0; x < width; x += 1) {
    let dark = 0;
    for (let y = y0; y <= y1; y += step) {
      const i = (y * width + x) * 4;
      const lum =
        0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
      if (lum < 55) dark += 1;
    }
    values[x] = dark;
  }
  const max = Math.max(...values, 1);
  const peaks = findPeaks(values, {
    threshold: Math.max(3, max * 0.45),
    minSeparation: 40,
    peakRadius: 3,
  });
  // Keep left/right margins out; prefer ~5–8 column dividers for customs sheets.
  return peaks.filter((x) => x > width * 0.04 && x < width * 0.96);
}

async function ocrBand(input: {
  image: Image;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  engine: LocalOcrEngine;
  scale?: number;
  threshold?: boolean;
  psm?: number;
  charWhitelist?: string;
}) {
  const w = Math.max(1, input.x1 - input.x0 + 1);
  const h = Math.max(1, input.y1 - input.y0 + 1);
  const scale = input.scale ?? 2;
  const canvas = createCanvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(
    input.image,
    input.x0,
    input.y0,
    w,
    h,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  const pre = await preprocessOcrImage(canvas.toBuffer("image/png"), {
    enabled: true,
    grayscale: true,
    contrast: true,
    threshold: input.threshold ?? false,
    upscaleMinWidth: 0,
    adaptive: false,
  });
  const recognized = await input.engine.recognize(pre.buffer, {
    psm: input.psm ?? 7,
    strategyId: "spatial_grid_row",
    charWhitelist: input.charWhitelist,
  });
  return (recognized.text ?? "").replace(/\s+/g, " ").trim();
}

const COO_CELL_HINTS = new Set([
  "CN",
  "PH",
  "VN",
  "MX",
  "TW",
  "TH",
  "MY",
  "US",
  "KR",
  "JP",
  "ON", // OCR of CN
  "PN", // OCR of PH
  "WN", // OCR of VN
  "VM", // OCR of VN
  "WX", // OCR of MX
  "PM", // OCR of PH
  "CH", // OCR of CN
  "NY", // OCR of MY
  "TN", // rare OCR of CN/TH
]);

/** Map OCR lookalikes accepted from cell crops into ISO COO codes. */
const COO_CELL_NORMALIZE: Record<string, string> = {
  ON: "CN",
  CH: "CN",
  PN: "PH",
  PM: "PH",
  WN: "VN",
  VM: "VN",
  WX: "MX",
  NY: "MY",
  TN: "CN",
};

function looksLikeTariffCell(text: string) {
  return /\d{4}/.test(text) || text.replace(/\D/g, "").length >= 6;
}

function normalizeCooCellLetters(letters: string): string | null {
  const upper = letters.slice(0, 2).toUpperCase();
  if (upper.length !== 2) return null;
  if (COO_CELL_NORMALIZE[upper]) return COO_CELL_NORMALIZE[upper]!;
  if (COO_CELL_HINTS.has(upper)) return upper;
  return null;
}

/**
 * OCR the RCVD QTY column on the far left. Full-row OCR often drops it on MAR rows.
 */
async function ocrQtyCell(input: {
  image: Image;
  width: number;
  y0: number;
  y1: number;
  engine: LocalOcrEngine;
  columnXs: number[];
}): Promise<string> {
  const candidates: Array<{ x0: number; x1: number }> = [];
  // Inset past the left gridline so the rule is not OCR'd as an extra "1".
  candidates.push({
    x0: Math.floor(input.width * 0.095),
    x1: Math.floor(input.width * 0.15),
  });
  candidates.push({
    x0: Math.floor(input.width * 0.1),
    x1: Math.floor(input.width * 0.155),
  });
  if (input.columnXs.length >= 2) {
    const left = input.columnXs[0]! + 10;
    const right = Math.min(
      input.columnXs[1]! - 4,
      input.columnXs[0]! + Math.floor(input.width * 0.07),
    );
    if (right - left >= 12) {
      candidates.push({ x0: left, x1: right });
    }
  }

  for (const box of candidates) {
    if (box.x1 - box.x0 < 10) continue;
    const text = await ocrBand({
      image: input.image,
      x0: box.x0,
      y0: input.y0,
      x1: box.x1,
      y1: input.y1,
      engine: input.engine,
      scale: 4,
      threshold: true,
      psm: 8,
      charWhitelist: "0123456789",
    });
    let digits = text.replace(/[^\d]/g, "");
    // Same gridline→"1" artifact as in parseQuantityHint.
    if (/^1[1-9]$/.test(digits)) digits = digits.slice(1);
    if (/^\d{1,4}$/.test(digits)) return digits;
  }
  return "";
}

/**
 * OCR the narrow COO column that sits between Ext.Bid and Tariff Code.
 * Column-index heuristics fail when many vertical gridlines are detected.
 * Yellow alternating rows often fail with hard thresholding — try both modes.
 */
async function ocrCooCell(input: {
  image: Image;
  width: number;
  y0: number;
  y1: number;
  engine: LocalOcrEngine;
  columnXs: number[];
}): Promise<string> {
  const candidates: Array<{ x0: number; x1: number }> = [];

  // Layout fractions typical of TD Synnex / liquidation schedules.
  candidates.push({
    x0: Math.floor(input.width * 0.5),
    x1: Math.floor(input.width * 0.58),
  });
  candidates.push({
    x0: Math.floor(input.width * 0.52),
    x1: Math.floor(input.width * 0.6),
  });
  candidates.push({
    x0: Math.floor(input.width * 0.48),
    x1: Math.floor(input.width * 0.56),
  });
  candidates.push({
    x0: Math.floor(input.width * 0.54),
    x1: Math.floor(input.width * 0.62),
  });

  // Also try narrow strips from detected vertical lines in the mid-right region.
  for (let i = 0; i < input.columnXs.length - 1; i += 1) {
    const x0 = input.columnXs[i]!;
    const x1 = input.columnXs[i + 1]!;
    const mid = (x0 + x1) / 2 / input.width;
    const stripW = x1 - x0;
    if (mid >= 0.45 && mid <= 0.68 && stripW >= 18 && stripW <= 180) {
      candidates.push({ x0: x0 + 2, x1: x1 - 2 });
    }
  }

  // Prefer non-thresholded crops first — yellow alternating rows wash out
  // under hard thresholding. Limit variants to keep latency bounded.
  const variants: Array<{ threshold: boolean; scale: number }> = [
    { threshold: false, scale: 4 },
    { threshold: true, scale: 4 },
  ];

  for (const box of candidates) {
    if (box.x1 - box.x0 < 12) continue;
    for (const variant of variants) {
      const text = await ocrBand({
        image: input.image,
        x0: box.x0,
        y0: input.y0,
        x1: box.x1,
        y1: input.y1,
        engine: input.engine,
        scale: variant.scale,
        threshold: variant.threshold,
        psm: 8,
        charWhitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
      });
      if (looksLikeTariffCell(text)) continue;
      const letters = text.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase();
      const normalized = normalizeCooCellLetters(letters);
      if (normalized) return normalized;
    }
  }
  return "";
}

/**
 * OCR the Tariff Code column with a digit-focused whitelist.
 * Used for missing/uncertain HTS recovery without a full-page rescan.
 */
async function ocrTariffCell(input: {
  image: Image;
  width: number;
  y0: number;
  y1: number;
  engine: LocalOcrEngine;
  columnXs: number[];
}): Promise<string> {
  const candidates: Array<{ x0: number; x1: number }> = [];
  candidates.push({
    x0: Math.floor(input.width * 0.58),
    x1: Math.floor(input.width * 0.78),
  });
  candidates.push({
    x0: Math.floor(input.width * 0.6),
    x1: Math.floor(input.width * 0.82),
  });

  for (let i = 0; i < input.columnXs.length - 1; i += 1) {
    const x0 = input.columnXs[i]!;
    const x1 = input.columnXs[i + 1]!;
    const mid = (x0 + x1) / 2 / input.width;
    const stripW = x1 - x0;
    if (mid >= 0.55 && mid <= 0.85 && stripW >= 60 && stripW <= 320) {
      candidates.push({ x0: x0 + 2, x1: x1 - 2 });
    }
  }

  for (const box of candidates) {
    if (box.x1 - box.x0 < 24) continue;
    for (const threshold of [false, true]) {
      const text = await ocrBand({
        image: input.image,
        x0: box.x0,
        y0: input.y0,
        x1: box.x1,
        y1: input.y1,
        engine: input.engine,
        scale: 3,
        threshold,
        psm: 7,
        charWhitelist: "0123456789.",
      });
      const digits = text.replace(/[^\d]/g, "");
      if (digits.length >= 8 && digits.length <= 10) return text.trim();
    }
  }
  return "";
}

/**
 * Detect spreadsheet-style table rows via horizontal grid lines and OCR each band.
 * Designed for scanned liquidation / customs product schedules with colored cells.
 */
export async function extractSpatialGridTableFromPng(
  png: Buffer,
  options?: {
    engine?: LocalOcrEngine;
    language?: string;
    /** When true, also OCR major column cells (slower). */
    ocrCells?: boolean;
  },
): Promise<SpatialGridTableResult> {
  const warnings: string[] = [];
  const image = await loadImage(png);
  const width = image.width;
  const height = image.height;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, width, height);

  const x0 = Math.floor(width * 0.08);
  const x1 = Math.floor(width * 0.78);
  const darkY = darkProjectionY(data, width, height, x0, x1);
  const maxDark = Math.max(...darkY, 1);
  const gridYs = findPeaks(darkY, {
    threshold: Math.max(18, maxDark * 0.32),
    minSeparation: 20,
    peakRadius: 4,
  });

  if (gridYs.length < 4) {
    warnings.push("spatial_grid: fewer than 4 horizontal grid lines detected");
    return {
      rows: [],
      gridYs,
      columnXs: [],
      pageWidth: width,
      pageHeight: height,
      warnings,
    };
  }

  // Use the densest contiguous grid region for column detection.
  let bestStart = 0;
  let bestLen = 1;
  let runStart = 0;
  for (let i = 1; i < gridYs.length; i += 1) {
    const gap = gridYs[i]! - gridYs[i - 1]!;
    if (gap > 120) {
      const len = i - runStart;
      if (len > bestLen) {
        bestLen = len;
        bestStart = runStart;
      }
      runStart = i;
    }
  }
  if (gridYs.length - runStart > bestLen) {
    bestStart = runStart;
    bestLen = gridYs.length - runStart;
  }
  const regionY0 = gridYs[bestStart]!;
  const regionY1 = gridYs[bestStart + bestLen - 1]!;
  const columnXs = detectMajorColumnXs(data, width, height, regionY0, regionY1);

  const ownedEngine = options?.engine
    ? null
    : createTesseractOcr({ language: options?.language ?? "eng" });
  const engine = options?.engine ?? ownedEngine!;

  const rows: SpatialGridRow[] = [];
  try {
    for (let i = 0; i < gridYs.length - 1; i += 1) {
      const y0 = gridYs[i]! + 1;
      const y1 = gridYs[i + 1]! - 1;
      const bandH = y1 - y0 + 1;
      if (bandH < 20 || bandH > 100) continue;

      const left = Math.max(0, (columnXs[0] ?? Math.floor(width * 0.07)) + 1);
      const right = Math.min(
        width - 1,
        (columnXs[columnXs.length - 1] ?? Math.floor(width * 0.95)) - 1,
      );

      let text = await ocrBand({
        image,
        x0: left,
        y0,
        x1: right,
        y1,
        engine,
        scale: 2,
      });

      // Retry weak bands with thresholded preprocess.
      if (!text || text.length < 4 || /^[^\w$]+$/.test(text)) {
        const retry = await ocrBand({
          image,
          x0: left,
          y0,
          x1: right,
          y1,
          engine,
          scale: 3,
          threshold: true,
        });
        if (retry.length > text.length) text = retry;
      }

      const cells: string[] = [];
      if (options?.ocrCells && columnXs.length >= 3) {
        for (let c = 0; c < columnXs.length - 1; c += 1) {
          const cx0 = columnXs[c]! + 2;
          const cx1 = columnXs[c + 1]! - 2;
          if (cx1 - cx0 < 10) {
            cells.push("");
            continue;
          }
          cells.push(
            await ocrBand({
              image,
              x0: cx0,
              y0,
              x1: cx1,
              y1,
              engine,
              scale: 3,
              threshold: true,
            }),
          );
        }
      } else if (columnXs.length >= 2) {
        // Dedicated qty + COO + tariff crops — full-row OCR frequently drops them.
        const qtyText = await ocrQtyCell({
          image,
          width,
          y0,
          y1,
          engine,
          columnXs,
        });
        cells.push(qtyText);

        const cooText = await ocrCooCell({
          image,
          width,
          y0,
          y1,
          engine,
          columnXs,
        });
        cells.push(cooText);

        const tariffText = await ocrTariffCell({
          image,
          width,
          y0,
          y1,
          engine,
          columnXs,
        });
        cells.push(tariffText);

        if (columnXs.length >= 3) {
          const fdaLeft = columnXs[columnXs.length - 2]!;
          const fdaRight = columnXs[columnXs.length - 1]!;
          cells.push(
            await ocrBand({
              image,
              x0: fdaLeft + 2,
              y0,
              x1: fdaRight - 2,
              y1,
              engine,
              scale: 3,
              threshold: true,
            }),
          );
        }
      }

      rows.push({
        rowIndex: rows.length,
        y0,
        y1,
        pageWidth: width,
        pageHeight: height,
        text,
        cells,
        boundingBox: {
          x: left / width,
          y: y0 / height,
          width: (right - left) / width,
          height: bandH / height,
        },
      });
    }
  } finally {
    if (ownedEngine) {
      await ownedEngine.terminate().catch(() => undefined);
    }
  }

  return {
    rows,
    gridYs,
    columnXs,
    pageWidth: width,
    pageHeight: height,
    warnings,
  };
}

export function looksLikeCustomsProductScheduleText(text: string) {
  const normalized = text.replace(/\s+/g, " ");
  const hasRcvd = /rcvd\.?\s*qty|received\s*qty/i.test(normalized);
  const hasExtBid = /ext\.?\s*bid|ext\s*bid\s*us/i.test(normalized);
  const hasTariff = /tariff\s*code/i.test(normalized);
  const hasSection = /\b(feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[.,]?\s*\d{2}\b/i.test(
    normalized,
  );
  const hitCount = [hasRcvd, hasExtBid, hasTariff, hasSection].filter(Boolean)
    .length;
  return hitCount >= 2;
}
