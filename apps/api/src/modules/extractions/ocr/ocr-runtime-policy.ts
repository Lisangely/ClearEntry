import { env } from "../../../config";

/**
 * OCR settings that keep Render Free (single small dyno) alive.
 * Heavy 300 DPI + multi-PSM variants blocked health checks and caused
 * instance restarts mid-Scan → zombie “Running Local OCR”.
 */
export interface OcrRuntimePolicy {
  constrained: boolean;
  dpi: number;
  maxPages: number;
  variantFallback: boolean;
  /** Prefer a single PSM pass (skip dual full+sparse compare). */
  singlePass: boolean;
  pageTimeoutMs: number;
  /** Yield between Tesseract recognizes so health/DELETE can run. */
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
        ? 45_000
        : 120_000;

  const base: OcrRuntimePolicy = constrained
    ? {
        constrained: true,
        // 150 DPI keeps Liquidation-size scans workable without killing Free.
        dpi: Math.min(env.ocrDpi, 150),
        maxPages: Math.min(env.ocrMaxPages, env.aiMaxPagesPerJob, 5),
        variantFallback: false,
        singlePass: true,
        pageTimeoutMs,
        yieldMs: 50,
        upscaleMinWidth: Math.min(env.ocrUpscaleMinWidth, 1000),
      }
    : {
        constrained: false,
        dpi: env.ocrDpi,
        maxPages: Math.min(env.ocrMaxPages, env.aiMaxPagesPerJob),
        variantFallback: env.ocrVariantFallback,
        singlePass: false,
        pageTimeoutMs,
        yieldMs: 0,
        upscaleMinWidth: env.ocrUpscaleMinWidth,
      };

  return { ...base, ...overrides, constrained };
}
