import type {
  ExtractedLine,
  ExtractionIssue,
  SourceLocation,
} from "@clearentry/shared";
import { looksLikeCustomsProductScheduleText } from "../ocr/spatial-grid-table";
import { almostEqual, parseMajorAmount } from "./money-parse";
import {
  expandCompoundHeaderCell,
  mapHeaderToColumn,
  normalizeHeaderToken,
  TABLE_HEADER_ALIASES,
} from "./field-labels";
import { locateTextInSegments } from "./field-recognize";
import type { OcrTextSegment } from "../ocr/types";

/**
 * Packing/customs bid exports (TD Synnex, Liquidation) are often uploaded as
 * commercial_invoice. Reuse dedicated packing row parsers whenever those
 * columns are present, even on the invoice path.
 */
export function shouldUsePackingBidExportParsers(
  mode: "invoice" | "packing_list" | undefined,
  text: string,
) {
  if (mode === "packing_list") return true;
  return looksLikeCustomsProductScheduleText(text);
}

function isSectionHeaderRow(raw: string) {
  const trimmed = raw.trim().replace(/^[\[\]|>~\s]+|[\[\]|>~\s|]+$/g, "");
  // Liquidation / customs schedule month section labels (e.g. "FEB, 26", "[FEB, 26 |").
  return /^(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[.,]?\s*\d{0,2}$/i.test(
    trimmed,
  );
}

function parseSectionLabel(raw: string): string | null {
  if (!isSectionHeaderRow(raw)) return null;
  const cleaned = raw.trim().replace(/^[\[\]|>~\s]+|[\[\]|>~\s|]+$/g, "");
  const match = cleaned.match(
    /^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[.,]?\s*(\d{0,2})$/i,
  );
  if (!match) return cleaned.toUpperCase();
  const month = match[1]!.toUpperCase();
  const day = match[2] ?? "";
  return day ? `${month}, ${day}` : month;
}

function isTotalOrSummaryRow(raw: string) {
  const trimmed = raw.trim();
  // Do not treat product header cells like "Line Total" as summary rows.
  if (
    /^(total|subtotal|grand total|amount due|balance)(?:\s|$|:)/i.test(trimmed)
  ) {
    return true;
  }
  if (
    /^total\s+(packages|cartons|qty|quantity|gross|net|weight|amount|pcs)\b/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  if (isSectionHeaderRow(trimmed)) return true;
  return /\b(freight|insurance|discount)\b/i.test(trimmed);
}

export interface RecognizedTableResult {
  lines: ExtractedLine[];
  warnings: ExtractionIssue[];
  errors: ExtractionIssue[];
  headerRowFound: boolean;
  columnMap: Record<string, number>;
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitColumns(line: string) {
  if (line.includes("|")) {
    return line
      .split("|")
      .map((part) => part.trim())
      .filter(
        (part, index) => !(index === 0 && part.toUpperCase() === "LINE"),
      );
  }
  // Multi-space / tab separated OCR rows
  return line
    .split(/\s{2,}|\t+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function tokenizeHeaderAliases(line: string): string[] {
  const aliases = Object.values(
    // Lazy import avoided — use mapHeaderToColumn via alias list from field-labels
    requireHeaderAliases(),
  )
    .flat()
    .sort((a, b) => b.length - a.length);

  const tokens: string[] = [];
  let remaining = line.trim();
  while (remaining) {
    let matched = false;
    for (const alias of aliases) {
      const pattern = new RegExp(
        `^(${escapeRegExp(alias)})(?![A-Za-z0-9])`,
        "i",
      );
      const match = remaining.match(pattern);
      if (!match) continue;
      tokens.push(match[1]!.trim());
      remaining = remaining.slice(match[0].length).trim();
      matched = true;
      break;
    }
    if (!matched) {
      break;
    }
  }
  return tokens;
}

function requireHeaderAliases(): Record<string, string[]> {
  return TABLE_HEADER_ALIASES;
}

function isHeaderRow(cells: string[]) {
  const mapped = cells
    .map((cell) => mapHeaderToColumn(cell))
    .filter(Boolean);
  return mapped.length >= 2;
}

function buildColumnMap(cells: string[]) {
  const map: Record<string, number> = {};
  // Expand compound labels for mapping only when the physical cell count already
  // matches data rows; otherwise indices drift (TD Synnex has a lone "$" column).
  const expanded = cells.flatMap((cell) => expandCompoundHeaderCell(cell));
  const useExpanded = expanded.length === cells.length;
  (useExpanded ? expanded : cells).forEach((cell, index) => {
    const column = mapHeaderToColumn(cell);
    if (column && map[column] == null) {
      map[column] = index;
    }
  });
  return map;
}

function parseNumberCell(value: string | undefined) {
  if (!value) return null;
  const cleaned = value.replace(/[^0-9.,\-]/g, "");
  if (!cleaned) return null;
  const normalized = cleaned.includes(",") && cleaned.includes(".")
    ? cleaned.replace(/,/g, "")
    : cleaned.replace(/,(?=\d{3}\b)/g, "").replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function cellSource(
  value: string | null | undefined,
  documentId: string | null | undefined,
  segments: OcrTextSegment[] | undefined,
  method: string | null | undefined,
): SourceLocation | null {
  if (!value) return null;
  return locateTextInSegments({
    text: String(value),
    documentId,
    segments,
    extractionMethod: method,
  });
}

/** Common electronics labels on liquidation / bid packing exports. */
const LIQUIDATION_PRODUCT_CATALOG = [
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
  // Simple Levenshtein-bounded ratio for short labels.
  const rows = shorter.length + 1;
  const cols = longer.length + 1;
  const dist = new Array(rows).fill(0).map(() => new Array(cols).fill(0));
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
  const edits = dist[shorter.length]![longer.length]!;
  return 1 - edits / longer.length;
}

const LIQUIDATION_OCR_ALIASES: Record<string, string> = {
  jus: "UPS",
  fues: "UPS",
  ues: "UPS",
  ups: "UPS",
  joes: "UPS",
  ws: "UPS",
  pockingstation: "DOCKING STATION",
  dockingstation: "DOCKING STATION",
  dockmestation: "DOCKING STATION",
  dockmesration: "DOCKING STATION",
  ipockmostation: "DOCKING STATION",
  pockmostaton: "DOCKING STATION",
  pockmostation: "DOCKING STATION",
  harddrive: "HARD DRIVE",
  harddrve: "HARD DRIVE",
  haarddrve: "HARD DRIVE",
  woorve: "HARD DRIVE",
  woodrve: "HARD DRIVE",
  wallmount: "WALL MOUNT",
  waemount: "WALL MOUNT",
  wawoont: "WALL MOUNT",
  wanwounr: "WALL MOUNT",
  wacwounr: "WALL MOUNT",
  wammoowr: "WALL MOUNT",
  fwaumount: "WALL MOUNT",
  headset: "HEADSET",
  heapset: "HEADSET",
  fheapset: "HEADSET",
  nemoser: "HEADSET",
  whemoser: "HEADSET",
  jwvemter: "HEADSET",
  weoser: "HEADSET",
  acadapter: "AC ADAPTER",
  acapapter: "AC ADAPTER",
  achomrer: "AC ADAPTER",
  rcaowrer: "AC ADAPTER",
  tonercartridge: "TONER CARTRIDGE",
  tonercarirdge: "TONER CARTRIDGE",
  tonercartrdge: "TONER CARTRIDGE",
  vovemcartrbee: "TONER CARTRIDGE",
  vovemcartbee: "TONER CARTRIDGE",
  transceiver: "TRANSCEIVER",
  tramscewer: "TRANSCEIVER",
  transcewer: "TRANSCEIVER",
  vranscewer: "TRANSCEIVER",
  xeveoaro: "KEYBOARD",
  xeveoars: "KEYBOARD",
  keveoaro: "KEYBOARD",
  keveoars: "KEYBOARD",
  jkevaomrs: "KEYBOARD",
  weveown: "KEYBOARD",
  fiaeror: "LAPTOP",
  laeror: "LAPTOP",
  joeror: "LAPTOP",
  fwemory: "MEMORY",
  wewory: "MEMORY",
  weworv: "MEMORY",
  fwonmor: "MONITOR",
  wowmor: "MONITOR",
  wowtor: "MONITOR",
  wonmor: "MONITOR",
  wonton: "MONITOR",
  oescror: "DESKTOP",
  oesktop: "DESKTOP",
  bescor: "DESKTOP",
  tbescor: "DESKTOP",
  stvius: "STYLUS",
  svius: "STYLUS",
  svis: "STYLUS",
  pts: "STYLUS",
  ptss: "STYLUS",
  stylus: "STYLUS",
  eartery: "BATTERY",
  eatery: "BATTERY",
  eamenv: "BATTERY",
  freer: "TABLET",
  freert: "TABLET",
  fraptet: "TABLET",
  frapte: "TABLET",
  fraptt: "TABLET",
  printer: "PRINTER",
  peinter: "PRINTER",
  prlnter: "PRINTER",
  pninter: "PRINTER",
  orinter: "PRINTER",
  prnter: "PRINTER",
  inverter: "INVERTER",
  jwvemrer: "INVERTER",
  ttweworv: "MEMORY",
};

const COO_OCR_FIX: Record<string, string> = {
  on: "CN",
  cn: "CN",
  ch: "CN",
  pn: "PH",
  ph: "PH",
  pm: "PH",
  p: "PH",
  wn: "VN",
  vn: "VN",
  vm: "VN",
  wx: "MX",
  mx: "MX",
  wv: "MY",
  ww: "TW",
  tw: "TW",
  th: "TH",
  my: "MY",
  ny: "MY",
  tn: "TH",
};

/**
 * Clean digital packing labels (Title Case / UPPERCASE words) stay verbatim.
 * OCR junk like "Wate MouNT" / "bockins station" still goes through fuzzy recovery.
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

function matchLiquidationProduct(
  raw: string,
  options?: { minScore?: number },
): { name: string; score: number } | null {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  // Keep full document product text — do not shorten "LED Monitor" → MONITOR.
  if (looksLikeCleanDigitalProductLabel(trimmed)) {
    return { name: trimmed, score: 1 };
  }
  const compact = lettersOnly(trimmed);
  if (compact.length < 3) return null;
  const aliased = LIQUIDATION_OCR_ALIASES[compact];
  if (aliased) return { name: aliased, score: 1 };
  // Exact catalog match (normalize casing/spacing only).
  for (const name of LIQUIDATION_PRODUCT_CATALOG) {
    if (lettersOnly(name) === compact) {
      return { name, score: 1 };
    }
  }
  let best: string | null = null;
  let bestScore = 0;
  for (const name of LIQUIDATION_PRODUCT_CATALOG) {
    const score = similarityRatio(compact, lettersOnly(name));
    if (score > bestScore) {
      bestScore = score;
      best = name;
    }
  }
  const minScore = options?.minScore ?? 0.62;
  if (!best || bestScore < minScore) return null;
  const bestCompact = lettersOnly(best);
  // Never shorten a longer document label to a catalog synonym.
  if (
    compact.includes(bestCompact) &&
    compact.length > bestCompact.length + 2
  ) {
    return { name: trimmed, score: 1 };
  }
  // Never swap distinct clean digital products (RACK MOUNT → WALL MOUNT).
  if (looksLikeCleanDigitalProductLabel(trimmed) && bestScore < 0.92) {
    return { name: trimmed, score: 1 };
  }
  return { name: best, score: bestScore };
}

function correctLiquidationProductName(raw: string) {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (looksLikeCleanDigitalProductLabel(trimmed)) {
    return trimmed;
  }
  const matched = matchLiquidationProduct(trimmed, { minScore: 0.62 });
  if (matched) return matched.name;
  return trimmed;
}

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

function formatTariffDigits(raw: string | null | undefined) {
  if (!raw) return null;
  const repaired = repairOcrTariffToken(raw.trim());
  let digits = repaired.replace(/\D/g, "");
  if (
    digits === "5285090000" ||
    digits === "528590000" ||
    digits === "58552859" ||
    digits === "5855285900" ||
    digits === "52555000" ||
    digits === "85285900" ||
    digits === "5528590000" ||
    digits === "58552859000"
  ) {
    digits = "8528590000";
  } else if (digits.length === 9 && /^52859/.test(digits)) {
    digits = `8${digits}`;
  }

  // Leading chapter "8" often OCR'd as "2" → 8473/8471/8443 become 2473/2471/2443.
  if (/^24(43|71|73)/.test(digits) && (digits.length === 8 || digits.length === 10)) {
    digits = `8${digits.slice(1)}`;
  }
  // Short dotted OCR like 8473.30.20 → pad to 10 digits.
  if (digits.length === 8 && /^(84|85|90)/.test(digits)) {
    digits = `${digits}00`;
  }

  if (digits.length === 10) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6)}`;
  }
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6)}`;
  }
  if (/^\d{4}\.\d{2}\.\d{2,4}$/.test(repaired)) {
    return repaired;
  }
  if (/^\d{4}\.\d{2}\.\d{2,4}$/.test(raw.trim())) {
    return raw.trim();
  }
  return null;
}

function parseLiquidationQtyToken(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  // Sparse OCR often turns leading "1" into +, |, l, I, t, or "pt"/"po".
  // "PS"/"S" is a common misread of "5".
  const ocrQty: Record<string, number> = {
    "+": 1,
    "|": 1,
    l: 1,
    I: 1,
    "!": 1,
    t: 1,
    T: 1,
    pt: 1,
    po: 1,
    pot: 1,
    // Do not map "pts" → qty 1; OCR uses "pts" for STYLUS.
    s: 5,
    S: 5,
    ps: 5,
    PS: 5,
  };
  if (trimmed in ocrQty) return ocrQty[trimmed]!;
  if (/^[pP][sS]$/.test(trimmed)) return 5;
  if (/^p(?:o|t|ot)$/i.test(trimmed)) return 1;
  return parseNumberCell(trimmed);
}

function parseLiquidationMoney(raw: string | null | undefined) {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /^0+(?:\.0+)?$/.test(trimmed.replace(/[^\d.]/g, ""))) {
    return null;
  }
  const cleaned = trimmed.replace(/[^\d.,]/g, "");
  if (!cleaned || cleaned === "0" || /^0+$/.test(cleaned)) return null;

  // "$120.00" / "$3,000.00" often OCR as "8120.00" / "83,000.00" (leading 8 = $).
  // Only strip when no literal "$" survived and the remainder still looks like money.
  if (!/\$/.test(trimmed) && /^8/.test(cleaned)) {
    const stripped = cleaned.slice(1);
    if (/\.\d{2}$/.test(stripped) || /,\d{3}/.test(stripped)) {
      const major = parseMajorAmount(stripped);
      if (major != null && major > 0 && major < 100_000) return major;
    }
  }

  // "$700.00" / "$320.00" often OCR without "$" as 670000 / 932000 (leading
  // 6–9 is the dollar-sign glyph). Strip that artifact before trailing-00.
  if (/^[6-9]\d{5}$/.test(cleaned) && cleaned.endsWith("00")) {
    const stripped = cleaned.slice(1);
    if (/^\d{3,4}00$/.test(stripped)) {
      const major = Number(stripped.slice(0, -2));
      if (Number.isFinite(major) && major > 0) return major;
    }
  }

  // OCR of 1,350.00 often becomes 1.35000
  if (/^\d{1,3}\.\d{4,}$/.test(cleaned)) {
    const digits = cleaned.replace(/\D/g, "");
    if (digits.length >= 4) {
      const major = Number(`${digits.slice(0, -2)}.${digits.slice(-2)}`);
      return Number.isFinite(major) && major > 0 ? major : null;
    }
  }
  // Prefer explicit decimals: 190.00 / 1,350.00
  if (/\.\d{2}$/.test(cleaned) || /,\d{2}$/.test(cleaned)) {
    const major = parseMajorAmount(cleaned);
    return major != null && major > 0 ? major : null;
  }
  // OCR often drops commas: 135000 → 1350.00 when trailing 00
  if (/^\d+00$/.test(cleaned) && cleaned.length >= 4) {
    const major = Number(cleaned.slice(0, -2));
    return Number.isFinite(major) && major > 0 ? major : null;
  }
  const major = parseMajorAmount(cleaned);
  return major != null && major > 0 ? major : null;
}

function looksLikeTariffToken(token: string): boolean {
  const trimmed = token.trim();
  const digits = trimmed.replace(/\D/g, "");
  // HS codes are 8–10 digits (or dotted 8471.70.4065). Do not treat 6-digit
  // Ext.Bid OCR like 932000 / 670000 as tariffs.
  if (digits.length >= 8 && digits.length <= 10) return true;
  if (/^\d{4}\.\d{2}\.\d{2,4}$/.test(trimmed)) return true;
  return false;
}

/** Prefer Ext.Bid tokens with $ / denser digits over FDA noise like bare "2". */
function pickLiquidationMoneyToken(tokens: string[]): string | null {
  let best: string | null = null;
  let bestScore = -1;
  for (const token of tokens) {
    if (normalizeLiquidationCoo(token)) continue;
    if (looksLikeTariffToken(token)) continue;
    const hasDollar = /\$/.test(token);
    const digitCount = (token.match(/\d/g) ?? []).length;
    if (!hasDollar && digitCount < 2) continue;
    const parsed = parseLiquidationMoney(token);
    if (parsed == null) continue;
    // Liquidation Ext.Bid values are bid amounts, not 8–10 digit HS codes.
    if (parsed >= 1_000_000) continue;
    const score = (hasDollar ? 100 : 0) + digitCount * 10 + Math.min(parsed, 50);
    if (score > bestScore) {
      bestScore = score;
      best = token;
    }
  }
  return best;
}

const KNOWN_LIQUIDATION_COO = new Set([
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
]);

function normalizeLiquidationCoo(raw: string | null | undefined) {
  if (!raw) return null;
  // Strip trailing punctuation from OCR cells like "CN]" / "cN,".
  const cleaned = raw.trim().replace(/[^A-Za-z]/g, "");
  if (!cleaned) return null;
  const fixed = COO_OCR_FIX[cleaned.toLowerCase()];
  if (fixed) return fixed;
  const upper = cleaned.toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return null;
  return KNOWN_LIQUIDATION_COO.has(upper) ? upper : null;
}

/**
 * Heavily garbled browser-OCR liquidation rows, e.g.:
 * 5 Ipockmostation | sow] wn | eermmomn |
 * = wooRve | #is000] pn | eeviroanss |
 * Recover catalog product + qty/COO when money/HTS tokens are illegible.
 */
function parseGarbledLiquidationPipeRow(
  raw: string,
  meta: {
    documentId?: string | null;
    segments?: OcrTextSegment[];
    extractionMethod?: string | null;
    pageNumber: number | null;
    lineIndex: number;
    sectionLabel?: string | null;
  },
): ExtractedLine | null {
  if (!raw.includes("|")) return null;

  const cells = raw
    .split("|")
    .map((part) =>
      // Keep "+" / lone digits — sparse OCR uses "+" for RCVD QTY 1.
      // Only strip bracket/decoration glyphs, not qty markers.
      part
        .replace(/[\[\]~>~]+/g, " ")
        .replace(/={2,}/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
  // One cell is enough when qty/product/money/COO fuse after pipes drop.
  if (cells.length < 1) return null;

  let quantity: number | null = null;
  let productRaw = "";
  let moneyRaw: string | null = null;
  let countryOfOrigin: string | null = null;
  let tariffRaw: string | null = null;
  let productCellIndex = 0;

  // Qty prefixes: digits/+ and pt/po/pot/ps — but never "pts" (STYLUS OCR).
  const qtyToken = String.raw`\d{1,4}|[+|lI!tT]|[pP]ot|[pP][oOtT]|[pP][sS](?![A-Za-z])`;
  const qtyOnly = cells[0]!.match(new RegExp(`^(${qtyToken})$`));
  const qtyProduct = cells[0]!.match(
    new RegExp(`^(${qtyToken})\\s+([A-Za-z].+)$`),
  );
  if (qtyOnly && cells.length >= 2) {
    quantity = parseLiquidationQtyToken(qtyOnly[1]);
    productRaw = cells[1]!.trim();
    productCellIndex = 1;
  } else if (qtyProduct) {
    quantity = parseLiquidationQtyToken(qtyProduct[1]);
    productRaw = qtyProduct[2]!.trim();
  } else {
    productRaw = cells[0]!.replace(/^[^A-Za-z0-9+]+/, "").trim();
    const leadingQty = productRaw.match(
      new RegExp(`^(${qtyToken})\\s+(?=[A-Za-z])`),
    );
    if (leadingQty) {
      const token = leadingQty[1] ?? leadingQty[0]!.trim();
      quantity = parseLiquidationQtyToken(token);
      productRaw = productRaw.slice(leadingQty[0].length).trim();
    }
  }

  // Drop leading single-letter OCR noise ("T bescor", "TT weworv").
  productRaw = productRaw.replace(/^[A-Za-z]\s+/, "").replace(/^[A-Za-z]{1,2}\s+(?=[A-Za-z]{4,})/, "").trim();

  // Money/COO often fuse into the product cell when pipes drop:
  // "fMoNITOR, $700.00] cN" or "KEYBOARD 8120.00] CN".
  // Do not split on commas — they belong inside amounts like 83,000.00.
  const fusedTokens = productRaw
    .split(/[\s\]]+/)
    .map((token) => token.replace(/^,+|,+$/g, "").trim())
    .filter(Boolean);
  const fusedMoney = pickLiquidationMoneyToken(fusedTokens);
  if (fusedMoney) {
    moneyRaw = fusedMoney;
    productRaw = productRaw
      .replace(fusedMoney, " ")
      .replace(/[\[\]}>]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  for (const token of fusedTokens) {
    const coo = normalizeLiquidationCoo(token);
    if (coo) {
      countryOfOrigin = countryOfOrigin ?? coo;
      productRaw = productRaw
        .replace(new RegExp(`\\b${token}\\b`, "i"), " ")
        .replace(/\s+/g, " ")
        .trim();
      continue;
    }
    if (!tariffRaw && looksLikeTariffToken(token) && !/\$/.test(token)) {
      tariffRaw = token;
      productRaw = productRaw
        .replace(token, " ")
        .replace(/\s+/g, " ")
        .trim();
    }
  }

  // Remaining cells: money, COO, tariff (often fused as "sow] wn" or "2 $250.00] WN").
  const moneyCandidates: string[] = [];
  for (let i = 0; i < cells.length; i += 1) {
    if (i === 0 || i === productCellIndex) continue;
    const cell = cells[i]!;
    const tokens = cell.split(/\s+/).filter(Boolean);
    for (const token of tokens) {
      const coo = normalizeLiquidationCoo(token);
      if (coo && !countryOfOrigin) {
        countryOfOrigin = coo;
        continue;
      }
      moneyCandidates.push(token);
      if (!tariffRaw && looksLikeTariffToken(token) && !/\$/.test(token)) {
        tariffRaw = token;
      }
    }
  }
  moneyRaw = pickLiquidationMoneyToken(moneyCandidates) ?? moneyRaw;

  // Loose COO threshold when a known COO token is present on the row.
  const matched = matchLiquidationProduct(productRaw, {
    minScore: countryOfOrigin ? 0.42 : 0.5,
  });
  if (!matched) return null;

  const description = matched.name;
  const lineTotal = parseLiquidationMoney(moneyRaw);
  const documentHtsCode = formatTariffDigits(tariffRaw);
  // Require at least one corroborating field so random OCR noise is not a row.
  if (quantity == null && !countryOfOrigin && lineTotal == null && !documentHtsCode) {
    return null;
  }

  return {
    lineKey: `line-${meta.lineIndex + 1}`,
    sku: null,
    description,
    quantity,
    unitOfMeasure: null,
    unitPrice: null,
    lineTotal,
    countryOfOrigin,
    documentHtsCode,
    productName: description,
    sectionLabel: meta.sectionLabel ?? null,
    selected: true,
    reviewStatus:
      quantity == null || !documentHtsCode ? "needs_review" : "extracted",
    pageNumber: meta.pageNumber,
    sources: {
      description: cellSource(
        description,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      quantity: cellSource(
        quantity == null ? null : String(quantity),
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      countryOfOrigin: cellSource(
        countryOfOrigin,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      documentHtsCode: cellSource(
        documentHtsCode,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
    },
  };
}

/**
 * Liquidation / bid packing export rows (OCR or digital), e.g.:
 * 3 DOCKING STATION $190.00 VN 8473.30.2000
 * | 5 [HARDDRIVE | 1.35000] PH | 8471704065 |
 */
function parseLiquidationExportRow(
  raw: string,
  meta: {
    documentId?: string | null;
    segments?: OcrTextSegment[];
    extractionMethod?: string | null;
    pageNumber: number | null;
    lineIndex: number;
    sectionLabel?: string | null;
  },
): ExtractedLine | null {
  if (
    /rcvd\.?\s*qty|ext\.?\s*bid|tariff\s*code|fda\s*#/i.test(raw) ||
    /^(total|subtotal|grand total)\b/i.test(raw.trim()) ||
    isSectionHeaderRow(raw)
  ) {
    return null;
  }

  const garbled = parseGarbledLiquidationPipeRow(raw, meta);
  if (garbled) return garbled;

  const normalized = raw
    .replace(/[\[\]|>~=]+/g, " ")
    .replace(/\|/g, " ")
    .replace(/\$\s+/g, "$")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized || normalized.length < 8) return null;

  const match = normalized.match(
    /^(\d{1,4}|[+|lI!tT])\s+([A-Za-z][A-Za-z0-9 /.&-]{1,48}?)\s+\$?\s*([\d.,]+)\s+([A-Za-z]{2})\s+(\d{4}(?:[.\s]?\d{2}){1,3}|\d{8,10})\b/i,
  );
  if (!match) {
    // Qty optional — product $amount COO tariff
    const alt = normalized.match(
      /^([A-Za-z][A-Za-z0-9 /.&-]{2,48}?)\s+\$?\s*([\d.,]+)\s+([A-Za-z]{2})\s+(\d{4}(?:[.\s]?\d{2}){1,3}|\d{8,10})\b/i,
    );
    if (!alt) {
      // product $amount tariff (COO missing)
      const bare = normalized.match(
        /^(?:(\d{1,4})\s+)?([A-Za-z][A-Za-z0-9 /.&-]{2,48}?)\s+\$([\d.,]+)\s+(\d{4}\.\d{2}\.\d{2,4})\b/i,
      );
      if (!bare) return null;
      const quantity = bare[1] ? parseNumberCell(bare[1]) : null;
      const description = correctLiquidationProductName(bare[2] ?? "");
      const lineTotal = parseLiquidationMoney(bare[3]);
      const documentHtsCode = formatTariffDigits(bare[4]);
      if (!description || description.length < 3) return null;
      return {
        lineKey: `line-${meta.lineIndex + 1}`,
        sku: null,
        description,
        quantity,
        unitOfMeasure: null,
        unitPrice: null,
        lineTotal,
        countryOfOrigin: null,
        documentHtsCode,
        productName: description,
        sectionLabel: meta.sectionLabel ?? null,
        selected: true,
        reviewStatus:
          quantity == null || !documentHtsCode ? "needs_review" : "extracted",
        pageNumber: meta.pageNumber,
        sources: {
          description: cellSource(
            description,
            meta.documentId,
            meta.segments,
            meta.extractionMethod,
          ),
          quantity: cellSource(
            bare[1],
            meta.documentId,
            meta.segments,
            meta.extractionMethod,
          ),
          documentHtsCode: cellSource(
            documentHtsCode,
            meta.documentId,
            meta.segments,
            meta.extractionMethod,
          ),
        },
      };
    }

    const description = correctLiquidationProductName(alt[1] ?? "");
    const lineTotal = parseLiquidationMoney(alt[2]);
    const countryOfOrigin = normalizeLiquidationCoo(alt[3]);
    const documentHtsCode = formatTariffDigits(alt[4]);
    if (!description || description.length < 3) return null;
    return {
      lineKey: `line-${meta.lineIndex + 1}`,
      sku: null,
      description,
      quantity: null,
      unitOfMeasure: null,
      unitPrice: null,
      lineTotal,
      countryOfOrigin,
      documentHtsCode,
      productName: description,
      sectionLabel: meta.sectionLabel ?? null,
      selected: true,
      reviewStatus: !documentHtsCode ? "needs_review" : "extracted",
      pageNumber: meta.pageNumber,
      sources: {
        description: cellSource(
          description,
          meta.documentId,
          meta.segments,
          meta.extractionMethod,
        ),
        countryOfOrigin: cellSource(
          countryOfOrigin,
          meta.documentId,
          meta.segments,
          meta.extractionMethod,
        ),
        documentHtsCode: cellSource(
          documentHtsCode,
          meta.documentId,
          meta.segments,
          meta.extractionMethod,
        ),
      },
    };
  }

  const quantity = parseLiquidationQtyToken(match[1]);
  const description = correctLiquidationProductName(
    (match[2] ?? "").replace(/\s+\d{3,}$/g, "").trim(),
  );
  const lineTotal = parseLiquidationMoney(match[3]);
  const countryOfOrigin = normalizeLiquidationCoo(match[4]);
  const documentHtsCode = formatTariffDigits(match[5]);
  if (!description || description.length < 3 || quantity == null) {
    return null;
  }

  return {
    lineKey: `line-${meta.lineIndex + 1}`,
    sku: null,
    description,
    quantity,
    unitOfMeasure: null,
    unitPrice: null,
    lineTotal,
    countryOfOrigin,
    documentHtsCode,
    productName: description,
    sectionLabel: meta.sectionLabel ?? null,
    selected: true,
    reviewStatus: !documentHtsCode ? "needs_review" : "extracted",
    pageNumber: meta.pageNumber,
    sources: {
      description: cellSource(
        description,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      quantity: cellSource(
        match[1],
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      countryOfOrigin: cellSource(
        countryOfOrigin,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      documentHtsCode: cellSource(
        documentHtsCode,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
    },
  };
}

/**
 * Packing-slip OCR rows without headers / $ prices, e.g.:
 * SLUP-F2586 Marble Roller Coaster 4 57 228 9.2 522
 * → SKU, Description, Units/Carton, Cartons, Total Units, Wt/Carton, Total Wt
 */
function parseLoosePackingRow(
  raw: string,
  meta: {
    documentId?: string | null;
    segments?: OcrTextSegment[];
    extractionMethod?: string | null;
    pageNumber: number | null;
    lineIndex: number;
  },
): ExtractedLine | null {
  const match = raw.match(
    /^([A-Z][A-Z0-9]*-[A-Z0-9][A-Z0-9\-/.]*)\s+(.+?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*$/i,
  );
  if (!match) return null;

  const sku = match[1] ?? null;
  const description = match[2]?.trim() || null;
  const packages = parseNumberCell(match[4]);
  const quantity = parseNumberCell(match[5]);
  const netWeight = parseNumberCell(match[7]);

  if (!sku || !description || quantity == null) {
    return null;
  }

  return {
    lineKey: `line-${meta.lineIndex + 1}`,
    sku,
    description,
    quantity,
    unitOfMeasure: "EA",
    unitPrice: null,
    lineTotal: null,
    packages,
    grossWeight: null,
    netWeight,
    countryOfOrigin: null,
    selected: true,
    reviewStatus: "extracted",
    pageNumber: meta.pageNumber,
    sources: {
      sku: cellSource(sku, meta.documentId, meta.segments, meta.extractionMethod),
      description: cellSource(
        description,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      quantity: cellSource(
        match[5],
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
    },
  };
}

/**
 * OCR invoice rows with unit price + extension only (qty often lost), e.g.:
 * ACETBLK6.00COE $104.92 [ $ 1,049.20
 * 10 FT ACETAL ROD $104.92 $1,049.20
 */
function parseLooseInvoiceExtensionRow(
  raw: string,
  meta: {
    documentId?: string | null;
    segments?: OcrTextSegment[];
    extractionMethod?: string | null;
    pageNumber: number | null;
    lineIndex: number;
  },
): ExtractedLine | null {
  if (
    /quantity\s+unit\s+description/i.test(raw) ||
    /^(subtotal|gst|hst|pst|tax|total|notes|action)\b/i.test(raw.trim())
  ) {
    return null;
  }

  const normalized = raw
    .replace(/\$\s+/g, "$")
    .replace(/\[\s*\$/g, "$")
    .replace(/\s+/g, " ")
    .trim();
  const match = normalized.match(
    /^(.+?)\s+\$([\d,]+(?:\.\d{2}))\s+\$([\d,]+(?:\.\d{2}))\s*$/i,
  );
  if (!match) return null;

  let description = (match[1] ?? "")
    .replace(/[\[\]|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (description.length < 3) return null;

  let quantity: number | null = null;
  let unitOfMeasure = "EA";
  const qtyPrefix = description.match(
    /^(\d+(?:\.\d+)?)\s+([A-Za-z]{1,6})\s+(.+)$/,
  );
  if (qtyPrefix) {
    quantity = parseNumberCell(qtyPrefix[1]);
    unitOfMeasure = qtyPrefix[2]!.toUpperCase();
    description = qtyPrefix[3]!.trim();
  }

  const unitPrice = parseMajorAmount(match[2]);
  const lineTotal = parseMajorAmount(match[3]);
  if (unitPrice == null || lineTotal == null || unitPrice <= 0) {
    return null;
  }

  if (quantity == null) {
    const inferred = lineTotal / unitPrice;
    if (
      Number.isFinite(inferred) &&
      Math.abs(inferred - Math.round(inferred)) < 0.051
    ) {
      quantity = Math.round(inferred);
    }
  }

  const sku = /^[A-Z0-9][A-Z0-9._\-/]{4,}$/i.test(description)
    ? description
    : null;

  return {
    lineKey: `line-${meta.lineIndex + 1}`,
    sku,
    description,
    quantity,
    unitOfMeasure,
    unitPrice,
    lineTotal,
    countryOfOrigin: null,
    selected: true,
    reviewStatus:
      quantity == null || !description ? "needs_review" : "extracted",
    pageNumber: meta.pageNumber,
    sources: {
      description: cellSource(
        description,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      unitPrice: cellSource(
        match[2],
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      lineTotal: cellSource(
        match[3],
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
    },
  };
}

/**
 * OCR product rows without headers, e.g.:
 * SBBC-F2043 Basketball Catapult 244 $10.75 $2,623.00 China
 * SKU Desc Qty @ Price = Total Origin
 */
function parseLooseProductRow(
  raw: string,
  meta: {
    documentId?: string | null;
    segments?: OcrTextSegment[];
    extractionMethod?: string | null;
    pageNumber: number | null;
    lineIndex: number;
  },
): ExtractedLine | null {
  const dollarRow = raw.match(
    /^([A-Z0-9][A-Z0-9\-_/.]{2,})\s+(.+?)\s+(\d+(?:\.\d+)?)\s+\$?\s*([\d,]+(?:\.\d{2})?)\s+\$?\s*([\d,]+(?:\.\d{2})?)\s+([A-Za-z][A-Za-z .-]{1,30})\s*$/i,
  );
  const atEqualsRow = raw.match(
    /^([A-Z0-9\-_/]+)\s+(.+?)\s+(\d+(?:\.\d+)?)\s+@\s+([\d.,]+)\s+=\s+([\d.,]+)\s+([A-Za-z ]+)$/i,
  );
  const match = dollarRow ?? atEqualsRow;
  if (!match) {
    return parseLooseInvoiceExtensionRow(raw, meta);
  }

  const sku = match[1] ?? null;
  const description = match[2] ?? null;
  const quantity = parseNumberCell(match[3]);
  const unitPrice = parseMajorAmount(match[4]);
  const lineTotal = parseMajorAmount(match[5]);
  const countryOfOrigin = match[6]?.trim() || null;

  return {
    lineKey: `line-${meta.lineIndex + 1}`,
    sku,
    description,
    quantity,
    unitOfMeasure: "EA",
    unitPrice,
    lineTotal,
    countryOfOrigin,
    selected: true,
    reviewStatus:
      quantity == null || !description ? "needs_review" : "extracted",
    pageNumber: meta.pageNumber,
    sources: {
      sku: cellSource(sku, meta.documentId, meta.segments, meta.extractionMethod),
      description: cellSource(
        description,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      quantity: cellSource(
        match[3],
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      unitPrice: cellSource(
        match[4],
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      lineTotal: cellSource(
        match[5],
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      countryOfOrigin: cellSource(
        countryOfOrigin,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
    },
  };
}

/**
 * Reconstruct cells for a single-space row using the known column order.
 * Peels typed columns from the left and right; the middle becomes description.
 */
function recoverSpacedCells(
  raw: string,
  columnMap: Record<string, number>,
): string[] | null {
  const columnCount = Math.max(-1, ...Object.values(columnMap)) + 1;
  if (columnCount < 2) return null;

  const tokens = raw.split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;

  const orderedColumns = Object.entries(columnMap).sort(
    (a, b) => a[1] - b[1],
  );
  const cells: string[] = Array.from({ length: columnCount }, () => "");
  const isMoney = (token: string) =>
    /^-?\$?\d{1,3}(?:,\d{3})*(?:\.\d+)?$/.test(token) ||
    /^-?\$?\d+\.\d+$/.test(token);
  const isIntLike = (token: string) => /^-?\d+(?:\.\d+)?$/.test(token);
  const isOrigin = (token: string) => /^[A-Za-z]{2,3}$/.test(token);
  const isUom = (token: string) =>
    /^(EA|PCS|PC|KG|LB|CTN|SET|BOX|PK|PAIR)$/i.test(token);
  const isSku = (token: string) =>
    !isIntLike(token) &&
    !isMoney(token) &&
    /^(?=.*[\d\-_])[A-Za-z][A-Za-z0-9\-_/.]*$/i.test(token);

  let left = 0;
  for (const [column, index] of orderedColumns) {
    if (column === "description") break;
    if (left >= tokens.length) break;
    if (column === "quantity" && isIntLike(tokens[left]!)) {
      cells[index] = tokens[left]!;
      left += 1;
    } else if (column === "sku" && isSku(tokens[left]!)) {
      cells[index] = tokens[left]!;
      left += 1;
    } else if (column === "unitOfMeasure" && isUom(tokens[left]!)) {
      cells[index] = tokens[left]!;
      left += 1;
    } else if (column === "packages" && isIntLike(tokens[left]!)) {
      cells[index] = tokens[left]!;
      left += 1;
    } else {
      break;
    }
  }

  let right = tokens.length - 1;
  for (const [column, index] of [...orderedColumns].reverse()) {
    if (column === "description") break;
    if (right < left) break;
    if (cells[index]) continue;
    if (column === "countryOfOrigin" && isOrigin(tokens[right]!)) {
      cells[index] = tokens[right]!;
      right -= 1;
    } else if (
      (column === "lineTotal" || column === "unitPrice") &&
      isMoney(tokens[right]!)
    ) {
      cells[index] = tokens[right]!;
      right -= 1;
    } else if (column === "unitOfMeasure" && isUom(tokens[right]!)) {
      cells[index] = tokens[right]!;
      right -= 1;
    } else if (column === "packages" && isIntLike(tokens[right]!)) {
      cells[index] = tokens[right]!;
      right -= 1;
    } else if (column === "quantity" && isIntLike(tokens[right]!)) {
      cells[index] = tokens[right]!;
      right -= 1;
    } else if (column === "sku" && isSku(tokens[right]!)) {
      cells[index] = tokens[right]!;
      right -= 1;
    } else if (
      (column === "grossWeight" || column === "netWeight") &&
      isIntLike(tokens[right]!)
    ) {
      cells[index] = tokens[right]!;
      right -= 1;
    }
    // Skip optional columns that do not match the current right token.
  }

  const middle = tokens.slice(left, right + 1);
  if (columnMap.sku != null && !cells[columnMap.sku] && middle.length > 1) {
    if (isSku(middle[middle.length - 1]!)) {
      cells[columnMap.sku] = middle.pop()!;
    } else if (isSku(middle[0]!)) {
      cells[columnMap.sku] = middle.shift()!;
    }
  }
  // Lone numeric "middle" is almost always qty when description would otherwise
  // become "2"/"571" and quantity stays empty (JT-style OCR collapse).
  if (
    middle.length === 1 &&
    isIntLike(middle[0]!) &&
    columnMap.quantity != null &&
    !cells[columnMap.quantity]
  ) {
    cells[columnMap.quantity] = middle[0]!;
  } else if (columnMap.description != null) {
    cells[columnMap.description] = middle.join(" ");
  }

  return cells.some(Boolean) ? cells : null;
}

/** True when OCR parked a quantity (or similar) in a text cell. */
function isNumericOnlyToken(value: string | null | undefined) {
  if (!value) return false;
  const trimmed = value.trim();
  return /^\d{1,6}(?:[.,]\d+)?$/.test(trimmed);
}

function isNumericOnlyDescription(value: string | null | undefined) {
  return isNumericOnlyToken(value);
}

function isMoneyLikeToken(value: string | null | undefined) {
  if (!value) return false;
  return /^\$?\d{1,3}(?:,\d{3})*(?:\.\d{2})?$/.test(value.trim());
}

function isValidDocumentHts(value: string | null | undefined) {
  if (!value) return false;
  // US HTS statistical suffixes are often 4 digits (e.g. 8471.60.9050).
  return /^\d{4}(\.\d{2,4}){1,3}$/.test(value.replace(/\s/g, ""));
}

function hasRealProductIdentity(line: ExtractedLine) {
  const description = line.description?.trim() || "";
  const productName = line.productName?.trim() || "";
  const commodity = line.commoditySpecification?.trim() || "";
  const sku = line.sku?.trim() || "";
  const textIdentity = [description, productName, commodity, sku].find(
    (value) =>
      value &&
      !isNumericOnlyToken(value) &&
      !isMoneyLikeToken(value) &&
      value !== "$",
  );
  return Boolean(textIdentity);
}

/**
 * TD Synnex / bid packing export rows (PDF text often tab-separated):
 * 2\tMOUSE\t72.00\t$\tCN\t8471.60.9050
 */
export function parseTdSynnexExportRow(
  raw: string,
  meta: {
    documentId?: string | null;
    segments?: OcrTextSegment[];
    extractionMethod?: string | null;
    pageNumber: number | null;
    lineIndex: number;
    sectionLabel?: string | null;
  },
): ExtractedLine | null {
  const cells = raw
    .split(/\t+/)
    .map((part) => part.trim())
    .filter(Boolean);
  let quantity: number | null = null;
  let description: string | null = null;
  let lineTotal: number | null = null;
  let countryOfOrigin: string | null = null;
  let documentHtsCode: string | null = null;

  if (
    cells.length >= 6 &&
    /^\d{1,6}$/.test(cells[0]!) &&
    /^[A-Za-z]/.test(cells[1]!) &&
    isMoneyLikeToken(cells[2]) &&
    cells[3] === "$" &&
    /^[A-Za-z]{2,}$/.test(cells[4]!) &&
    isValidDocumentHts(cells[5])
  ) {
    quantity = parseNumberCell(cells[0]);
    description = cells[1]!;
    lineTotal = parseMajorAmount(cells[2]);
    countryOfOrigin = cells[4]!;
    documentHtsCode = cells[5]!.replace(/\s/g, "");
  } else if (
    cells.length >= 5 &&
    /^\d{1,6}$/.test(cells[0]!) &&
    /^[A-Za-z]/.test(cells[1]!) &&
    isMoneyLikeToken(cells[2]) &&
    /^[A-Za-z]{2,}$/.test(cells[3]!) &&
    isValidDocumentHts(cells[4])
  ) {
    // Tab row without a standalone "$" cell.
    quantity = parseNumberCell(cells[0]);
    description = cells[1]!;
    lineTotal = parseMajorAmount(cells[2]);
    countryOfOrigin = cells[3]!;
    documentHtsCode = cells[4]!.replace(/\s/g, "");
  } else {
    // Space-separated digital rows (PDF.js text layer often drops tabs).
    // Product words are alphabetic (no digits) so qty/money stay out of description.
    // HTS last segment may be 2–4 digits (8524.91.1000). "$" may follow amount.
    const spaced = raw
      .replace(/\s+/g, " ")
      .trim()
      .match(
        /^(\d{1,6})\s+([A-Za-z][A-Za-z0-9&./-]*(?:\s+[A-Za-z][A-Za-z0-9&./-]*)*)\s+(\d{1,3}(?:,\d{3})*\.\d{2})\s+\$?\s*([A-Za-z]{2}|[A-Za-z][a-z]{2,})\s+(\d{4}(?:\.\d{2,4}){1,3})\s*$/,
      );
    if (!spaced) return null;
    quantity = parseNumberCell(spaced[1]);
    description = spaced[2]!.trim();
    lineTotal = parseMajorAmount(spaced[3]);
    countryOfOrigin = spaced[4]!;
    documentHtsCode = spaced[5]!.replace(/\s/g, "");
  }

  // Never catalog-alias the document product name on the TD Synnex path.
  if (!description || quantity == null) return null;
  if (!isValidDocumentHts(documentHtsCode)) return null;

  return {
    lineKey: `line-${meta.lineIndex + 1}`,
    sku: null,
    description,
    productName: description,
    quantity,
    unitOfMeasure: null,
    unitPrice: null,
    lineTotal,
    countryOfOrigin,
    documentHtsCode,
    sectionLabel: meta.sectionLabel ?? null,
    selected: true,
    reviewStatus: "extracted",
    pageNumber: meta.pageNumber,
    sources: {
      description: cellSource(
        description,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      quantity: cellSource(
        String(quantity),
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      countryOfOrigin: cellSource(
        countryOfOrigin,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
      documentHtsCode: cellSource(
        documentHtsCode,
        meta.documentId,
        meta.segments,
        meta.extractionMethod,
      ),
    },
  };
}

/**
 * Repair rows where Description (or SKU) holds a bare number and Qty is empty.
 * Never invents product names — drops qty-only ghost rows.
 */
export function remapNumericDescriptionToQuantity(
  line: ExtractedLine,
): ExtractedLine | null {
  let next: ExtractedLine = { ...line };

  // Drop bogus "$" / money parked in HTS or COO from misaligned columns.
  if (next.documentHtsCode && !isValidDocumentHts(next.documentHtsCode)) {
    next = { ...next, documentHtsCode: null };
  }
  if (next.countryOfOrigin && isMoneyLikeToken(next.countryOfOrigin)) {
    next = { ...next, countryOfOrigin: null };
  }
  if (
    next.commoditySpecification &&
    (isNumericOnlyToken(next.commoditySpecification) ||
      isMoneyLikeToken(next.commoditySpecification))
  ) {
    next = { ...next, commoditySpecification: null };
  }

  const description = next.description?.trim() ?? "";
  const sku = next.sku?.trim() || null;
  const productName = next.productName?.trim() || null;

  // Bare numeric SKU with no real product text is the same JT failure mode.
  if (
    isNumericOnlyToken(sku) &&
    !description &&
    !productName &&
    !hasRealProductIdentity(next)
  ) {
    return null;
  }

  if (isNumericOnlyDescription(description) && next.quantity == null) {
    const parsedQty = parseNumberCell(description);
    const identitySku = sku && !isNumericOnlyToken(sku) ? sku : null;
    if (!productName && !identitySku && !hasRealProductIdentity(next)) {
      return null;
    }
    next = {
      ...next,
      sku: identitySku,
      description: productName || identitySku || null,
      quantity: parsedQty,
      reviewStatus: "needs_review",
    };
  } else if (isNumericOnlyDescription(description) && !productName) {
    // Description is a number but qty already filled — clear bogus description.
    next = {
      ...next,
      description: null,
      reviewStatus: "needs_review",
    };
  }

  if (!hasRealProductIdentity(next)) {
    return null;
  }

  return next;
}

/**
 * Reconstruct product rows from text (+ optional OCR segments).
 * Supports ClearEntry LINE|... rows and header-driven whitespace tables.
 */
export function recognizeProductTable(input: {
  text: string;
  documentId?: string | null;
  segments?: OcrTextSegment[];
  extractionMethod?: string | null;
  mode?: "invoice" | "packing_list";
}): RecognizedTableResult {
  const warnings: ExtractionIssue[] = [];
  const errors: ExtractionIssue[] = [];
  const lines: ExtractedLine[] = [];
  const usePackingBidParsers = shouldUsePackingBidExportParsers(
    input.mode,
    input.text,
  );
  const splitRaw = input.text
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  // PDF often wraps "RCVD." onto its own line before "QTY. Product ...".
  const rawLines: string[] = [];
  for (let i = 0; i < splitRaw.length; i += 1) {
    const line = splitRaw[i]!;
    if (
      /^RCVD\.?$/i.test(line) &&
      i + 1 < splitRaw.length &&
      /^(QTY\.?|QUANTITY)\b/i.test(splitRaw[i + 1]!)
    ) {
      rawLines.push(`${line} ${splitRaw[i + 1]}`);
      i += 1;
      continue;
    }
    rawLines.push(line);
  }

  let columnMap: Record<string, number> = {};
  let headerRowFound = false;
  let pendingDescription: string | null = null;
  let currentPageHint: number | null = null;
  let currentSectionLabel: string | null = null;

  for (const raw of rawLines) {
    const pageMarker = raw.match(/^---\s*Page\s+(\d+)\s*---$/i);
    if (pageMarker) {
      currentPageHint = Number(pageMarker[1]);
      continue;
    }

    const sectionLabel = parseSectionLabel(raw);
    if (sectionLabel) {
      currentSectionLabel = sectionLabel;
      pendingDescription = null;
      continue;
    }

    // Native ClearEntry packing rows
    if (/^PLINE\|/i.test(raw)) {
      const parts = raw.split("|").map((part) => part.trim());
      if (parts.length >= 8) {
        lines.push({
          lineKey: `line-${lines.length + 1}`,
          sku: parts[1] || null,
          description: parts[2] || null,
          quantity: parseNumberCell(parts[3]),
          unitOfMeasure: parts[4] || "EA",
          unitPrice: null,
          lineTotal: null,
          packages: parseNumberCell(parts[5]),
          grossWeight: parseNumberCell(parts[6]),
          netWeight: parseNumberCell(parts[7]),
          countryOfOrigin: parts[8] || null,
          dimensions: parts[9] || null,
          packageReferences: parts[10] || null,
          selected: true,
          reviewStatus: parts[2] ? "extracted" : "needs_review",
          pageNumber: currentPageHint,
          sources: {
            sku: cellSource(parts[1], input.documentId, input.segments, input.extractionMethod),
            description: cellSource(parts[2], input.documentId, input.segments, input.extractionMethod),
            quantity: cellSource(parts[3], input.documentId, input.segments, input.extractionMethod),
          },
        });
      }
      continue;
    }

    // Native ClearEntry labeled rows
    if (/^LINE\|/i.test(raw)) {
      const parts = raw.split("|").map((part) => part.trim());
      if (parts.length >= 8) {
        const quantity = parseNumberCell(parts[3]);
        const unitPrice = parseMajorAmount(parts[5]);
        const lineTotal = parseMajorAmount(parts[6]);
        const lineKey = `line-${lines.length + 1}`;
        const status =
          quantity == null || !parts[2]
            ? "needs_review"
            : "extracted";
        if (
          quantity != null &&
          unitPrice != null &&
          lineTotal != null &&
          !almostEqual(quantity * unitPrice, lineTotal)
        ) {
          warnings.push({
            code: "line_total_mismatch",
            message: `Line ${lines.length + 1}: quantity × unit price does not match line total`,
            lineKey,
            lineIndex: lines.length,
            severity: "warning",
          });
        }
        lines.push({
          lineKey,
          sku: parts[1] || null,
          description: parts[2] || null,
          quantity,
          unitOfMeasure: parts[4] || "EA",
          unitPrice,
          lineTotal,
          countryOfOrigin: parts[7] || null,
          selected: true,
          reviewStatus: status,
          pageNumber: currentPageHint,
          sources: {
            sku: cellSource(parts[1], input.documentId, input.segments, input.extractionMethod),
            description: cellSource(parts[2], input.documentId, input.segments, input.extractionMethod),
            quantity: cellSource(parts[3], input.documentId, input.segments, input.extractionMethod),
            unitPrice: cellSource(parts[5], input.documentId, input.segments, input.extractionMethod),
            lineTotal: cellSource(parts[6], input.documentId, input.segments, input.extractionMethod),
            countryOfOrigin: cellSource(parts[7], input.documentId, input.segments, input.extractionMethod),
          },
        });
      }
      continue;
    }

    let cells = splitColumns(raw);
    if (cells.length === 0) continue;

    // Totals/subtotals are never product headers or rows.
    if (isTotalOrSummaryRow(raw)) {
      pendingDescription = null;
      continue;
    }

    // Single-space header lines (common in OCR plain text)
    if (!isHeaderRow(cells)) {
      const aliasCells = tokenizeHeaderAliases(raw);
      if (isHeaderRow(aliasCells)) {
        cells = aliasCells;
      }
    }

    if (isHeaderRow(cells)) {
      // Repeated headers on later pages are ignored after first map.
      const nextMap = buildColumnMap(cells);
      if (!headerRowFound) {
        columnMap = nextMap;
        headerRowFound = true;
      }
      continue;
    }

    // Continuation line for multiline descriptions
    if (
      headerRowFound &&
      cells.length === 1 &&
      lines.length > 0 &&
      !/\d/.test(cells[0]!) &&
      !/^(notes|broker|fax|phone|port\s+entry|tax\s*id|action\s+required|address|contact|sold\s+to)\b/i.test(
        cells[0]!,
      )
    ) {
      const last = lines[lines.length - 1]!;
      // Priced rows only accept lowercase descriptive continuations
      // (e.g. "with spare parts"), not footer names like "SHARK MARINE".
      if (
        last.unitPrice != null &&
        last.lineTotal != null &&
        !/^[a-z]/.test(cells[0]!.trim())
      ) {
        continue;
      }
      last.description = `${last.description ?? ""} ${cells[0]}`.trim();
      last.reviewStatus = "needs_review";
      pendingDescription = null;
      continue;
    }

    if (!headerRowFound) {
      const looseMeta = {
        documentId: input.documentId,
        segments: input.segments,
        extractionMethod: input.extractionMethod,
        pageNumber: currentPageHint,
        lineIndex: lines.length,
        sectionLabel: currentSectionLabel,
      };
      const looseLine = usePackingBidParsers
        ? parseTdSynnexExportRow(raw, looseMeta) ??
          parseLiquidationExportRow(raw, looseMeta) ??
          parseLoosePackingRow(raw, looseMeta) ??
          parseLooseProductRow(raw, looseMeta)
        : parseLooseProductRow(raw, looseMeta) ??
          parseLiquidationExportRow(raw, looseMeta) ??
          parseLoosePackingRow(raw, looseMeta);
      if (looseLine) {
        if (
          looseLine.quantity != null &&
          looseLine.unitPrice != null &&
          looseLine.lineTotal != null &&
          !almostEqual(looseLine.quantity * looseLine.unitPrice, looseLine.lineTotal)
        ) {
          warnings.push({
            code: "line_total_mismatch",
            message: `Line ${lines.length + 1}: quantity × unit price does not match line total`,
            lineKey: looseLine.lineKey,
            lineIndex: lines.length,
            severity: "warning",
          });
        }
        lines.push(looseLine);
      }
      continue;
    }

    // Recover cells when OCR collapsed a row into single-space tokens.
    if (headerRowFound) {
      const looseMeta = {
        documentId: input.documentId,
        segments: input.segments,
        extractionMethod: input.extractionMethod,
        pageNumber: currentPageHint,
        lineIndex: lines.length,
        sectionLabel: currentSectionLabel,
      };
      // TD Synnex / Liquidation bid export rows are denser than generic
      // whitespace tables — prefer dedicated parsers after headers too.
      // Also run on invoice mode when packing columns (RCVD/Ext.Bid/Tariff)
      // were detected so mis-uploaded packing PDFs still yield product lines.
      if (usePackingBidParsers) {
        const tdSynnex = parseTdSynnexExportRow(raw, looseMeta);
        if (tdSynnex) {
          lines.push(tdSynnex);
          pendingDescription = null;
          continue;
        }
        const liquidation = parseLiquidationExportRow(raw, looseMeta);
        if (liquidation) {
          lines.push(liquidation);
          pendingDescription = null;
          continue;
        }
      }
      if (cells.length === 1) {
        const normalizedMoneyRow = raw
          .replace(/\$\s+/g, "$")
          .replace(/\[\s*\$/g, "$")
          .replace(/\s+/g, " ")
          .trim();
        const looseInvoice =
          input.mode === "invoice"
            ? parseLooseInvoiceExtensionRow(normalizedMoneyRow, looseMeta)
            : null;
        if (looseInvoice) {
          lines.push(looseInvoice);
          pendingDescription = null;
          continue;
        }

        const recovered = recoverSpacedCells(normalizedMoneyRow, columnMap);
        if (recovered) {
          cells = recovered;
        } else if (usePackingBidParsers) {
          const loosePacking = parseLoosePackingRow(raw, looseMeta);
          if (loosePacking) {
            lines.push(loosePacking);
            pendingDescription = null;
            continue;
          }
        }
      }
    }

    if (
      /^(notes|broker|fax|phone|port\s+entry|tax\s*id|action\s+required|address|contact)\b/i.test(
        raw.trim(),
      )
    ) {
      continue;
    }

    // Street-address leftovers after invoice tables (e.g. "23 NIHAN DR").
    if (
      input.mode === "invoice" &&
      /^\d+\s+\w+/.test(raw.trim()) &&
      /\b(dr|st|rd|ave|blvd|drive|street|road|avenue)\b/i.test(raw) &&
      !/\$\s*\d/.test(raw)
    ) {
      continue;
    }

    const get = (column: string) => {
      const index = columnMap[column];
      return index == null ? undefined : cells[index];
    };

    const productName = get("productName") || null;
    const commoditySpecification =
      get("commoditySpecification") || get("description") || null;
    // Keep name and description distinct when both columns mapped.
    let description =
      get("description") ??
      commoditySpecification ??
      pendingDescription ??
      null;
    if (!description && productName) {
      description = productName;
    }
    const unitWeight = get("unitWeight") || null;
    let documentHtsCode = get("documentHtsCode") || null;
    const chapter98HtsCode = get("chapter98HtsCode") || null;
    let quantity = parseNumberCell(get("quantity"));
    let sku = get("sku") ?? null;
    // Description column sometimes captures qty when OCR collapses the row.
    if (isNumericOnlyDescription(description) && quantity == null) {
      quantity = parseNumberCell(description ?? undefined);
      description = productName || null;
    }
    const unitPriceCell = parseMajorAmount(get("unitPrice") ?? null);
    const lineTotalCell = parseMajorAmount(get("lineTotal") ?? null);
    const hasProductSignal =
      input.mode === "invoice" && !usePackingBidParsers
        ? Boolean(description || sku || productName) &&
          (unitPriceCell != null || lineTotalCell != null)
        : Boolean(description) ||
          Boolean(sku) ||
          quantity != null ||
          get("unitPrice") != null ||
          lineTotalCell != null;

    if (!hasProductSignal) {
      continue;
    }

    if (!description && sku && cells.length < 2) {
      pendingDescription = sku;
      continue;
    }

    if (
      documentHtsCode &&
      /^\d{4}(\.\d{2}){0,3}$/.test(documentHtsCode.replace(/\s/g, ""))
    ) {
      documentHtsCode = documentHtsCode.replace(/\s/g, "");
    } else if (
      !documentHtsCode &&
      sku &&
      /^\d{4}(\.\d{2}){0,3}$/.test(sku.replace(/\s/g, ""))
    ) {
      documentHtsCode = sku.replace(/\s/g, "");
      // Keep HTS advisory in documentHtsCode; do not treat tariff as SKU.
      sku = null;
    }

    const unitPrice = parseMajorAmount(get("unitPrice") ?? null);
    const lineTotal = parseMajorAmount(get("lineTotal") ?? null);
    const lineKey = `line-${lines.length + 1}`;
    const ambiguous =
      (columnMap.quantity == null && columnMap.unitPrice == null) ||
      (!description && !sku);

    if (ambiguous) {
      warnings.push({
        code: "ambiguous_table_row",
        message: `Row ${lines.length + 1} could not be mapped confidently and needs review`,
        lineKey,
        lineIndex: lines.length,
        severity: "warning",
      });
    }

    if (
      quantity != null &&
      unitPrice != null &&
      lineTotal != null &&
      !almostEqual(quantity * unitPrice, lineTotal)
    ) {
      warnings.push({
        code: "line_total_mismatch",
        message: `Line ${lines.length + 1}: quantity × unit price does not match line total`,
        lineKey,
        lineIndex: lines.length,
        severity: "warning",
      });
    }

    const candidate: ExtractedLine = {
      lineKey,
      sku,
      description: description ?? null,
      productName,
      commoditySpecification,
      unitWeight,
      documentHtsCode,
      chapter98HtsCode,
      quantity,
      unitOfMeasure: get("unitOfMeasure") || "EA",
      unitPrice: input.mode === "packing_list" ? null : unitPrice,
      lineTotal: input.mode === "packing_list" ? null : lineTotal,
      countryOfOrigin: get("countryOfOrigin") || null,
      packages: parseNumberCell(get("packages")),
      grossWeight: parseNumberCell(get("grossWeight")),
      netWeight: parseNumberCell(get("netWeight")),
      dimensions: get("dimensions") || null,
      packageReferences: get("packageReferences") || null,
      selected: true,
      reviewStatus: ambiguous || !description || quantity == null
        ? "needs_review"
        : "extracted",
      pageNumber: currentPageHint,
      sources: {
        sku: cellSource(sku, input.documentId, input.segments, input.extractionMethod),
        description: cellSource(
          description,
          input.documentId,
          input.segments,
          input.extractionMethod,
        ),
        quantity: cellSource(
          get("quantity") ??
            (isNumericOnlyDescription(get("description"))
              ? get("description")
              : undefined),
          input.documentId,
          input.segments,
          input.extractionMethod,
        ),
        unitPrice: cellSource(
          get("unitPrice"),
          input.documentId,
          input.segments,
          input.extractionMethod,
        ),
        lineTotal: cellSource(
          get("lineTotal"),
          input.documentId,
          input.segments,
          input.extractionMethod,
        ),
        countryOfOrigin: cellSource(
          get("countryOfOrigin"),
          input.documentId,
          input.segments,
          input.extractionMethod,
        ),
      },
    };
    const remapped = remapNumericDescriptionToQuantity(candidate);
    if (remapped && hasRealProductIdentity(remapped)) {
      lines.push(remapped);
    }
    pendingDescription = null;
  }

  // Final pass: drop qty-only / misaligned ghost rows from loose parsers too.
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const remapped = remapNumericDescriptionToQuantity(lines[i]!);
    if (!remapped || !hasRealProductIdentity(remapped)) {
      lines.splice(i, 1);
    } else {
      lines[i] = remapped;
    }
  }

  if (!headerRowFound && lines.length === 0) {
    errors.push({
      code: "table_not_detected",
      message:
        "No product table headers or supported LINE| rows were detected. Manual entry required.",
      severity: "error",
    });
  } else if (headerRowFound && lines.length === 0) {
    warnings.push({
      code: "table_rows_missing",
      message: "Table headers were found but no product rows could be reconstructed.",
      severity: "warning",
    });
  }

  // Missing column notes
  if (headerRowFound) {
    const requiredColumns =
      input.mode === "packing_list" || usePackingBidParsers
        ? ["description", "quantity"]
        : ["description", "quantity", "unitPrice"];
    for (const required of requiredColumns) {
      if (columnMap[required] == null && !rawLines.some((line) => /^LINE\|/i.test(line))) {
        warnings.push({
          code: "missing_table_column",
          message: `Column "${required}" was not detected in table headers.`,
          field: required,
          severity: "warning",
        });
      }
    }
  }

  void normalizeHeaderToken;
  return { lines, warnings, errors, headerRowFound, columnMap };
}
