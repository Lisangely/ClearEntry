import { toMinorUnits } from "@clearentry/shared";
import { parseOcrNumber } from "./numeric-ocr";

/** Parse currency-like strings into major units without inventing values. */
export function parseMajorAmount(value: unknown): number | null {
  if (value == null) {
    return null;
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  const text = String(value).trim();
  if (!text) {
    return null;
  }

  // Prefer OCR-aware parser (separators + conservative digit confusables).
  const ocrParsed = parseOcrNumber(text);
  if (ocrParsed.value != null && !ocrParsed.ambiguous) {
    return ocrParsed.value;
  }

  const normalized = text
    .replace(/[^\d,.\-]/g, "")
    .replace(/,(?=\d{3}(\D|$))/g, "")
    .replace(",", ".");

  if (!normalized || normalized === "-" || normalized === ".") {
    return null;
  }

  const amount = Number(normalized);
  return Number.isFinite(amount) ? amount : null;
}

export function majorToMinorOrNull(major: number | null): number | null {
  if (major == null) {
    return null;
  }
  return toMinorUnits(major);
}

export function almostEqual(left: number, right: number, epsilon = 0.02) {
  return Math.abs(left - right) <= epsilon;
}
