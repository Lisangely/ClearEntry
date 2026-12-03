import { createHash } from "node:crypto";
import { parseUsitcHtsCsvDetailed } from "./hts-csv";
import { parseUsitcHtsJson } from "./hts-json";
import type { HtsParseResult } from "./hts-parse-types";

const OFFICIAL_SOURCE_HOSTS = new Set([
  "www.usitc.gov",
  "usitc.gov",
  "hts.usitc.gov",
]);

export function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

export function detectHtsDatasetFormat(
  buffer: Buffer,
  filename?: string | null,
): "json" | "csv" {
  const lowerName = filename?.trim().toLowerCase() ?? "";
  if (lowerName.endsWith(".json")) return "json";
  if (lowerName.endsWith(".csv")) return "csv";

  const preview = buffer
    .toString("utf8", 0, Math.min(buffer.length, 512))
    .replace(/^\uFEFF/, "")
    .trimStart();

  if (preview.startsWith("[") || preview.startsWith("{")) {
    return "json";
  }
  return "csv";
}

export function parseOfficialHtsDataset(
  buffer: Buffer,
  filename?: string | null,
): HtsParseResult {
  const format = detectHtsDatasetFormat(buffer, filename);
  if (format === "json") {
    return parseUsitcHtsJson(buffer);
  }
  return parseUsitcHtsCsvDetailed(buffer);
}

/**
 * Soft verification that an automatic download URL points at USITC hosts.
 * Manual uploads may omit a URL.
 */
export function assertOfficialSourceUrl(sourceUrl: string | null | undefined) {
  if (!sourceUrl?.trim()) {
    return;
  }
  let parsed: URL;
  try {
    parsed = new URL(sourceUrl);
  } catch {
    throw new Error("sourceUrl is not a valid URL.");
  }
  if (!OFFICIAL_SOURCE_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(
      `sourceUrl host must be an official USITC host (received ${parsed.hostname}).`,
    );
  }
}
