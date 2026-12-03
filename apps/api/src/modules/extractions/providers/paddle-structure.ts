/**
 * Optional local PaddleOCR PP-StructureV3 table provider.
 *
 * Evaluation (this environment):
 * - `paddleocr` Python package is NOT installed
 * - Heavy native deps (PaddlePaddle) are not part of the ClearEntry Node stack
 * - No measured Tesseract-vs-Paddle accuracy available here
 *
 * Decision: DEFERRED. Keep Tesseract as the production OCR engine.
 * This module exposes a probe + no-op fallback so PP-StructureV3 can be
 * wired later without changing the extraction schema.
 */

export interface PaddleStructureAvailability {
  available: boolean;
  reason: string;
  probedAt: string;
}

export interface PaddleStructureTableResult {
  engine: "paddle_ppstructure_v3" | "unavailable";
  rows: Array<{ cells: string[]; text: string }>;
  warnings: string[];
  errors: string[];
}

let cachedAvailability: PaddleStructureAvailability | null = null;

/**
 * Probe whether a local PaddleOCR / PP-Structure installation exists.
 * Never throws; never downloads models.
 */
export async function probePaddleStructureAvailability(): Promise<PaddleStructureAvailability> {
  if (cachedAvailability) return cachedAvailability;
  const probedAt = new Date().toISOString();

  // Node-side optional dependency (not shipped).
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mod: any = await import("paddleocr").catch(() => null);
    if (mod) {
      cachedAvailability = {
        available: true,
        reason: "Node paddleocr module resolved",
        probedAt,
      };
      return cachedAvailability;
    }
  } catch {
    // ignore
  }

  cachedAvailability = {
    available: false,
    reason:
      "PaddleOCR PP-StructureV3 not installed in this environment; using Tesseract fallback",
    probedAt,
  };
  return cachedAvailability;
}

/**
 * Attempt PP-StructureV3 table extraction. Always safe to call — returns
 * empty rows with an explanatory warning when Paddle is unavailable.
 */
export async function extractTablesWithPaddleStructure(_input: {
  png: Buffer;
  language?: string;
}): Promise<PaddleStructureTableResult> {
  const availability = await probePaddleStructureAvailability();
  if (!availability.available) {
    return {
      engine: "unavailable",
      rows: [],
      warnings: [availability.reason],
      errors: [],
    };
  }

  // Reserved for a future local PP-StructureV3 integration.
  return {
    engine: "paddle_ppstructure_v3",
    rows: [],
    warnings: [
      "Paddle module present but PP-StructureV3 table adapter is not implemented yet",
    ],
    errors: [],
  };
}
