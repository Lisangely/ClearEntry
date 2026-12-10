import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  invalidDatabaseUrlMessage,
  missingDatabaseUrlMessage,
} from "./database/configuration-error";

const repoRoot = path.resolve(
  fileURLToPath(new URL(".", import.meta.url)),
  "../../..",
);

const emptyToUndefined = (value: unknown) => {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }

  return value;
};

const envSchema = z.object({
  PORT: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(3001),
  ),
  HOST: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default("127.0.0.1"),
  ),
  APP_URL: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default("http://localhost:5173"),
  ),
  /** sqlite (local default) | postgres (Supabase / beta). */
  DATABASE_PROVIDER: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["sqlite", "postgres"]).default("sqlite")),
  DATABASE_PATH: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default("storage/clearentry.sqlite"),
  ),
  /** Required when DATABASE_PROVIDER=postgres (Supabase pooler URL). */
  DATABASE_URL: z.preprocess(emptyToUndefined, z.string().optional()),
  CORS_ORIGIN: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default("http://localhost:5173"),
  ),
  DOCUMENTS_PATH: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default("storage/documents"),
  ),
  /** local (default) | supabase */
  STORAGE_PROVIDER: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["local", "supabase"]).default("local")),
  SUPABASE_URL: z.preprocess(emptyToUndefined, z.string().url().optional()),
  /** Server-only. Never expose to Vite / browser bundles. */
  SUPABASE_SERVICE_ROLE_KEY: z.preprocess(
    emptyToUndefined,
    z.string().optional(),
  ),
  SUPABASE_ANON_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  SUPABASE_STORAGE_BUCKET: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default("clearentry-documents"),
  ),
  /** When true, API routes require a valid Supabase JWT. */
  AUTH_REQUIRED: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["true", "false", "1", "0"]).default("false")),
  MAX_UPLOAD_BYTES: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(15 * 1024 * 1024),
  ),
  /** Local MVP gate for HTS reference imports — not production authentication. */
  HTS_IMPORT_TOKEN: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default("local-hts-import"),
  ),
  /** Optional override for OCR / PDF temp files (defaults to os.tmpdir()). */
  OCR_TEMP_DIR: z.preprocess(emptyToUndefined, z.string().optional()),
  /** Visible build badge + soft-update id (set by CI / Render). */
  APP_BUILD_ID: z.preprocess(emptyToUndefined, z.string().optional()),
  APP_BUILD_DATE: z.preprocess(emptyToUndefined, z.string().optional()),
  APP_CHANNEL: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["local", "beta", "production"]).optional()),
  /** Serve Vite dist from the API process (single Render Free service). */
  SERVE_WEB: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["true", "false", "1", "0"]).optional()),
  AI_EXTRACTION_ENABLED: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["true", "false", "1", "0"]).default("false")),
  AI_PROVIDER: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default("openai_compatible"),
  ),
  AI_MODEL: z.preprocess(
    emptyToUndefined,
    z.string().min(1).default("gpt-4o-mini"),
  ),
  AI_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  AI_API_BASE_URL: z.preprocess(
    emptyToUndefined,
    z.string().url().default("https://api.openai.com/v1"),
  ),
  AI_EXTRACTION_TIMEOUT_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(90_000),
  ),
  AI_MAX_PAGES_PER_JOB: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(20),
  ),
  AI_MAX_ATTEMPTS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(2),
  ),
  OCR_ENABLED: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["true", "false", "1", "0"]).default("true")),
  OCR_DPI: z.preprocess(
    emptyToUndefined,
    // 300 DPI materially improves COO cell OCR on liquidation schedules.
    z.coerce.number().int().min(72).max(600).default(300),
  ),
  OCR_LANGUAGE: z.preprocess(emptyToUndefined, z.string().min(2).default("eng")),
  OCR_MAX_PAGES: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(20),
  ),
  OCR_PREPROCESS_ENABLED: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["true", "false", "1", "0"]).default("true")),
  OCR_PREPROCESS_THRESHOLD: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["true", "false", "1", "0"]).default("false")),
  OCR_UPSCALE_MIN_WIDTH: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(1400),
  ),
  /** Dev-only extraction diagnostics (OCR pages, candidates, quality). */
  EXTRACTION_DIAGNOSTICS: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["true", "false", "1", "0"]).default("false")),
  /** Try alternate PSM / preprocess variants when first-pass OCR is poor. */
  OCR_VARIANT_FALLBACK: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["true", "false", "1", "0"]).default("true")),
  /** OCR execution: browser (client Tesseract), server (API), or auto. */
  OCR_PROVIDER: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["browser", "server", "auto"]).default("auto")),
  /** Optional Brave Search API key for product web research. Kept server-side only. */
  BRAVE_SEARCH_API_KEY: z.preprocess(emptyToUndefined, z.string().optional()),
  PRODUCT_WEB_RESEARCH_ENABLED: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["true", "false", "1", "0"]).default("true")),
  PRODUCT_WEB_RESEARCH_TIMEOUT_MS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(12_000),
  ),
  PRODUCT_WEB_RESEARCH_DAILY_LIMIT: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(100),
  ),
  PRODUCT_WEB_RESEARCH_CACHE_TTL_HOURS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().positive().default(24),
  ),
  PRODUCT_WEB_RESEARCH_MAX_RESULTS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(20).default(8),
  ),
  /** Automatic Product Research: Enabled / Disabled. */
  PRODUCT_WEB_RESEARCH_AUTO_ENABLED: z.preprocess((value) => {
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return value.trim().toLowerCase();
  }, z.enum(["true", "false", "1", "0"]).default("true")),
}).superRefine((data, ctx) => {
  if (data.DATABASE_PROVIDER !== "postgres") return;

  if (!data.DATABASE_URL) {
    ctx.addIssue({
      code: "custom",
      path: ["DATABASE_URL"],
      message: missingDatabaseUrlMessage(),
    });
    return;
  }

  if (!/^postgres(ql)?:\/\//i.test(data.DATABASE_URL)) {
    ctx.addIssue({
      code: "custom",
      path: ["DATABASE_URL"],
      message: invalidDatabaseUrlMessage(),
    });
  }
});

const parsed = envSchema.parse({
  PORT: process.env.PORT,
  HOST: process.env.HOST,
  APP_URL: process.env.APP_URL,
  DATABASE_PROVIDER: process.env.DATABASE_PROVIDER,
  DATABASE_PATH: process.env.DATABASE_PATH,
  DATABASE_URL: process.env.DATABASE_URL,
  CORS_ORIGIN: process.env.CORS_ORIGIN,
  DOCUMENTS_PATH: process.env.DOCUMENTS_PATH,
  STORAGE_PROVIDER: process.env.STORAGE_PROVIDER,
  SUPABASE_URL: process.env.SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY,
  SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
  SUPABASE_STORAGE_BUCKET: process.env.SUPABASE_STORAGE_BUCKET,
  AUTH_REQUIRED: process.env.AUTH_REQUIRED,
  MAX_UPLOAD_BYTES: process.env.MAX_UPLOAD_BYTES,
  HTS_IMPORT_TOKEN: process.env.HTS_IMPORT_TOKEN,
  OCR_TEMP_DIR: process.env.OCR_TEMP_DIR,
  APP_BUILD_ID: process.env.APP_BUILD_ID,
  APP_BUILD_DATE: process.env.APP_BUILD_DATE,
  APP_CHANNEL: process.env.APP_CHANNEL,
  SERVE_WEB: process.env.SERVE_WEB,
  AI_EXTRACTION_ENABLED: process.env.AI_EXTRACTION_ENABLED,
  AI_PROVIDER: process.env.AI_PROVIDER,
  AI_MODEL: process.env.AI_MODEL,
  AI_API_KEY: process.env.AI_API_KEY,
  AI_API_BASE_URL: process.env.AI_API_BASE_URL,
  AI_EXTRACTION_TIMEOUT_MS: process.env.AI_EXTRACTION_TIMEOUT_MS,
  AI_MAX_PAGES_PER_JOB: process.env.AI_MAX_PAGES_PER_JOB,
  AI_MAX_ATTEMPTS: process.env.AI_MAX_ATTEMPTS,
  OCR_ENABLED: process.env.OCR_ENABLED,
  OCR_DPI: process.env.OCR_DPI,
  OCR_LANGUAGE: process.env.OCR_LANGUAGE,
  OCR_MAX_PAGES: process.env.OCR_MAX_PAGES,
  OCR_PREPROCESS_ENABLED: process.env.OCR_PREPROCESS_ENABLED,
  OCR_PREPROCESS_THRESHOLD: process.env.OCR_PREPROCESS_THRESHOLD,
  OCR_UPSCALE_MIN_WIDTH: process.env.OCR_UPSCALE_MIN_WIDTH,
  EXTRACTION_DIAGNOSTICS: process.env.EXTRACTION_DIAGNOSTICS,
  OCR_VARIANT_FALLBACK: process.env.OCR_VARIANT_FALLBACK,
  OCR_PROVIDER: process.env.OCR_PROVIDER,
  BRAVE_SEARCH_API_KEY: process.env.BRAVE_SEARCH_API_KEY,
  PRODUCT_WEB_RESEARCH_ENABLED: process.env.PRODUCT_WEB_RESEARCH_ENABLED,
  PRODUCT_WEB_RESEARCH_TIMEOUT_MS: process.env.PRODUCT_WEB_RESEARCH_TIMEOUT_MS,
  PRODUCT_WEB_RESEARCH_DAILY_LIMIT: process.env.PRODUCT_WEB_RESEARCH_DAILY_LIMIT,
  PRODUCT_WEB_RESEARCH_CACHE_TTL_HOURS:
    process.env.PRODUCT_WEB_RESEARCH_CACHE_TTL_HOURS,
  PRODUCT_WEB_RESEARCH_MAX_RESULTS: process.env.PRODUCT_WEB_RESEARCH_MAX_RESULTS,
  PRODUCT_WEB_RESEARCH_AUTO_ENABLED:
    process.env.PRODUCT_WEB_RESEARCH_AUTO_ENABLED,
});

function resolveRepoPath(configuredPath: string) {
  return path.isAbsolute(configuredPath)
    ? configuredPath
    : path.resolve(repoRoot, configuredPath);
}

export const env = {
  port: parsed.PORT,
  host: parsed.HOST,
  appUrl: parsed.APP_URL,
  databaseProvider: parsed.DATABASE_PROVIDER,
  databasePath: parsed.DATABASE_PATH,
  databaseUrl: parsed.DATABASE_URL ?? null,
  corsOrigin: parsed.CORS_ORIGIN,
  documentsPath: resolveRepoPath(parsed.DOCUMENTS_PATH),
  storageProvider: parsed.STORAGE_PROVIDER,
  supabaseUrl: parsed.SUPABASE_URL ?? null,
  supabaseServiceRoleKey: parsed.SUPABASE_SERVICE_ROLE_KEY ?? null,
  supabaseAnonKey: parsed.SUPABASE_ANON_KEY ?? null,
  supabaseStorageBucket: parsed.SUPABASE_STORAGE_BUCKET,
  authRequired:
    parsed.AUTH_REQUIRED === "true" || parsed.AUTH_REQUIRED === "1",
  maxUploadBytes: parsed.MAX_UPLOAD_BYTES,
  htsImportToken: parsed.HTS_IMPORT_TOKEN,
  ocrTempDir: parsed.OCR_TEMP_DIR
    ? resolveRepoPath(parsed.OCR_TEMP_DIR)
    : null,
  appBuildId: parsed.APP_BUILD_ID ?? null,
  appBuildDate: parsed.APP_BUILD_DATE ?? null,
  appChannel: parsed.APP_CHANNEL ?? null,
  serveWeb:
    parsed.SERVE_WEB === "true" ||
    parsed.SERVE_WEB === "1" ||
    (parsed.SERVE_WEB == null && process.env.NODE_ENV === "production"),
  aiExtractionEnabled:
    parsed.AI_EXTRACTION_ENABLED === "true" ||
    parsed.AI_EXTRACTION_ENABLED === "1",
  aiProvider: parsed.AI_PROVIDER,
  aiModel: parsed.AI_MODEL,
  aiApiKey: parsed.AI_API_KEY ?? null,
  aiApiBaseUrl: parsed.AI_API_BASE_URL,
  aiExtractionTimeoutMs: parsed.AI_EXTRACTION_TIMEOUT_MS,
  aiMaxPagesPerJob: parsed.AI_MAX_PAGES_PER_JOB,
  aiMaxAttempts: parsed.AI_MAX_ATTEMPTS,
  ocrEnabled:
    parsed.OCR_ENABLED === "true" || parsed.OCR_ENABLED === "1",
  ocrDpi: parsed.OCR_DPI,
  ocrLanguage: parsed.OCR_LANGUAGE,
  ocrMaxPages: parsed.OCR_MAX_PAGES,
  ocrPreprocessEnabled:
    parsed.OCR_PREPROCESS_ENABLED === "true" ||
    parsed.OCR_PREPROCESS_ENABLED === "1",
  ocrPreprocessThreshold:
    parsed.OCR_PREPROCESS_THRESHOLD === "true" ||
    parsed.OCR_PREPROCESS_THRESHOLD === "1",
  ocrUpscaleMinWidth: parsed.OCR_UPSCALE_MIN_WIDTH,
  extractionDiagnostics:
    parsed.EXTRACTION_DIAGNOSTICS === "true" ||
    parsed.EXTRACTION_DIAGNOSTICS === "1",
  ocrVariantFallback:
    parsed.OCR_VARIANT_FALLBACK === "true" ||
    parsed.OCR_VARIANT_FALLBACK === "1",
  ocrProvider: parsed.OCR_PROVIDER,
  braveSearchApiKey: parsed.BRAVE_SEARCH_API_KEY ?? null,
  productWebResearchEnabled:
    parsed.PRODUCT_WEB_RESEARCH_ENABLED === "true" ||
    parsed.PRODUCT_WEB_RESEARCH_ENABLED === "1",
  productWebResearchTimeoutMs: parsed.PRODUCT_WEB_RESEARCH_TIMEOUT_MS,
  productWebResearchDailyLimit: parsed.PRODUCT_WEB_RESEARCH_DAILY_LIMIT,
  productWebResearchCacheTtlHours: parsed.PRODUCT_WEB_RESEARCH_CACHE_TTL_HOURS,
  productWebResearchMaxResults: parsed.PRODUCT_WEB_RESEARCH_MAX_RESULTS,
  productWebResearchAutoEnabled:
    parsed.PRODUCT_WEB_RESEARCH_AUTO_ENABLED === "true" ||
    parsed.PRODUCT_WEB_RESEARCH_AUTO_ENABLED === "1",
  repoRoot,
};
