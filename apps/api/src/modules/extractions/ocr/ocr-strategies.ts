/**
 * Controlled Tesseract page-segmentation strategies for different regions.
 * PSM reference: https://tesseract-ocr.github.io/tessdoc/ImproveQuality.html
 */
export type OcrRegionKind =
  | "full_page"
  | "header"
  | "sparse_text"
  | "table"
  | "numeric"
  | "single_block";

export interface OcrStrategy {
  id: string;
  region: OcrRegionKind;
  /** Tesseract tessedit_pageseg_mode */
  psm: number;
  reason: string;
}

export const OCR_STRATEGIES: Record<OcrRegionKind, OcrStrategy> = {
  full_page: {
    id: "psm3_auto",
    region: "full_page",
    psm: 3,
    reason: "Default automatic page segmentation for full pages",
  },
  header: {
    id: "psm4_single_column",
    region: "header",
    psm: 4,
    reason: "Assume a single column of variable-size text (headers)",
  },
  sparse_text: {
    id: "psm11_sparse",
    region: "sparse_text",
    psm: 11,
    reason: "Find as much text as possible in no particular order",
  },
  table: {
    id: "psm6_uniform_block",
    region: "table",
    psm: 6,
    reason: "Assume a single uniform block of text (tables/forms)",
  },
  numeric: {
    id: "psm7_single_line",
    region: "numeric",
    psm: 7,
    reason: "Treat the image as a single text line (numeric cells)",
  },
  single_block: {
    id: "psm6_uniform_block",
    region: "single_block",
    psm: 6,
    reason: "Uniform block for bordered form sections",
  },
};

/** Ordered fallbacks when the primary strategy yields poor usable text. */
export const OCR_FALLBACK_CHAIN: OcrRegionKind[] = [
  "full_page",
  "single_block",
  "sparse_text",
  "header",
];

export interface OcrAttemptScore {
  strategyId: string;
  psm: number;
  usableChars: number;
  digitCount: number;
  lineCount: number;
  meanConfidence: number | null;
  selected: boolean;
  reason: string;
}

export function scoreOcrText(
  text: string,
  meanConfidence: number | null,
): Omit<OcrAttemptScore, "strategyId" | "psm" | "selected" | "reason"> {
  const normalized = text.replace(/\s+/g, " ").trim();
  const usableChars = normalized.replace(/[^A-Za-z0-9]/g, "").length;
  const digitCount = (normalized.match(/\d/g) ?? []).length;
  const lineCount = text.split(/\n/).filter((line) => line.trim()).length;
  return { usableChars, digitCount, lineCount, meanConfidence };
}

/**
 * Prefer structured usable text over raw OCR confidence alone.
 */
export function pickBestOcrAttempt(
  attempts: Array<{
    strategy: OcrStrategy;
    text: string;
    meanConfidence: number | null;
  }>,
): { bestIndex: number; scores: OcrAttemptScore[] } {
  const scores: OcrAttemptScore[] = attempts.map((attempt) => {
    const scored = scoreOcrText(attempt.text, attempt.meanConfidence);
    return {
      strategyId: attempt.strategy.id,
      psm: attempt.strategy.psm,
      ...scored,
      selected: false,
      reason: attempt.strategy.reason,
    };
  });

  let bestIndex = 0;
  let bestScore = -1;
  for (let i = 0; i < scores.length; i += 1) {
    const item = scores[i]!;
    // Structure-weighted: usable chars + digits + lines; confidence as tie-break only.
    const score =
      item.usableChars * 2 +
      item.digitCount +
      item.lineCount * 3 +
      (item.meanConfidence ?? 0) * 0.05;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }
  if (scores[bestIndex]) {
    scores[bestIndex]!.selected = true;
    scores[bestIndex]!.reason = `${scores[bestIndex]!.reason} (selected)`;
  }
  return { bestIndex, scores };
}

export function isPoorOcrResult(text: string, meanConfidence: number | null) {
  const scored = scoreOcrText(text, meanConfidence);
  if (scored.usableChars < 40) return true;
  if (scored.lineCount < 3 && scored.usableChars < 120) return true;
  if (meanConfidence != null && meanConfidence < 45 && scored.usableChars < 200) {
    return true;
  }
  return false;
}
