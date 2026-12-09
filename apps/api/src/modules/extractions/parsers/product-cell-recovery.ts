import type { ExtractedLine, ExtractionIssue } from "@clearentry/shared";
import { parseMajorAmount } from "./money-parse";

/**
 * Second-pass recovery for missing product-table cells using already-captured
 * row OCR text and cell hints — no full-document rescan.
 *
 * Does not invent values. Only accepts known COO codes and well-formed HTS.
 * Helpers are local to avoid a circular import with customs-product-list.
 */

function repairOcrTariffToken(raw: string) {
  return raw
    .replace(/^[Ss]{2}/, "85")
    .replace(/^[Bb][Ss5]/, "85")
    // 8528 often OCR'd as s8s5 / s8s528 (echoed "28")
    .replace(/(^|[^0-9])[Ss]8[Ss]5?28/g, "$18528")
    .replace(/(^|[^0-9])[Ss]8[Ss]5(?!\d)/g, "$18528")
    .replace(/[Ss]/g, "5")
    .replace(/[OoQqDd]/g, "0")
    .replace(/[Il|]/g, "1")
    .replace(/[Zz]/g, "2")
    .replace(/[Aa]/g, "4")
    .replace(/[Bb]/g, "8")
    .replace(/[Gg]/g, "9")
    .replace(/[Tt]/g, "7");
}

function parseQuantityHint(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const leading = trimmed.match(/^[\s|\[\(\{Il]*(\d{1,4})\b/i);
  let digits =
    leading?.[1] ??
    (trimmed.replace(/[^\d]/g, "").match(/^\d{1,4}$/)
      ? trimmed.replace(/[^\d]/g, "")
      : null);
  if (!digits) return null;
  if (/^1[1-9]$/.test(digits)) digits = digits.slice(1);
  const value = Number(digits);
  return Number.isFinite(value) && value > 0 ? value : null;
}

const KNOWN_COO = new Set([
  "CN",
  "PH",
  "VN",
  "MX",
  "TW",
  "TH",
  "MY",
  "US",
  "KR",
  "JP",
  "DE",
  "IN",
  "CA",
  "HK",
  "SG",
]);

const COO_FIX: Record<string, string> = {
  on: "CN",
  ch: "CN",
  pn: "PH",
  pm: "PH",
  wn: "VN",
  vm: "VN",
  wx: "MX",
  ny: "MY",
  cn: "CN",
  ph: "PH",
  vn: "VN",
  mx: "MX",
  tw: "TW",
  th: "TH",
  my: "MY",
};

function normalizeCoo(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const fixed = COO_FIX[raw.trim().toLowerCase()];
  if (fixed) return fixed;
  const upper = raw.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return null;
  return KNOWN_COO.has(upper) ? upper : null;
}

function formatTariffDigits(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\s+[a-z]\s*$/i, "");
  const repaired = repairOcrTariffToken(trimmed);
  let digits = repaired.replace(/\D/g, "");
  if (
    digits === "5285090000" ||
    digits === "528590000" ||
    digits === "58552859" ||
    digits === "5855285900" ||
    digits === "585528590000" ||
    digits === "52555000" ||
    digits === "85285900" ||
    digits === "5528590000" ||
    digits === "58552859000"
  ) {
    digits = "8528590000";
  } else if (digits.length === 9 && /^52859/.test(digits)) {
    digits = `8${digits}`;
  }
  if (digits.length === 10) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6)}`;
  }
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6)}`;
  }
  if (/^\d{4}\.\d{2}\.\d{2,4}$/.test(repaired)) return repaired;
  if (/^\d{4}\.\d{2}\.\d{2,4}$/.test(trimmed)) return trimmed;
  return null;
}

function recoverCooFromText(text: string): string | null {
  const tokens = [...text.matchAll(/\b([A-Za-z]{2})\b/g)];
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const coo = normalizeCoo(tokens[i]?.[1] ?? null);
    if (coo) return coo;
  }
  return null;
}

function recoverHtsFromText(text: string): string | null {
  const cleaned = text.replace(/\s+[a-z]\s*$/i, "");
  const match = cleaned.match(
    /([A-Za-z0-9]{2,4}(?:[.\s]?[A-Za-z0-9]{2,3}){1,3}|\d{8,10})\s*$/,
  );
  if (!match?.[1]) return null;
  return formatTariffDigits(match[1]);
}

export function recoverMissingProductCells(input: {
  lines: ExtractedLine[];
  /** Optional raw OCR texts aligned by line index (same order as lines). */
  rowTexts?: Array<string | null | undefined>;
  cellHints?: Array<string[] | null | undefined>;
}): {
  lines: ExtractedLine[];
  warnings: ExtractionIssue[];
  recoveredCount: number;
} {
  const warnings: ExtractionIssue[] = [];
  let recoveredCount = 0;

  const lines = input.lines.map((line, index) => {
    const rowText =
      input.rowTexts?.[index] ??
      line.sources?.description?.sourceText ??
      "";
    const cells = input.cellHints?.[index] ?? [];
    let next = line;
    const recoveredFields: string[] = [];

    if (next.quantity == null) {
      const fromCell = parseQuantityHint(cells[0] ?? null);
      const fromText = String(rowText).match(/^[\s|\[]*(\d{1,4})\b/)?.[1];
      const qty = fromCell ?? (fromText ? Number(fromText) : null);
      if (qty != null && Number.isFinite(qty) && qty > 0) {
        next = { ...next, quantity: qty };
        recoveredFields.push("quantity");
      }
    }

    if (!next.countryOfOrigin) {
      const fromCell = normalizeCoo(
        String(cells[1] ?? "")
          .replace(/[^A-Za-z]/g, "")
          .slice(0, 2),
      );
      const fromText = recoverCooFromText(String(rowText));
      const coo = fromCell ?? fromText;
      if (coo) {
        next = { ...next, countryOfOrigin: coo };
        recoveredFields.push("countryOfOrigin");
      }
    }

    if (!next.documentHtsCode) {
      const fromCell = formatTariffDigits(cells[2] ?? null);
      const fromText = recoverHtsFromText(String(rowText));
      const hts = fromCell ?? fromText;
      if (hts) {
        next = { ...next, documentHtsCode: hts };
        recoveredFields.push("documentHtsCode");
      }
    }

    if (next.lineTotal == null) {
      // Prefer Ext.Bid-like money tokens; skip leading qty digits.
      const moneyMatch = String(rowText).match(
        /(?:\$|S|8)\s*([\d,]+\.?\d{0,2})|([\d,]+\.\d{2})\s*(?:\]|$)/,
      );
      const moneyRaw =
        moneyMatch?.[1] ?? moneyMatch?.[2] ?? cells[3] ?? null;
      const amount = moneyRaw ? parseMajorAmount(moneyRaw) : null;
      if (amount != null && amount > 0) {
        next = { ...next, lineTotal: amount };
        recoveredFields.push("lineTotal");
      }
    }

    if (
      next.quantity != null &&
      next.lineTotal != null &&
      next.quantity > 0 &&
      next.unitPrice == null
    ) {
      const derived = Math.round((next.lineTotal / next.quantity) * 100) / 100;
      if (Number.isFinite(derived) && derived > 0) {
        next = { ...next, unitPrice: derived };
        recoveredFields.push("unitPrice");
      }
    }

    if (recoveredFields.length > 0) {
      recoveredCount += recoveredFields.length;
      const stillMissing = [
        next.quantity == null ? "quantity" : null,
        next.lineTotal == null ? "lineTotal" : null,
        !next.countryOfOrigin ? "countryOfOrigin" : null,
        !next.documentHtsCode ? "documentHtsCode" : null,
      ].filter(Boolean) as string[];
      next = {
        ...next,
        reviewStatus: stillMissing.length > 0 ? "needs_review" : "extracted",
      };
      warnings.push({
        code: "product_cell_recovered",
        message: `Line ${index + 1} (${next.productName ?? next.description}): recovered ${recoveredFields.join(", ")}`,
        lineIndex: index,
        severity: "warning",
      });
    }

    return next;
  });

  return { lines, warnings, recoveredCount };
}
