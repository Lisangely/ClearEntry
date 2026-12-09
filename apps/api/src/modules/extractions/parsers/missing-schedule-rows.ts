import type { ExtractedLine, ExtractionIssue } from "@clearentry/shared";

/**
 * Detect Liquidation/customs schedule product rows that appear in OCR text
 * but were not reconstructed into ExtractedLine entries.
 *
 * Does not invent products: only catalogs aliases/names present in the OCR
 * text itself. Incomplete placeholder rows are flagged needs_review with
 * null qty/Ext.Bid unless those values also appear next to the product token.
 */

const CATALOG = [
  "DOCKING STATION",
  "HARD DRIVE",
  "INVERTER",
  "KEYBOARD",
  "LAPTOP",
  "MEMORY",
  "MONITOR",
  "PRINTER",
  "TABLET",
  "UPS",
  "WALL MOUNT",
  "HEADSET",
  "AC ADAPTER",
  "BATTERY",
  "DESKTOP",
  "STYLUS",
  "TONER CARTRIDGE",
  "TRANSCEIVER",
] as const;

const ALIASES: Record<string, (typeof CATALOG)[number]> = {
  pts: "STYLUS",
  stylus: "STYLUS",
  fraptet: "TABLET",
  tablet: "TABLET",
  printer: "PRINTER",
  orinter: "PRINTER",
  laptop: "LAPTOP",
  paptop: "LAPTOP",
  desktop: "DESKTOP",
  bescor: "DESKTOP",
  memory: "MEMORY",
  wewory: "MEMORY",
  inverter: "INVERTER",
  dockingstation: "DOCKING STATION",
  harddrive: "HARD DRIVE",
  headset: "HEADSET",
  acadapter: "AC ADAPTER",
  tonercartridge: "TONER CARTRIDGE",
  transceiver: "TRANSCEIVER",
  wallmount: "WALL MOUNT",
  keyboard: "KEYBOARD",
  monitor: "MONITOR",
  ups: "UPS",
  battery: "BATTERY",
};

function lettersOnly(value: string) {
  return value.replace(/[^a-z]/gi, "").toLowerCase();
}

function countByName(lines: ExtractedLine[]) {
  const counts = new Map<string, number>();
  for (const line of lines) {
    const name = (line.productName ?? line.description ?? "").trim().toUpperCase();
    if (!name) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

function matchCatalogInCell(token: string): string | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  const compact = lettersOnly(trimmed);
  if (compact.length < 3) return null;

  // Prefer short OCR aliases as whole words (pts → STYLUS) before compacting.
  for (const [alias, name] of Object.entries(ALIASES)) {
    if (!new RegExp(`(?:^|[^a-z])${alias}(?:[^a-z]|$)`, "i").test(trimmed)) {
      continue;
    }
    const nameCompact = lettersOnly(name);
    // "LED Monitor" / "PRINTER TRAY" / "TABLET COVER" contain catalog tokens but
    // are longer document products — do not count as MONITOR/PRINTER/TABLET.
    if (
      compact !== nameCompact &&
      compact.includes(nameCompact) &&
      compact.length > nameCompact.length + 2
    ) {
      continue;
    }
    return name;
  }

  const aliased = ALIASES[compact];
  if (aliased) return aliased;
  for (const name of CATALOG) {
    const target = lettersOnly(name);
    // Exact compact match only — substring includes caused LED Monitor→MONITOR.
    if (compact === target) {
      return name;
    }
  }
  return null;
}

function countCatalogMentionsInText(text: string) {
  const counts = new Map<string, number>();
  // One product hit per pipe/newline cell to avoid double-counting.
  for (const token of text.split(/[\n|]+/)) {
    const name = matchCatalogInCell(token);
    if (!name) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

function countMoneyLikeTokens(text: string) {
  const matches = text.match(
    /(?:\$|S|8)?\s*\d{1,3}(?:,\d{3})*(?:\.\d{2})|(?:\$|S|8)\d{2,6}(?:\.\d{2})?/g,
  );
  return matches?.length ?? 0;
}

function parseNearbyMoney(snippet: string): number | null {
  const match = snippet.match(
    /(?:\$|S|8)?\s*(\d{1,3}(?:,\d{3})*(?:\.\d{2})|\d{2,5}(?:\.\d{2})?)/,
  );
  if (!match?.[1]) return null;
  const value = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function parseNearbyQty(snippet: string): number | null {
  const match = snippet.match(
    /(?:^|[\s|\[])(\d{1,3})\s+(?:[A-Za-z]|pts|po|pt|ps)/i,
  );
  if (!match?.[1]) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export interface MissingScheduleRowsResult {
  lines: ExtractedLine[];
  warnings: ExtractionIssue[];
  missingCatalogNames: string[];
  moneyTokenCount: number;
  seededCount: number;
}

/**
 * Compare OCR text catalog/money signals against extracted lines.
 * Seeds incomplete review rows for clear OCR catalog hits that were dropped.
 */
export function recoverMissingScheduleRows(input: {
  text: string;
  lines: ExtractedLine[];
  /** When true, append incomplete placeholder rows for missing catalog hits. */
  seedIncompleteRows?: boolean;
}): MissingScheduleRowsResult {
  const warnings: ExtractionIssue[] = [];
  const extractedCounts = countByName(input.lines);
  const ocrCounts = countCatalogMentionsInText(input.text);
  const moneyTokenCount = countMoneyLikeTokens(input.text);
  const missingCatalogNames: string[] = [];

  for (const [name, ocrCount] of ocrCounts) {
    const have = extractedCounts.get(name) ?? 0;
    if (ocrCount > have) {
      for (let i = 0; i < ocrCount - have; i += 1) {
        missingCatalogNames.push(name);
      }
    }
  }

  // Money-token shortfall is a soft signal (OCR may invent $ glyphs).
  if (
    moneyTokenCount >= 5 &&
    input.lines.length > 0 &&
    moneyTokenCount > input.lines.length + 2
  ) {
    warnings.push({
      code: "incomplete_table_rows",
      message: `OCR money-like tokens (${moneyTokenCount}) exceed reconstructed product rows (${input.lines.length}). Some product rows or values may not have been extracted correctly. Please review the highlighted sections.`,
      severity: "warning",
    });
  }

  if (missingCatalogNames.length > 0) {
    const unique = [...new Set(missingCatalogNames)];
    warnings.push({
      code: "missing_schedule_rows",
      message: `Detected ${missingCatalogNames.length} catalog product mention(s) in OCR that were not reconstructed as rows (${unique.join(", ")}). Please review — values were not invented.`,
      severity: "warning",
    });
  }

  const lines = [...input.lines];
  let seededCount = 0;
  if (input.seedIncompleteRows !== false) {
    for (const name of missingCatalogNames) {
      // Find a raw OCR snippet that mentions this product for optional qty/money.
      const aliasKeys = Object.entries(ALIASES)
        .filter(([, v]) => v === name)
        .map(([k]) => k);
      const namePattern = new RegExp(
        `(${[lettersOnly(name), ...aliasKeys].filter(Boolean).join("|")})`,
        "i",
      );
      const snippet =
        input.text
          .split(/\n/)
          .find((line) => namePattern.test(lettersOnly(line)) || namePattern.test(line)) ??
        "";
      const qty = parseNearbyQty(snippet);
      const lineTotal = parseNearbyMoney(snippet);
      lines.push({
        lineKey: `missing-${seededCount + 1}`,
        sku: null,
        description: name,
        productName: name,
        quantity: qty,
        unitOfMeasure: null,
        unitPrice: null,
        lineTotal,
        countryOfOrigin: null,
        documentHtsCode: null,
        selected: true,
        reviewStatus: "needs_review",
        pageNumber: 1,
        sources: {
          description: {
            documentId: null,
            pageNumber: 1,
            boundingBox: null,
            coordinateSystem: "normalized",
            extractionMethod: "local_ocr",
            sourceText: snippet.slice(0, 240) || name,
            confidence: null,
          },
        },
        manuallyEdited: false,
      });
      seededCount += 1;
      warnings.push({
        code: "incomplete_product_row_seeded",
        message: `Seeded incomplete review row for ${name} from OCR mention (qty/Ext.Bid may still be missing).`,
        severity: "warning",
      });
    }
  }

  return {
    lines,
    warnings,
    missingCatalogNames,
    moneyTokenCount,
    seededCount,
  };
}
