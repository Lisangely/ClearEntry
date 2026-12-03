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

function parseCsv(content: string): string[][] {
  const rows: string[][] = [];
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
      rows.push(row);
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
    rows.push(row);
  }

  return rows;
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

/**
 * Parse official USITC HTS CSV exports into a structured result with rejections.
 */
export function parseUsitcHtsCsvDetailed(buffer: Buffer): HtsParseResult {
  const content = buffer.toString("utf8").replace(/^\uFEFF/, "");
  const table = parseCsv(content);
  if (table.length < 2) {
    return {
      format: "csv",
      rows: [],
      rejected: [],
      warnings: ["CSV did not contain a header plus data rows."],
    };
  }

  const header = table[0]!.map(normalizeHeader);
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

  const rows: ParsedHtsEntry[] = [];
  const rejected: HtsParseRejection[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();

  for (let index = 1; index < table.length; index += 1) {
    const rowNumber = index + 1;
    const row = table[index]!;
    const rawCode = emptyToNull(row[htsIndex])?.replace(/\s+/g, "") ?? null;

    // Blank HTS number rows appear in some USITC exports for structural text.
    if (!rawCode) {
      const description = emptyToNull(row[descriptionIndex]);
      if (description) {
        warnings.push(
          `Row ${rowNumber}: structural row without HTS number was not imported (${description.slice(0, 80)}).`,
        );
      }
      continue;
    }

    const normalized = normalizeHtsCode(rawCode);
    if (!normalized) {
      rejected.push({
        rowNumber,
        reason: "HTS number contains no digits.",
        rawCode,
      });
      continue;
    }

    if (seen.has(normalized)) {
      warnings.push(
        `Row ${rowNumber}: duplicate normalized code ${normalized} skipped.`,
      );
      continue;
    }
    seen.add(normalized);

    const description = emptyToNull(row[descriptionIndex]);
    if (!description) {
      rejected.push({
        rowNumber,
        reason: "Missing description.",
        rawCode,
      });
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

    rows.push({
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
    });
  }

  return { format: "csv", rows, rejected, warnings };
}

/**
 * Parse official USITC HTS CSV exports.
 * Expected columns include: HTS Number, Indent, Description, Unit of Quantity,
 * General Rate of Duty, Special Rate of Duty, Column 2 Rate of Duty, ...
 */
export function parseUsitcHtsCsv(buffer: Buffer): ParsedHtsEntry[] {
  return parseUsitcHtsCsvDetailed(buffer).rows;
}
