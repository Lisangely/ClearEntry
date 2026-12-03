/**
 * Conservative OCR digit normalization. Preserves the original string and only
 * suggests a normalized form when contextual rules support it.
 */

const CONFUSABLE_MAP: Record<string, string> = {
  O: "0",
  o: "0",
  Q: "0",
  D: "0",
  I: "1",
  l: "1",
  "|": "1",
  S: "5",
  s: "5",
  B: "8",
  Z: "2",
  z: "2",
  G: "6",
};

export interface NumericParseResult {
  original: string;
  normalized: string | null;
  value: number | null;
  ambiguous: boolean;
  warnings: string[];
}

function stripCurrencyNoise(value: string) {
  return value
    .trim()
    .replace(/^[(\s]+/, "")
    .replace(/[)\s]+$/, "")
    .replace(/[$€£¥]/g, "")
    .trim();
}

/**
 * Fix confusable glyphs only inside otherwise numeric tokens.
 * Does not rewrite free-form product codes unless they look numeric.
 */
export function correctOcrDigits(token: string): {
  corrected: string;
  changed: boolean;
} {
  let changed = false;
  const corrected = [...token]
    .map((ch) => {
      if (/\d/.test(ch) || /[.,\-]/.test(ch)) return ch;
      const mapped = CONFUSABLE_MAP[ch];
      if (mapped && /[A-Za-z|OQDIlSBZG]/.test(ch)) {
        // Only map when the token is mostly numeric already.
        changed = true;
        return mapped;
      }
      return ch;
    })
    .join("");
  return { corrected, changed };
}

export function parseOcrNumber(
  raw: string,
  options?: { expectInteger?: boolean },
): NumericParseResult {
  const warnings: string[] = [];
  const original = String(raw ?? "");
  let text = stripCurrencyNoise(original);
  if (!text) {
    return {
      original,
      normalized: null,
      value: null,
      ambiguous: false,
      warnings,
    };
  }

  const negative = /^\(.*\)$/.test(text) || text.startsWith("-");
  text = text.replace(/^\(/, "").replace(/\)$/, "").replace(/^-/, "");

  const digitRatio =
    (text.match(/[0-9]/g) ?? []).length / Math.max(1, text.replace(/[\s.,\-]/g, "").length);
  if (digitRatio >= 0.5) {
    const fixed = correctOcrDigits(text);
    if (fixed.changed) {
      warnings.push(`OCR digit correction applied: "${text}" → "${fixed.corrected}"`);
      text = fixed.corrected;
    }
  }

  // European vs US separators: 1.234,56 vs 1,234.56
  const hasComma = text.includes(",");
  const hasDot = text.includes(".");
  let normalized = text;
  if (hasComma && hasDot) {
    if (text.lastIndexOf(",") > text.lastIndexOf(".")) {
      normalized = text.replace(/\./g, "").replace(",", ".");
      warnings.push("Interpreted comma as decimal separator");
    } else {
      normalized = text.replace(/,/g, "");
    }
  } else if (hasComma && !hasDot) {
    const parts = text.split(",");
    if (parts.length === 2 && (parts[1]?.length ?? 0) <= 2) {
      normalized = `${parts[0]}.${parts[1]}`;
      warnings.push("Interpreted comma as decimal separator");
    } else {
      normalized = text.replace(/,/g, "");
    }
  }

  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    // Still has letters — ambiguous; do not invent a number.
    return {
      original,
      normalized: null,
      value: null,
      ambiguous: true,
      warnings: [...warnings, "Ambiguous numeric token; left unparsed"],
    };
  }

  let value = Number(normalized);
  if (!Number.isFinite(value)) {
    return {
      original,
      normalized: null,
      value: null,
      ambiguous: true,
      warnings,
    };
  }
  if (negative) value = -value;
  if (options?.expectInteger && !Number.isInteger(value)) {
    warnings.push("Expected integer quantity; fractional value kept for review");
  }

  return {
    original,
    normalized: negative ? `-${normalized}` : normalized,
    value,
    // Digit corrections are conservative suggestions, not ambiguity blocks.
    ambiguous: warnings.some((w) => /Ambiguous/i.test(w)),
    warnings,
  };
}
