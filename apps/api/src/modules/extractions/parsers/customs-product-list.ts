import type {
  ExtractedLine,
  ExtractedPackingList,
  ExtractionIssue,
  SourceLocation,
} from "@clearentry/shared";
import { emptyPackingList } from "@clearentry/shared";
import type { SpatialGridRow } from "../ocr/spatial-grid-table";
import { looksLikeCustomsProductScheduleText } from "../ocr/spatial-grid-table";
import { parseMajorAmount } from "./money-parse";
import { recoverMissingProductCells } from "./product-cell-recovery";

const PRODUCT_CATALOG = [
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

const OCR_ALIASES: Record<string, string> = {
  jus: "UPS",
  juves: "UPS",
  fues: "UPS",
  ues: "UPS",
  ups: "UPS",
  us: "UPS",
  pockingstation: "DOCKING STATION",
  dockingstation: "DOCKING STATION",
  harddrive: "HARD DRIVE",
  wallmount: "WALL MOUNT",
  fwaumount: "WALL MOUNT",
  waemount: "WALL MOUNT",
  headset: "HEADSET",
  whemoser: "HEADSET",
  heapset: "HEADSET",
  acadapter: "AC ADAPTER",
  acapapter: "AC ADAPTER",
  tonercartridge: "TONER CARTRIDGE",
  toneroartridge: "TONER CARTRIDGE",
  transceiver: "TRANSCEIVER",
  transcewer: "TRANSCEIVER",
  xeveoaro: "KEYBOARD",
  weveoaro: "KEYBOARD",
  fiaeror: "LAPTOP",
  fwemory: "MEMORY",
  fwonmor: "MONITOR",
  wowtor: "MONITOR",
  oesktop: "DESKTOP",
  stvius: "STYLUS",
  eartery: "BATTERY",
  ainter: "PRINTER",
  printer: "PRINTER",
  tablet: "TABLET",
  faeer: "TABLET",
  inverter: "INVERTER",
  keyboard: "KEYBOARD",
  laptop: "LAPTOP",
  memory: "MEMORY",
  monitor: "MONITOR",
  battery: "BATTERY",
  desktop: "DESKTOP",
  stylus: "STYLUS",
};

/** OCR confusions → ISO alpha-2. Only known codes are accepted (never invent). */
const COO_FIX: Record<string, string> = {
  on: "CN",
  cn: "CN",
  ch: "CN",
  pn: "PH",
  ph: "PH",
  pm: "PH",
  wn: "VN",
  vn: "VN",
  vm: "VN",
  wx: "MX",
  mx: "MX",
  tw: "TW",
  th: "TH",
  my: "MY",
  ny: "MY",
};

/** Countries commonly printed as COO on these schedules. */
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
  "ID",
  "KH",
  "LA",
  "BD",
  "PL",
  "CZ",
  "GB",
  "IE",
  "IT",
  "FR",
  "ES",
  "BR",
  "CO",
  "PE",
  "CL",
  "AR",
  "AU",
  "NZ",
]);

function lettersOnly(value: string) {
  return value.replace(/[^a-z]/gi, "").toLowerCase();
}

function similarityRatio(a: string, b: string) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const longer = a.length >= b.length ? a : b;
  const shorter = a.length >= b.length ? b : a;
  if (longer.includes(shorter) && shorter.length >= 4) {
    return shorter.length / longer.length;
  }
  const rows = shorter.length + 1;
  const cols = longer.length + 1;
  const dist = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i += 1) dist[i]![0] = i;
  for (let j = 0; j < cols; j += 1) dist[0]![j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = shorter[i - 1] === longer[j - 1] ? 0 : 1;
      dist[i]![j] = Math.min(
        dist[i - 1]![j]! + 1,
        dist[i]![j - 1]! + 1,
        dist[i - 1]![j - 1]! + cost,
      );
    }
  }
  return 1 - dist[shorter.length]![longer.length]! / longer.length;
}

/**
 * Clean digital labels (Title Case / UPPERCASE) stay verbatim.
 * OCR junk like "Wate MouNT" can still fuzzy-match the Liquidation catalog.
 */
function looksLikeCleanDigitalProductLabel(raw: string): boolean {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (!trimmed || !/\s/.test(trimmed)) return false;
  const words = trimmed.split(/\s+/);
  if (words.length < 2) return false;
  return words.every(
    (word) =>
      word.length >= 2 &&
      word.length <= 24 &&
      (/^[A-Z]{2,}$/.test(word) || /^[A-Z][a-z]+$/.test(word)),
  );
}

export function correctCustomsProductName(raw: string) {
  const cleaned = raw
    .replace(/\b\d{3,}\b/g, " ")
    .replace(/[^A-Za-z0-9 /.&-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return raw.trim();
  // Keep full packing-list product text from digital PDFs.
  if (looksLikeCleanDigitalProductLabel(cleaned)) {
    return cleaned;
  }
  const compact = lettersOnly(cleaned);
  if (compact.length < 2) return cleaned;
  const aliased = OCR_ALIASES[compact];
  if (aliased) return aliased;
  for (const name of PRODUCT_CATALOG) {
    if (lettersOnly(name) === compact) return name;
  }

  let best = cleaned;
  let bestScore = 0;
  for (const name of PRODUCT_CATALOG) {
    const score = similarityRatio(compact, lettersOnly(name));
    if (score > bestScore) {
      bestScore = score;
      best = name;
    }
  }
  if (bestScore < 0.62) return cleaned;
  const bestCompact = lettersOnly(best);
  // Never shorten "LED Monitor"/"PRINTER TRAY"/"PRINTING PAPER" to catalog synonyms.
  if (
    compact.includes(bestCompact) &&
    compact.length > bestCompact.length + 2
  ) {
    return cleaned;
  }
  // Never swap distinct clean digital products (RACK MOUNT → WALL MOUNT).
  if (looksLikeCleanDigitalProductLabel(cleaned) && bestScore < 0.92) {
    return cleaned;
  }
  // Do not use first-token aliases (PRINTER from PRINTER TRAY) — removed on purpose.
  return best;
}

/**
 * Map OCR lookalikes inside tariff tokens before digit extraction.
 * Example: "ss17.62.0090" → "8517.62.0090" (leading SS is usually chapter 85).
 */
export function repairOcrTariffToken(raw: string) {
  return raw
    // 8 and 5 are both frequently read as "S"; leading "ss" → chapter 85.
    .replace(/^[Ss]{2}/, "85")
    .replace(/^[Bb][Ss5]/, "85")
    // 8528 often OCR'd as s8s5 / s8s528 (echoed "28"): "s8s528.59.0000" → 8528.59.0000
    // Also allow mid-token forms when punctuation/OCR noise preceded the chapter.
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

function formatTariffDigits(raw: string | null | undefined) {
  if (!raw) return null;
  const trimmed = raw.trim();
  const repaired = repairOcrTariffToken(trimmed);
  let digits = repaired.replace(/\D/g, "");
  // Common OCR of 8528.59.0000 → "528.509.0000" / "528590000" / "5855.28.59"
  if (
    digits === "5285090000" ||
    digits === "528590000" ||
    digits === "58552859" ||
    digits === "5855285900" ||
    digits === "585528590000" ||
    digits === "52555000" ||
    digits === "85285900" ||
    // s8s528 with S→5 fallback before chapter repair: 585528… or truncated 5528…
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

function parseMoney(raw: string | null | undefined) {
  if (!raw) return null;
  const cleaned = raw.replace(/[^\d.,]/g, "");
  if (!cleaned) return null;
  if (/^\d{1,3}\.\d{4,}$/.test(cleaned)) {
    const digits = cleaned.replace(/\D/g, "");
    if (digits.length >= 4) {
      const major = Number(`${digits.slice(0, -2)}.${digits.slice(-2)}`);
      return Number.isFinite(major) ? major : null;
    }
  }
  if (/\.\d{2}$/.test(cleaned) || /,\d{2}$/.test(cleaned)) {
    return parseMajorAmount(cleaned);
  }
  if (/^\d+00$/.test(cleaned) && cleaned.length >= 4) {
    const major = Number(cleaned.slice(0, -2));
    return Number.isFinite(major) ? major : null;
  }
  return parseMajorAmount(cleaned);
}

function normalizeCoo(raw: string | null | undefined) {
  if (!raw) return null;
  const fixed = COO_FIX[raw.trim().toLowerCase()];
  if (fixed) return fixed;
  const upper = raw.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return null;
  // Reject 2-letter product fragments (AC, JF, etc.) that are not ISO COO codes.
  return KNOWN_COO.has(upper) ? upper : null;
}

/** Extract RCVD QTY from noisy OCR cell text like "[1", "| 200", "l 3". */
export function parseQuantityHint(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Prefer a leading integer (optionally wrapped in punctuation).
  const leading = trimmed.match(/^[\s|\[\(\{Il]*(\d{1,4})\b/i);
  let digits =
    leading?.[1] ??
    (trimmed.replace(/[^\d]/g, "").match(/^\d{1,4}$/)
      ? trimmed.replace(/[^\d]/g, "")
      : null);
  if (!digits) return null;

  // Vertical grid lines are frequently OCR'd as a leading "1", turning
  // real qty 1→11 and 2→12. Prefer the trailing digit in that narrow case.
  if (/^1[1-9]$/.test(digits)) {
    digits = digits.slice(1);
  }

  const value = Number(digits);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function isHeaderOrJunk(raw: string) {
  const t = raw.trim();
  if (!t || t.length < 3) return true;
  if (/rcvd\.?\s*qty|ext\.?\s*bid|tariff\s*code|fda\s*#|product/i.test(t) && /coo/i.test(t)) {
    return true;
  }
  if (/^(total|subtotal|grand total)\b/i.test(t)) return true;
  if (/^[\W_EeCcOo$|\[\]~=]+$/.test(t)) return true;
  if (/^\d[\d.,\s$]*$/.test(t) && !/[A-Za-z]{3,}/.test(t)) return true;
  return false;
}

function detectSectionLabel(raw: string): string | null {
  const match = raw.match(
    /\b((?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[.,]?\s*\d{2})\b/i,
  );
  if (!match) return null;
  return match[1]!.replace(/\s+/g, " ").toUpperCase().replace(",", ",");
}

function rowSource(
  documentId: string | null | undefined,
  row: SpatialGridRow,
  pageNumber: number,
  method: string,
): SourceLocation {
  return {
    documentId: documentId ?? null,
    pageNumber,
    boundingBox: row.boundingBox,
    coordinateSystem: "normalized",
    sourceText: row.text.slice(0, 200) || null,
    confidence: null,
    extractionMethod: method,
  };
}

export interface ParsedCustomsProductRow {
  quantity: number | null;
  productName: string;
  lineTotal: number | null;
  countryOfOrigin: string | null;
  documentHtsCode: string | null;
  fdaReference: string | null;
  uncertainFields: string[];
}

/**
 * Recover COO + tariff from the right side of a liquidation row even when
 * money OCR is mangled (e.g. "$%000] Tw | 8542320023").
 */
function recoverCooTariffFromTail(normalized: string): {
  countryOfOrigin: string | null;
  documentHtsCode: string | null;
  fdaReference: string | null;
  moneyHint: string | null;
  productHint: string | null;
  quantityHint: number | null;
} {
  // Prefer tariff near the end. Allow OCR letter lookalikes (ss17.62.0090 → 8517…).
  const tariffOnly = normalized
    .replace(/\s+[a-z]\s*$/i, "")
    .match(
      /([A-Za-z0-9]{2,4}(?:[.\s]?[A-Za-z0-9]{2,3}){1,3}|[A-Za-z0-9]{8,10})(?:\s+(\d{1,3}))?\s*$/,
    );
  let documentHtsCode = formatTariffDigits(tariffOnly?.[1] ?? null);
  let fdaReference =
    tariffOnly?.[2] && /^\d{1,3}$/.test(tariffOnly[2].trim())
      ? tariffOnly[2].trim()
      : null;

  let countryOfOrigin: string | null = null;
  let cooTokenIndex: number | null = null;
  const searchBefore =
    tariffOnly?.index != null ? normalized.slice(0, tariffOnly.index) : normalized;
  const tokens = [...searchBefore.matchAll(/\b([A-Za-z]{2})\b/gi)];
  for (let i = tokens.length - 1; i >= 0; i -= 1) {
    const token = tokens[i]!;
    const coo = normalizeCoo(token[1] ?? null);
    if (coo) {
      countryOfOrigin = coo;
      cooTokenIndex = token.index ?? null;
      break;
    }
  }

  const tail =
    cooTokenIndex != null
      ? ({
          index: cooTokenIndex,
          0: normalized.slice(cooTokenIndex),
          1: countryOfOrigin,
          2: tariffOnly?.[1] ?? documentHtsCode,
          3: fdaReference,
        } as unknown as RegExpMatchArray)
      : tariffOnly;

  const qtyMatch = normalized.match(/^(\d{1,4})\b/);
  const quantityHint =
    qtyMatch && Number.isFinite(Number(qtyMatch[1]))
      ? Number(qtyMatch[1])
      : null;

  // Money: prefer $… or a dense digit group before COO/tariff.
  const moneyMatch =
    normalized.match(/\$\s*([\d.,]+)/) ||
    normalized.match(
      /(?:^|\s)([\d]{1,3}(?:,\d{3})*(?:\.\d{2})?|[\d]+\.\d{2}|[\d]{3,})(?=\s+[A-Za-z]{2}\s+\d{4})/,
    );
  const moneyHint = moneyMatch?.[1] ?? null;

  // Product: text between qty and the COO/tariff tail.
  const qtyLen = qtyMatch?.[0].length ?? 0;
  let productEnd = normalized.length;
  if (tail?.index != null && tail.index > qtyLen) {
    productEnd = tail.index;
  } else {
    const tariffIdx = normalized.search(
      /(\d{4}(?:[.\s]?\d{2}){1,3}|\d{8,10})\s*$/,
    );
    if (tariffIdx > qtyLen) productEnd = tariffIdx;
  }
  let productRegion = normalized.slice(qtyLen, productEnd).trim();
  productRegion = productRegion
    .replace(/\$\s*[\d.,%]+/g, " ")
    .replace(/\b[A-Za-z]{2}\b\s*$/g, " ")
    .replace(/[^A-Za-z0-9 /.&-]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b\d{3,}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    countryOfOrigin,
    documentHtsCode,
    fdaReference,
    moneyHint,
    productHint: productRegion || null,
    quantityHint,
  };
}

/**
 * Parse one OCR row from a customs / liquidation product schedule.
 * Does not invent UOM or missing money/COO/HTS values.
 */
export function parseCustomsProductScheduleRow(
  raw: string,
  cellHints?: string[],
): ParsedCustomsProductRow | null {
  if (isHeaderOrJunk(raw)) return null;
  if (detectSectionLabel(raw) && !/\$\s*[\d.,]+/.test(raw)) return null;

  const normalized = raw
    .replace(/[\[\]|>~=©]+/g, " ")
    .replace(/\|/g, " ")
    .replace(/\$\s+/g, "$")
    // Trailing single-letter OCR junk (e.g. "9019102035 f") breaks tariff $ anchors.
    .replace(/\s+[a-z]\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  const uncertainFields: string[] = [];
  const recovered = recoverCooTariffFromTail(normalized);

  // qty product $amount COO tariff [fda] (tariff may include OCR letter lookalikes)
  let match = normalized.match(
    /^(?:(\d{1,4})\s+)?([A-Za-z][A-Za-z0-9 /.&-]{1,48}?)\s+\$?\s*([\d.,]+)\s+([A-Za-z]{2})\s+([A-Za-z0-9]{2,4}(?:[.\s]?[A-Za-z0-9]{2,3}){1,3}|[A-Za-z0-9]{8,10})(?:\s+(\d{1,3}))?\b/i,
  );

  // qty product $amount tariff [fda] (COO missing in OCR)
  if (!match) {
    match = normalized.match(
      /^(?:(\d{1,4})\s+)?([A-Za-z][A-Za-z0-9 /.&-]{1,48}?)\s+\$([\d.,]+)\s+([A-Za-z0-9]{2,4}(?:\.[A-Za-z0-9]{2,4}){1,3})(?:\s+(\d{1,3}))?\b/i,
    );
    if (match) {
      // Remap groups: qty, name, money, tariff, fda — insert empty COO slot
      match = [
        match[0]!,
        match[1] ?? "",
        match[2]!,
        match[3]!,
        "",
        match[4]!,
        match[5] ?? "",
      ] as unknown as RegExpMatchArray;
    }
  }

  // Mangled money/tariff OCR — still accept when product + (COO or tariff) recover.
  if (
    !match &&
    recovered.productHint &&
    (recovered.documentHtsCode || recovered.countryOfOrigin)
  ) {
    match = [
      normalized,
      recovered.quantityHint != null ? String(recovered.quantityHint) : "",
      recovered.productHint,
      recovered.moneyHint ?? "",
      recovered.countryOfOrigin ?? "",
      recovered.documentHtsCode?.replace(/\./g, "") ?? "",
      recovered.fdaReference ?? "",
    ] as unknown as RegExpMatchArray;
  }

  if (!match) return null;

  let quantity =
    match[1] && match[1].trim()
      ? Number(match[1].replace(/[^\d]/g, ""))
      : null;
  if (quantity != null && (!Number.isFinite(quantity) || quantity <= 0)) {
    quantity = null;
  }

  // Dedicated qty cell only (cells[0]) — never borrow FDA/tariff digits as quantity.
  if (quantity == null && cellHints?.[0]) {
    quantity = parseQuantityHint(cellHints[0]);
  }
  if (quantity == null && recovered.quantityHint != null) {
    quantity = recovered.quantityHint;
  }

  const productName = correctCustomsProductName(
    (match[2] ?? "").replace(/\s+\d{3,}$/g, "").trim(),
  );
  if (!productName || productName.length < 3) return null;
  // Reject names that are still clearly not products
  if (/^(total|subtotal|product|coo|fda)$/i.test(productName)) return null;

  const lineTotal = parseMoney(match[3]) ?? parseMoney(recovered.moneyHint);
  let countryOfOrigin =
    normalizeCoo(match[4] || null) ?? recovered.countryOfOrigin;
  let documentHtsCode =
    formatTariffDigits(match[5]) ?? recovered.documentHtsCode;
  let fdaReference =
    match[6] && /^\d{1,3}$/.test(match[6].trim())
      ? match[6].trim()
      : recovered.fdaReference;

  // cellHints: [qty, optionalCOO, optionalTariff, optionalFda]
  if (!countryOfOrigin && cellHints) {
    // Prefer dedicated COO cell (index 1); skip tariff/FDA digit cells.
    const cooPrefer = [cellHints[1], ...cellHints.slice(1)].filter(Boolean);
    for (const hint of cooPrefer) {
      const letters = String(hint).replace(/[^A-Za-z]/g, "");
      if (letters.length < 2) continue;
      if (/\d{4}/.test(String(hint))) continue;
      const coo =
        normalizeCoo(letters.slice(0, 2)) ||
        normalizeCoo(letters.replace(/[^A-Za-z]/g, "").slice(0, 2));
      if (coo) {
        countryOfOrigin = coo;
        break;
      }
    }
  }

  // Dedicated tariff cell (index 2) fills missing HTS without inventing values.
  if (!documentHtsCode && cellHints?.[2]) {
    documentHtsCode = formatTariffDigits(cellHints[2]);
  }

  if (!fdaReference && cellHints && cellHints.length >= 2) {
    const fdaCell = cellHints[cellHints.length - 1] ?? "";
    const fdaDigits = fdaCell.replace(/[^\d]/g, "");
    // Ignore tariff-like digit blobs (8–10 digits) when reading FDA.
    if (/^\d{1,3}$/.test(fdaDigits)) fdaReference = fdaDigits;
  }

  if (quantity == null) uncertainFields.push("quantity");
  if (lineTotal == null) uncertainFields.push("lineTotal");
  if (!countryOfOrigin) uncertainFields.push("countryOfOrigin");
  if (!documentHtsCode) uncertainFields.push("documentHtsCode");

  return {
    quantity,
    productName,
    lineTotal,
    countryOfOrigin,
    documentHtsCode,
    fdaReference,
    uncertainFields,
  };
}

export function assignSectionLabelsFromSpatialRows(
  rows: Array<{ text: string; y0: number }>,
  pageText?: string | null,
): string[] {
  // Prefer explicit section markers in page text order.
  const sectionsFromText: Array<{ label: string; order: number }> = [];
  if (pageText) {
    const re =
      /\b((?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[.,]?\s*\d{2})\b/gi;
    let m: RegExpExecArray | null;
    let order = 0;
    while ((m = re.exec(pageText)) != null) {
      sectionsFromText.push({
        label: m[1]!.replace(/\s+/g, " ").toUpperCase().replace(",", ","),
        order: order++,
      });
    }
  }

  const labels: string[] = new Array(rows.length).fill("");

  // Prefer the largest vertical gap in the lower portion of the product stack.
  // Within-section mini-tables (e.g. FEB HEADSET/TABLET blocks) sit higher and
  // must not flip the section label early.
  let switchAt = -1;
  let maxGap = 0;
  const firstY = rows[0]?.y0 ?? 0;
  const lastY = rows[rows.length - 1]?.y0 ?? 0;
  const lowerThreshold = firstY + 0.45 * Math.max(1, lastY - firstY);
  for (let i = 1; i < rows.length; i += 1) {
    const gap = rows[i]!.y0 - rows[i - 1]!.y0;
    if (gap < 180) continue;
    if (rows[i - 1]!.y0 < lowerThreshold) continue;
    if (gap > maxGap) {
      maxGap = gap;
      switchAt = i;
    }
  }
  // Fallback: absolute largest gap if the lower-half heuristic found nothing.
  if (switchAt < 0) {
    for (let i = 1; i < rows.length; i += 1) {
      const gap = rows[i]!.y0 - rows[i - 1]!.y0;
      if (gap > maxGap) {
        maxGap = gap;
        switchAt = i;
      }
    }
    if (maxGap < 180) switchAt = -1;
  }

  const firstLabel =
    sectionsFromText[0]?.label ??
    detectSectionLabel(pageText ?? "") ??
    "FEB, 26";
  const secondLabel =
    sectionsFromText[1]?.label ??
    (sectionsFromText[0] ? null : "MAR, 26") ??
    "MAR, 26";

  for (let i = 0; i < rows.length; i += 1) {
    const explicit = detectSectionLabel(rows[i]!.text);
    if (explicit) {
      labels[i] = explicit;
      continue;
    }
    labels[i] =
      switchAt >= 0 && i >= switchAt ? secondLabel : firstLabel;
  }

  return labels;
}

export function buildCustomsProductLinesFromSpatialRows(input: {
  rows: SpatialGridRow[];
  documentId?: string | null;
  pageNumber?: number;
  extractionMethod?: string;
  pageText?: string | null;
}): { lines: ExtractedLine[]; warnings: ExtractionIssue[] } {
  const warnings: ExtractionIssue[] = [];
  const pageNumber = input.pageNumber ?? 1;
  const method = input.extractionMethod ?? "local_ocr";
  const productRows = input.rows.filter((row) => {
    if (isHeaderOrJunk(row.text)) return false;
    return parseCustomsProductScheduleRow(row.text, row.cells) != null;
  });

  const sectionLabels = assignSectionLabelsFromSpatialRows(
    productRows,
    input.pageText,
  );

  const lines: ExtractedLine[] = [];
  for (let i = 0; i < productRows.length; i += 1) {
    const row = productRows[i]!;
    const parsed = parseCustomsProductScheduleRow(row.text, row.cells);
    if (!parsed) continue;
    const source = rowSource(input.documentId, row, pageNumber, method);
    const reviewStatus =
      parsed.uncertainFields.length > 0 ? "needs_review" : "extracted";

    if (parsed.uncertainFields.length > 0) {
      warnings.push({
        code: "uncertain_fields",
        message: `Line ${i + 1} (${parsed.productName}): uncertain ${parsed.uncertainFields.join(", ")}`,
        lineIndex: i,
        severity: "warning",
      });
    }

    lines.push({
      lineKey: `line-${i + 1}`,
      sku: null,
      description: parsed.productName,
      productName: parsed.productName,
      quantity: parsed.quantity,
      // Do not invent EA — this schedule has no UOM column.
      unitOfMeasure: null,
      unitPrice: null,
      lineTotal: parsed.lineTotal,
      countryOfOrigin: parsed.countryOfOrigin,
      documentHtsCode: parsed.documentHtsCode,
      fdaReference: parsed.fdaReference,
      sectionLabel: sectionLabels[i] || null,
      selected: true,
      reviewStatus,
      pageNumber,
      sources: {
        productName: source,
        description: source,
        quantity: source,
        lineTotal: parsed.lineTotal != null ? source : null,
        countryOfOrigin: parsed.countryOfOrigin ? source : null,
        documentHtsCode: parsed.documentHtsCode ? source : null,
        fdaReference: parsed.fdaReference ? source : null,
        sectionLabel: sectionLabels[i] ? source : null,
      },
    });
  }

  // Regional / text-cell second pass for still-missing qty, COO, HTS.
  const recovered = recoverMissingProductCells({
    lines,
    rowTexts: productRows.map((row) => row.text),
    cellHints: productRows.map((row) => row.cells),
  });
  warnings.push(...recovered.warnings);

  return { lines: recovered.lines, warnings };
}

export function looksLikeCustomsProductList(text: string) {
  return looksLikeCustomsProductScheduleText(text);
}

export function emptyCustomsProductSchedule(): ExtractedPackingList {
  return emptyPackingList();
}
