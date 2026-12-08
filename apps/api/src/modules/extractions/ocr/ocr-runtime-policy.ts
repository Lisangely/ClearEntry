import { env } from "../../../config";

/**
 * OCR settings that keep Render Free (512Mi) alive.
 * Free peaks from pdf.js/canvas/Tesseract (worker or in-process) OOM the dyno.
 * On constrained hosts: embedded PDF text only — no raster OCR.
 */
export interface OcrRuntimePolicy {
  constrained: boolean;
  /**
   * When false, never render PDF pages or run Tesseract (Free-safe).
   * Embedded text extraction still runs.
   */
  allowRasterOcr: boolean;
  dpi: number;
  maxPages: number;
  /** Cap longest rendered edge (px) to bound canvas/PNG RSS. */
  maxEdgePx: number;
  variantFallback: boolean;
  /** Prefer a single PSM pass (skip dual full+sparse compare). */
  singlePass: boolean;
  /** Skip TSV/blocks — text only (much cheaper on Free). */
  textOnly: boolean;
  pageTimeoutMs: number;
  /** Yield between heavy steps so health/DELETE can run. */
  yieldMs: number;
  upscaleMinWidth: number;
}

function envFlag(name: string): boolean | null {
  const raw = process.env[name];
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const value = raw.trim().toLowerCase();
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  return null;
}

/** True on Render (any plan) or when OCR_SAFE_MODE is explicitly enabled. */
export function isOcrConstrainedRuntime(): boolean {
  const explicit = envFlag("OCR_SAFE_MODE");
  if (explicit != null) return explicit;
  return Boolean(process.env.RENDER);
}

export function resolveOcrRuntimePolicy(
  overrides?: Partial<OcrRuntimePolicy>,
): OcrRuntimePolicy {
  const constrained = isOcrConstrainedRuntime();
  const pageTimeoutRaw = Number(process.env.OCR_PAGE_TIMEOUT_MS);
  const pageTimeoutMs =
    Number.isFinite(pageTimeoutRaw) && pageTimeoutRaw > 0
      ? Math.floor(pageTimeoutRaw)
      : constrained
        ? 25_000
        : 120_000;

  const base: OcrRuntimePolicy = constrained
    ? {
        constrained: true,
        // Raster OCR (canvas/Tesseract) OOM-kills Free 512Mi — text layer only.
        allowRasterOcr: false,
        dpi: Math.min(env.ocrDpi, 72),
        maxPages: Math.min(env.ocrMaxPages, env.aiMaxPagesPerJob, 1),
        maxEdgePx: 800,
        variantFallback: false,
        singlePass: true,
        textOnly: true,
        pageTimeoutMs,
        yieldMs: 50,
        upscaleMinWidth: 0,
      }
    : {
        constrained: false,
        allowRasterOcr: true,
        dpi: env.ocrDpi,
        maxPages: Math.min(env.ocrMaxPages, env.aiMaxPagesPerJob),
        maxEdgePx: 0,
        variantFallback: env.ocrVariantFallback,
        singlePass: false,
        textOnly: false,
        pageTimeoutMs,
        yieldMs: 0,
        upscaleMinWidth: env.ocrUpscaleMinWidth,
      };

  return { ...base, ...overrides, constrained };
}
