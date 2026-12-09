import {
  classifyHtsLevel,
  formatHtsCodeDisplay,
  normalizeHtsCode,
} from "@clearentry/shared";
import {
  deriveParentNormalizedCode,
  deriveStatisticalSuffix,
  type HtsParseRejection,
  type HtsParseResult,
  type ParsedHtsEntry,
} from "./hts-parse-types";

/** @deprecated Prefer ParsedHtsEntry / HtsParseResult. Kept for compatibility. */
export type ParsedHtsCsvRow = ParsedHtsEntry;

/**
 * Yield CSV rows one at a time so callers can stream without holding the full
 * table in memory (critical for Free 512Mi full-revision imports).
 */
export function* iterateCsvRows(content: string): Generator<string[]> {
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let i = 0; i < content.length; i += 1) {
    const char = content[i]!;
    const next = content[i + 1];

    if (quoted) {
      if (char === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
      continue;
    }

    if (char === ",") {
      row.push(field);
      field = "";
      continue;
    }

    if (char === "\n") {
      row.push(field);
      yield row;
      row = [];
      field = "";
      continue;
    }

    if (char === "\r") {
      continue;
    }

    field += char;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    yield row;
  }
}

function normalizeHeader(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function emptyToNull(value: string | undefined) {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

function formatUnitCell(value: string | null) {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        const units = parsed
          .map((unit) => String(unit).trim())
          .filter((unit) => unit.length > 0);
        return units.length > 0 ? units.join("; ") : null;
      }
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

export type HtsCsvWalkEvent =
  | { type: "entry"; entry: ParsedHtsEntry }
  | { type: "reject"; rejection: HtsParseRejection }
  | { type: "warning"; warning: string };

export interface HtsCsvWalkSummary {
  format: "csv";
  importableCount: number;
  rejected: HtsParseRejection[];
  warnings: string[];
}

const MAX_STORED_REJECTED = 100;
const MAX_STORED_WARNINGS = 100;

/**
 * Stream-parse official USITC HTS CSV without retaining every row.
 * Callers should insert/process entries inside onEvent and return promptly.
 * Pass buildEntries=false for a cheap summary/validation pass on Free tier.
 */
export function walkUsitcHtsCsv(
  buffer: Buffer,
  onEvent: (event: HtsCsvWalkEvent) => void,
  options?: { buildEntries?: boolean; content?: string },
): HtsCsvWalkSummary {
  const buildEntries = options?.buildEntries !== false;
  const content =
    options?.content ?? buffer.toString("utf8").replace(/^\uFEFF/, "");
  const rows = iterateCsvRows(content);
  const headerRow = rows.next();
  if (headerRow.done) {
    return {
      format: "csv",
      importableCount: 0,
      rejected: [],
      warnings: ["CSV did not contain a header plus data rows."],
    };
  }

  const header = headerRow.value.map(normalizeHeader);
  const indexOf = (aliases: string[]) =>
    header.findIndex((column) =>
      aliases.some((alias) => column === alias || column.includes(alias)),
    );

  const htsIndex = indexOf(["hts number", "hts"]);
  const indentIndex = indexOf(["indent"]);
  const descriptionIndex = indexOf(["description"]);
  const unitIndex = indexOf(["unit of quantity"]);
  const generalIndex = indexOf(["general rate"]);
  const specialIndex = indexOf(["special rate"]);
  const column2Index = indexOf(["column 2"]);
  const quotaIndex = indexOf(["quota"]);
  const additionalIndex = indexOf(["additional duties"]);

  if (htsIndex < 0 || descriptionIndex < 0) {
    throw new Error(
      "Unrecognized HTS CSV headers. Expected USITC columns such as HTS Number and Description.",
    );
  }

  const rejected: HtsParseRejection[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  let importableCount = 0;
  let rowNumber = 1;
  let hasDataRow = false;

  const pushWarning = (warning: string) => {
    if (warnings.length < MAX_STORED_WARNINGS) {
      warnings.push(warning);
    }
    onEvent({ type: "warning", warning });
  };

  const pushReject = (rejection: HtsParseRejection) => {
    if (rejected.length < MAX_STORED_REJECTED) {
      rejected.push(rejection);
    }
    onEvent({ type: "reject", rejection });
  };

  for (const row of rows) {
    hasDataRow = true;
    rowNumber += 1;
    const rawCode = emptyToNull(row[htsIndex])?.replace(/\s+/g, "") ?? null;

    // Blank HTS number rows appear in some USITC exports for structural text.
    if (!rawCode) {
      const description = emptyToNull(row[descriptionIndex]);
      if (description) {
        pushWarning(
          `Row ${rowNumber}: structural row without HTS number was not imported (${description.slice(0, 80)}).`,
        );
      }
      continue;
    }

    const normalized = normalizeHtsCode(rawCode);
    if (!normalized) {
      pushReject({
        rowNumber,
        reason: "HTS number contains no digits.",
        rawCode,
      });
      continue;
    }

    if (seen.has(normalized)) {
      pushWarning(
        `Row ${rowNumber}: duplicate normalized code ${normalized} skipped.`,
      );
      continue;
    }
    seen.add(normalized);

    const description = emptyToNull(row[descriptionIndex]);
    if (!description) {
      pushReject({
        rowNumber,
        reason: "Missing description.",
        rawCode,
      });
      continue;
    }

    importableCount += 1;
    if (!buildEntries) {
      continue;
    }

    const indentRaw = emptyToNull(row[indentIndex]);
    const indent =
      indentRaw == null || !Number.isFinite(Number(indentRaw))
        ? null
        : Number(indentRaw);
    const display = formatHtsCodeDisplay(normalized) ?? rawCode;
    const parentNormalized = deriveParentNormalizedCode(normalized);
    const parentCode = parentNormalized
      ? (formatHtsCodeDisplay(parentNormalized) ?? parentNormalized)
      : null;

    const entry: ParsedHtsEntry = {
      htsCode: display,
      normalizedCode: normalized,
      parentCode,
      statisticalSuffix: deriveStatisticalSuffix(normalized),
      description,
      indent,
      classificationLevel: classifyHtsLevel(normalized, indent),
      unitOfQuantity: formatUnitCell(emptyToNull(row[unitIndex])),
      generalRate: emptyToNull(row[generalIndex]),
      specialRate: emptyToNull(row[specialIndex]),
      column2Rate: emptyToNull(row[column2Index]),
      quotaQuantity: emptyToNull(row[quotaIndex]),
      additionalDuties: emptyToNull(row[additionalIndex]),
      sourceMetadata: null,
    };

    onEvent({ type: "entry", entry });
  }

  if (!hasDataRow) {
    warnings.push("CSV did not contain a header plus data rows.");
  }

  return {
    format: "csv",
    importableCount,
    rejected,
    warnings,
  };
}

/**
 * Free-safe CSV import: summary pass (no row retention), then insert batches
 * with an awaitable flush callback so peak memory stays near batchSize.
 */
/**
 * Free-safe CSV import: cheap summary pass, then a second streaming pass that
 * flushes insert batches through an awaitable callback. Peak retained rows ≈ batchSize.
 */
export async function importUsitcHtsCsvInBatches(
  buffer: Buffer,
  options: {
    batchSize: number;
    flush: (batch: ParsedHtsEntry[]) => Promise<void>;
    skipSummary?: boolean;
    knownSummary?: HtsCsvWalkSummary;
  },
): Promise<HtsCsvWalkSummary & { importedCount: number }> {
  const content = buffer.toString("utf8").replace(/^\uFEFF/, "");
  const summary =
    options.skipSummary && options.knownSummary
      ? options.knownSummary
      : walkUsitcHtsCsv(
          buffer,
          () => {
            // summary-only: no entry retention
          },
          { buildEntries: false, content },
        );

  if (summary.importableCount === 0) {
    return { ...summary, importedCount: 0 };
  }

  let importedCount = 0;
  let batch: ParsedHtsEntry[] = [];
  const rowIter = iterateCsvRows(content);
  const headerRow = rowIter.next();
  if (headerRow.done) {
    return { ...summary, importedCount: 0 };
  }

  const header = headerRow.value.map(normalizeHeader);
  const indexOf = (aliases: string[]) =>
    header.findIndex((column) =>
      aliases.some((alias) => column === alias || column.includes(alias)),
    );
  const htsIndex = indexOf(["hts number", "hts"]);
  const indentIndex = indexOf(["indent"]);
  const descriptionIndex = indexOf(["description"]);
  const unitIndex = indexOf(["unit of quantity"]);
  const generalIndex = indexOf(["general rate"]);
  const specialIndex = indexOf(["special rate"]);
  const column2Index = indexOf(["column 2"]);
  const quotaIndex = indexOf(["quota"]);
  const additionalIndex = indexOf(["additional duties"]);
  if (htsIndex < 0 || descriptionIndex < 0) {
    throw new Error(
      "Unrecognized HTS CSV headers. Expected USITC columns such as HTS Number and Description.",
    );
  }

  const seen = new Set<string>();
  for (const row of rowIter) {
    const rawCode = emptyToNull(row[htsIndex])?.replace(/\s+/g, "") ?? null;
    if (!rawCode) continue;
    const normalized = normalizeHtsCode(rawCode);
    if (!normalized || seen.has(normalized)) continue;
    const description = emptyToNull(row[descriptionIndex]);
    if (!description) continue;
    seen.add(normalized);

    const indentRaw = emptyToNull(row[indentIndex]);
    const indent =
      indentRaw == null || !Number.isFinite(Number(indentRaw))
        ? null
        : Number(indentRaw);
    const display = formatHtsCodeDisplay(normalized) ?? rawCode;
    const parentNormalized = deriveParentNormalizedCode(normalized);
    batch.push({
      htsCode: display,
      normalizedCode: normalized,
      parentCode: parentNormalized
        ? (formatHtsCodeDisplay(parentNormalized) ?? parentNormalized)
        : null,
      statisticalSuffix: deriveStatisticalSuffix(normalized),
      description,
      indent,
      classificationLevel: classifyHtsLevel(normalized, indent),
      unitOfQuantity: formatUnitCell(emptyToNull(row[unitIndex])),
      generalRate: emptyToNull(row[generalIndex]),
      specialRate: emptyToNull(row[specialIndex]),
      column2Rate: emptyToNull(row[column2Index]),
      quotaQuantity: emptyToNull(row[quotaIndex]),
      additionalDuties: emptyToNull(row[additionalIndex]),
      sourceMetadata: null,
    });

    if (batch.length >= options.batchSize) {
      const toFlush = batch;
      batch = [];
      await options.flush(toFlush);
      importedCount += toFlush.length;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  if (batch.length > 0) {
    await options.flush(batch);
    importedCount += batch.length;
  }

  return { ...summary, importedCount };
}

/**
 * Parse official USITC HTS CSV exports into a structured result with rejections.
 * Prefer walkUsitcHtsCsv / importUsitcHtsCsvInBatches for large Free-tier imports.
 */
export function parseUsitcHtsCsvDetailed(buffer: Buffer): HtsParseResult {
  const rows: ParsedHtsEntry[] = [];
  const summary = walkUsitcHtsCsv(buffer, (event) => {
    if (event.type === "entry") {
      rows.push(event.entry);
    }
  });
  return {
    format: "csv",
    rows,
    rejected: summary.rejected,
    warnings: summary.warnings,
  };
}

/**
 * Parse official USITC HTS CSV exports.
 * Expected columns include: HTS Number, Indent, Description, Unit of Quantity,
 * General Rate of Duty, Special Rate of Duty, Column 2 Rate of Duty, ...
 */
export function parseUsitcHtsCsv(buffer: Buffer): ParsedHtsEntry[] {
  return parseUsitcHtsCsvDetailed(buffer).rows;
}
