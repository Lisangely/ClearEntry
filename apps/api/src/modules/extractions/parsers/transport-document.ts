import {
  emptyTransportDocument,
  type ExtractedTransportDocument,
  type ExtractionIssue,
  type FieldReviewStatus,
  type SourceLocation,
} from "@clearentry/shared";
import type { OcrTextSegment } from "../ocr/types";
import { TRANSPORT_FIELD_LABELS } from "./field-labels";
import {
  correctCompanyOcrTypos,
  locateTextInSegments,
  looksLikeAirportOrPortValue,
  looksLikeDateValue,
  looksLikeLegalBoilerplate,
  looksLikePartyName,
  normalizeWeightUnit,
  recognizeLabeledField,
  sanitizeFieldValue,
} from "./field-recognize";
import { recoverMissingFields } from "./missing-field-recovery";

function matchAll(text: string, pattern: RegExp) {
  const values: string[] = [];
  for (const match of text.matchAll(pattern)) {
    const value = (match[1] ?? match[0] ?? "").trim();
    if (value && !values.includes(value)) {
      values.push(value);
    }
  }
  return values;
}

function parseNumber(value: string | null) {
  if (!value) return null;
  const normalized = value.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!normalized) return null;
  const parsed = Number(normalized[0]);
  return Number.isFinite(parsed) ? parsed : null;
}

function cleanCompanyName(value: string) {
  return sanitizeFieldValue(
    correctCompanyOcrTypos(
      value
        .replace(/\b([A-Z]{3,})(LIMITED|LTD|INC|LLC|CORP|CO)\b/gi, "$1 $2")
        .replace(/\s+/g, " ")
        .trim(),
    ),
  );
}

/** Text immediately above an IATA box label (labels sit under the filled values). */
function textAboveLabel(text: string, label: RegExp, lookback = 700): string {
  const match = text.match(label);
  if (!match || match.index == null) return "";
  const start = Math.max(0, match.index - lookback);
  return text.slice(start, match.index);
}

function firstCompanyInBlock(
  block: string,
  options?: { allowAirWaybillSplit?: boolean },
): string | null {
  const lines = block
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (/^(copies?\b|account\s+number|not\s+negotiable)\b/i.test(line)) {
      continue;
    }
    // "DONGGUAN … LTR Air Waybill SHIPCO …" — take the left party.
    if (options?.allowAirWaybillSplit !== false) {
      const splitAwb = line.match(
        /^([A-Z0-9][A-Z0-9&.,' \-]{3,70}?)\s+Air\s+Wayh?bill\b/i,
      );
      if (splitAwb?.[1] && looksLikePartyName(splitAwb[1])) {
        return cleanCompanyName(splitAwb[1]);
      }
    }
    // Prefer LTD/INC endings so "COMPANY LTD" wins over bare "COMPANY".
    const company = line.match(
      /\b([A-Z][A-Z0-9&.,' ()\-]{2,70}?\b(?:LTD|LTR|LIMITED|INC\.?|LLC|CORP)\.?)\b/i,
    );
    if (company?.[1] && looksLikePartyName(company[1])) {
      return cleanCompanyName(company[1]);
    }
    const withCompanyWord = line.match(
      /\b([A-Z][A-Z0-9&.,' ()\-]{2,50}?\bCOMPANY(?:\s+LTD\.?)?)\b/i,
    );
    if (withCompanyWord?.[1] && looksLikePartyName(withCompanyWord[1])) {
      return cleanCompanyName(withCompanyWord[1]);
    }
  }
  return null;
}

function issuingAgentFromHeader(text: string): string | null {
  // Only when shipper and agent share the same Air Waybill header line.
  // Use [ \t]+ (not \s+) so the capture cannot jump to the next OCR line.
  const splitAwb = text.match(
    /^[^\n]*\bAir\s+Wayh?bill[ \t]+([A-Z][A-Z0-9&.,' ()\-]{3,70}?(?:LTD|LTR|LIMITED|INC|LLC)\.?)/im,
  );
  if (splitAwb?.[1] && looksLikePartyName(splitAwb[1])) {
    return cleanCompanyName(splitAwb[1]);
  }
  return null;
}

function pickPartyValue(
  labeled: { value: string | null; status: FieldReviewStatus },
  heuristic: string | null,
): { value: string | null; status: FieldReviewStatus } {
  if (heuristic && looksLikePartyName(heuristic)) {
    const cleaned = cleanCompanyName(heuristic);
    if (
      labeled.value &&
      looksLikePartyName(labeled.value) &&
      labeled.value.toLowerCase() === cleaned.toLowerCase()
    ) {
      return { value: cleaned, status: labeled.status };
    }
    return {
      value: cleaned,
      status: labeled.value ? "needs_review" : "extracted",
    };
  }
  if (labeled.value && looksLikePartyName(labeled.value)) {
    return {
      value: cleanCompanyName(labeled.value),
      status: labeled.status,
    };
  }
  // Drop legal/boilerplate leftovers instead of showing them in review.
  return { value: null, status: "missing" };
}

function heuristicShipper(text: string): string | null {
  const shipperPer = text.match(
    /^\s*([A-Z][A-Z0-9&.,' \-]{3,60})\s+SHIPPER\s+PER\b/im,
  );
  if (shipperPer?.[1] && looksLikePartyName(shipperPer[1])) {
    return cleanCompanyName(shipperPer[1]);
  }
  const fromBlock = text.match(
    /\bFrom\s*:\s*\)?\s*(?:\n\s*)+([A-Za-z][^\n]{2,80})/i,
  );
  if (fromBlock?.[1] && looksLikePartyName(fromBlock[1])) {
    return cleanCompanyName(fromBlock[1]);
  }
  // IATA AWB: filled values sit ABOVE "Shipper's Name and Address".
  const aboveShipper = firstCompanyInBlock(
    textAboveLabel(text, /Shipper'?s?\s+Name\s+and\s+Address/i),
    { allowAirWaybillSplit: true },
  );
  if (aboveShipper) return aboveShipper;

  // Fallback: company lines immediately under the label (some OCR orders).
  const awbShipper = text.match(
    /Shipper'?s?\s+Name\s+and\s+Address[^\n]*\n+([A-Z0-9][^\n]{2,80})\n+([A-Z0-9][^\n]{2,60})?/i,
  );
  if (awbShipper) {
    const combined = cleanCompanyName(
      [awbShipper[1], awbShipper[2]]
        .filter(Boolean)
        .join(" ")
        .replace(/\bissued\s+by\b[\s\S]*$/i, "")
        .replace(/\bHouse\s+Air\s+Wayh?bill\b/gi, "")
        .replace(/\bZJK\d+\b/gi, "")
        .replace(/\s+/g, " ")
        .trim(),
    );
    if (looksLikePartyName(combined)) return combined;
  }
  return null;
}

function heuristicConsignee(text: string): string | null {
  const shipTo = text.match(/\bShip\s*To\s*:\s*([A-Za-z][^\n]{2,80})/i);
  if (shipTo?.[1] && looksLikePartyName(shipTo[1])) {
    return cleanCompanyName(shipTo[1]);
  }
  const soldTo = text.match(/\bSold\s*To\s*:\s*([A-Za-z][^\n]{2,80})/i);
  if (soldTo?.[1] && looksLikePartyName(soldTo[1])) {
    return cleanCompanyName(soldTo[1]);
  }
  // Prefer company printed under / beside the consignee label (Gry Mattr style).
  const afterConsignee = text.match(
    /Consignee'?s?\s+Name\s+and\s+Address[^\n]*\n+([A-Z][A-Z0-9&.,' ()\-]{2,70}(?:INC|LTD|LLC|CO)\.?)/i,
  );
  if (afterConsignee?.[1] && looksLikePartyName(afterConsignee[1])) {
    return cleanCompanyName(
      afterConsignee[1].replace(/\s+[A-Z]{4,}\s+a\s+BE\b.*$/i, "").trim(),
    );
  }
  const awbConsignee = text.match(
    /\b([A-Z][A-Z0-9&.,' \-]{2,40}\([A-Z]{2,3}\)\s*INC\.?)\b/,
  );
  if (awbConsignee?.[1] && looksLikePartyName(awbConsignee[1])) {
    return cleanCompanyName(awbConsignee[1]);
  }
  // Westport-style IATA: consignee printed above the consignee label.
  const betweenShipperAndConsignee = text.match(
    /Shipper'?s?\s+Name\s+and\s+Address([\s\S]*?)Consignee'?s?\s+Name\s+and\s+Address/i,
  );
  if (betweenShipperAndConsignee?.[1]) {
    const between = firstCompanyInBlock(betweenShipperAndConsignee[1], {
      allowAirWaybillSplit: false,
    });
    if (between) return between;
  }
  return null;
}

function heuristicCargoDescription(text: string): string | null {
  const goods = text.match(
    /Description\s+of\s+Goods\s*:\s*([^\n\r]+)/i,
  );
  if (goods?.[1]) {
    const cleaned = sanitizeFieldValue(goods[1]);
    if (cleaned && !looksLikeLegalBoilerplate(cleaned)) return cleaned;
  }
  const nature = text.match(
    /Nature\s+and\s+Quantity\s+of\s+Goods[\s\S]{0,120}?\b([A-Z][A-Z0-9 /-]{3,60})\b/i,
  );
  if (nature?.[1]) {
    const cleaned = sanitizeFieldValue(nature[1]);
    if (
      cleaned &&
      !looksLikeLegalBoilerplate(cleaned) &&
      !/^(AS\s+AGREED|TOTAL|CLASS|SCI)\b/i.test(cleaned)
    ) {
      return cleaned;
    }
  }
  const agreedGoods = text.match(
    /\bAS\s+AGREED(?:\s+AS\s+AGREED)?\s+([A-Z][A-Z0-9 /-]{3,60})/i,
  );
  if (agreedGoods?.[1] && !looksLikeLegalBoilerplate(agreedGoods[1])) {
    return sanitizeFieldValue(agreedGoods[1]);
  }
  const beforeHs = text.match(
    /\b([A-Z][A-Z0-9 /-]{4,80})\s*\n\s*HS\s*CODE\s*:/i,
  );
  if (beforeHs?.[1] && !looksLikeLegalBoilerplate(beforeHs[1])) {
    return sanitizeFieldValue(beforeHs[1]);
  }
  const natureRow = text.match(
    /\b\d+(?:\.\d+)?\s*\|?\s*K\|?[^\n]*?\b([A-Z][A-Z0-9 ]{4,80})\s*$/im,
  );
  if (natureRow?.[1] && !looksLikeLegalBoilerplate(natureRow[1])) {
    return sanitizeFieldValue(natureRow[1]);
  }
  return null;
}

function heuristicGrossWeight(text: string): {
  value: number | null;
  unit: string | null;
  raw: string | null;
} {
  const match = text.match(
    /Total\s+Weight\s*:\s*([\d,]+(?:\.\d+)?)\s*(LBS?|KG|KGS)?/i,
  );
  if (match?.[1]) {
    const unit = match[2]
      ? /kg/i.test(match[2])
        ? "KG"
        : "LB"
      : null;
    return {
      value: parseNumber(match[1]),
      unit,
      raw: match[0],
    };
  }
  // AWB chargeable/gross row: "1 184.000|K|"
  const awbWeight = text.match(
    /\b\d+\s+(\d+(?:\.\d+)?)\s*\|?\s*K\b/i,
  );
  if (awbWeight?.[1]) {
    return {
      value: parseNumber(awbWeight[1]),
      unit: "KG",
      raw: awbWeight[0],
    };
  }
  return { value: null, unit: null, raw: null };
}

function heuristicPackages(text: string): number | null {
  const row = text.match(
    /#\s*of\s+Packages[\s\S]{0,120}?\n\s*(\d+)\s+\S+/i,
  );
  if (row?.[1]) return parseNumber(row[1]);
  const total = text.match(/\b(\d+)\s+Total\s+Class\b/i);
  if (total?.[1]) return parseNumber(total[1]);
  const awbPieces = text.match(
    /\bNo\.?\s*Of\s+Pieces[\s\S]{0,80}?\n\s*(\d+)\s+\d/i,
  );
  if (awbPieces?.[1]) return parseNumber(awbPieces[1]);
  const simplePieces = text.match(/^\s*(\d+)\s+\d+(?:\.\d+)?\s*\|?\s*K\b/im);
  if (simplePieces?.[1]) return parseNumber(simplePieces[1]);
  // Sum carton counts from dimension lines: "60 X 50 X46 (17) CM"
  const dims = [...text.matchAll(/\((\d+)\)\s*CM\b/gi)];
  if (dims.length >= 2) {
    const sum = dims.reduce((acc, match) => acc + Number(match[1] ?? 0), 0);
    if (sum > 0 && sum < 10_000) return sum;
  }
  return null;
}

function heuristicDocumentNumber(
  text: string,
  documentType: "bill_of_lading" | "air_waybill",
): string | null {
  if (documentType === "air_waybill") {
    const hawb = text.match(/\bHAWB\s*No\.?\s*:?\s*([A-Z0-9\-]+)/i);
    if (hawb?.[1]) return hawb[1]!.trim();
    const awb = text.match(/\b(?:MAWB|AWB)\s*No\.?\s*:?\s*([A-Z0-9\-]+)/i);
    if (awb?.[1]) return awb[1]!.trim();
    // IATA AWB serial: 999-91092352 (airline prefix + 8-digit serial).
    const iata = text.match(/\b(\d{3}-\d{8})\b/);
    if (iata?.[1]) return iata[1]!;
  }
  const packId = text.match(/\bPack\s*ID\s*:\s*([A-Z0-9\-_/]+)/i);
  if (packId?.[1]) return packId[1]!.trim();
  const orderId = text.match(/\bOrder\s*ID\s*:\s*([A-Z0-9\-_/]+)/i);
  if (orderId?.[1]) return orderId[1]!.trim();
  const job = text.match(/\b(\d{5,}\/\d+)\b/);
  return job?.[1] ?? null;
}

const KNOWN_AIRPORT_CITIES =
  /\b(LOS\s+ANGELES|NEW\s+YORK|SAN\s+FRANCISCO|HONG\s+KONG|BEIJING|SHANGHAI|SHENZHEN|GUANGZHOU|CHICAGO|MIAMI|DALLAS|HOUSTON|SEATTLE|TORONTO|VANCOUVER|MONTREAL|TOKYO|SEOUL|SINGAPORE|FRANKFURT|LONDON|PARIS|AMSTERDAM|BAIYUN(?:\s+INTL)?|PEARSON(?:\s+INTERNATIONAL)?)\b/i;

function findAirportNear(label: RegExp, text: string): string | null {
  const match = text.match(label);
  if (!match || match.index == null) return null;
  const window = text.slice(match.index, match.index + 420);
  const city = window.match(KNOWN_AIRPORT_CITIES);
  if (city?.[1]) return city[1].replace(/\s+/g, " ").toUpperCase();
  // Next non-empty line after the label row (IATA boxes).
  const lines = window.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let i = 1; i < Math.min(lines.length, 4); i += 1) {
    const candidate = sanitizeFieldValue(lines[i]!);
    if (looksLikeAirportOrPortValue(candidate)) {
      return candidate.toUpperCase();
    }
  }
  return null;
}

function heuristicAirports(text: string): {
  loading: string | null;
  discharge: string | null;
} {
  let loading = findAirportNear(/Airport\s+of\s+Departure/i, text);
  let discharge = findAirportNear(
    /Airport\s+(?:of\s+)?Destination/i,
    text,
  );
  if (!loading && /\bPEK\b/.test(text)) loading = "BEIJING";
  if (!loading && /\bCAN\b/.test(text)) loading = "GUANGZHOU";
  if (!discharge && /\bLAX\b/.test(text)) discharge = "LOS ANGELES";
  if (!discharge && /\bYYZ\b/.test(text)) discharge = "TORONTO";
  return { loading, discharge };
}

function looksLikeFlightNumber(value: string) {
  const normalized = value.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,8}$/.test(normalized.replace(/\s+/g, ""))) return false;
  if (normalized.length > 8) return false;
  if (/insurance|amount|optional|carrier|routing/i.test(normalized)) return false;
  return /^(?:[A-Z]{1,3}\s?\d{1,4}|\d{1,4})$/.test(normalized);
}

function heuristicFlightNumber(text: string): string | null {
  const labeled = text.match(
    /\b(?:Flight\s*(?:No|Number)?|Requested\s+Flight)\s*[:#\-]?\s*([A-Z0-9]{2,8})\b/i,
  );
  if (labeled?.[1] && looksLikeFlightNumber(labeled[1])) {
    return labeled[1]!.toUpperCase().replace(/\s+/g, "");
  }
  const byCarrier = text.match(
    /\bBy\s+First\s+Carrier[^\n]*\n\s*([A-Z]{2})\s*[-–]?\s*[A-Z0-9 ]{0,40}/i,
  );
  // Do not invent a flight number from airline name alone.
  void byCarrier;
  return null;
}

function heuristicCarrier(text: string): string | null {
  const firstCarrier = text.match(
    /\bBy\s+First\s+Carrier[^\n]*\n\s*([A-Z0-9][^\n]{3,50})/i,
  );
  if (firstCarrier?.[1]) {
    const cleaned = cleanCompanyName(
      firstCarrier[1]
        .replace(/\bUsD\b.*$/i, "")
        .replace(/\bCurrency\b.*$/i, "")
        .trim(),
    );
    if (looksLikePartyName(cleaned) && cleaned.length <= 60) return cleaned;
  }
  const agent = issuingAgentFromHeader(text);
  // Prefer explicit first-carrier line; header "Air Waybill SHIPCO…" is secondary.
  return agent;
}

function detectTransportMode(
  text: string,
  documentType: "bill_of_lading" | "air_waybill",
): "ocean" | "air" | "truck" {
  if (documentType === "air_waybill") return "air";
  if (
    /\bmotor\s+carrier\b/i.test(text) ||
    /\bUniform\s+Domestic\s+Straight\s+Bill\s+of\s+Lading\b/i.test(text) ||
    /\bFREIGHT\s+COLLECT\b/i.test(text)
  ) {
    return "truck";
  }
  if (/\b(vessel|voyage|port\s+of\s+loading|container\s+no)/i.test(text)) {
    return "ocean";
  }
  return "ocean";
}

/**
 * Deterministic transport field extraction from OCR or digital PDF text.
 * Does not invent missing values.
 */
export function extractTransportFromText(
  text: string,
  documentType: "bill_of_lading" | "air_waybill",
  options?: {
    documentId?: string | null;
    segments?: OcrTextSegment[];
    extractionMethod?: string | null;
  },
) {
  const warnings: ExtractionIssue[] = [];
  const errors: ExtractionIssue[] = [];
  const normalized = text.replace(/\r/g, "").trim();

  if (!normalized) {
    return {
      transport: emptyTransportDocument(),
      warnings,
      errors: [
        {
          code: "transport_no_text",
          message: "No text was available to extract transportation fields.",
        },
      ],
      missingFields: ["documentNumber", "shipper", "consignee"],
    };
  }

  const parseOpts = {
    text: normalized,
    documentId: options?.documentId,
    segments: options?.segments,
    extractionMethod: options?.extractionMethod,
  };

  const mode = detectTransportMode(normalized, documentType);
  const documentNumber = recognizeLabeledField({
    ...parseOpts,
    labels:
      documentType === "air_waybill"
        ? TRANSPORT_FIELD_LABELS.documentNumberAwb
        : TRANSPORT_FIELD_LABELS.documentNumberBol,
  });
  const documentDate = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.documentDate,
  });
  const shipperLabeled = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.shipper,
  });
  const consigneeLabeled = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.consignee,
  });
  const notifyParty = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.notifyParty,
  });
  const carrierLabeled = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.carrier,
  });
  const vesselName = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.vesselName,
  });
  const voyageNumber = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.voyageNumber,
  });
  const flightNumber = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.flightNumber,
  });
  const portOfLoading = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.portOfLoading,
  });
  const portOfDischarge = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.portOfDischarge,
  });
  const placeOfDelivery = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.placeOfDelivery,
  });
  const sealField = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.sealNumbers,
  });
  const grossWeightField = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.grossWeight,
  });
  const packagesField = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.totalPackages,
  });
  const cargoDescription = recognizeLabeledField({
    ...parseOpts,
    labels: TRANSPORT_FIELD_LABELS.cargoDescription,
  });

  const shipper = pickPartyValue(shipperLabeled, heuristicShipper(normalized));
  const consignee = pickPartyValue(
    consigneeLabeled,
    heuristicConsignee(normalized),
  );
  const carrierHeuristic = heuristicCarrier(normalized);
  const carrierLabeledClean =
    carrierLabeled.value && looksLikePartyName(carrierLabeled.value)
      ? cleanCompanyName(carrierLabeled.value)
      : null;
  const carrier =
    carrierLabeledClean && !looksLikeLegalBoilerplate(carrierLabeledClean)
      ? {
          value: carrierLabeledClean,
          status: carrierLabeled.status,
        }
      : carrierHeuristic && !looksLikeLegalBoilerplate(carrierHeuristic)
        ? {
            value: carrierHeuristic,
            status: "needs_review" as FieldReviewStatus,
          }
        : { value: null, status: "missing" as FieldReviewStatus };

  const placeOfDeliveryValue =
    placeOfDelivery.value && !looksLikeLegalBoilerplate(placeOfDelivery.value)
      ? placeOfDelivery.value
      : null;
  const airports = heuristicAirports(normalized);
  const portOfLoadingValue =
    portOfLoading.value && looksLikeAirportOrPortValue(portOfLoading.value)
      ? sanitizeFieldValue(portOfLoading.value).split(/\s{2,}/)[0]!.trim()
      : airports.loading;
  const portOfDischargeValue =
    portOfDischarge.value && looksLikeAirportOrPortValue(portOfDischarge.value)
      ? sanitizeFieldValue(portOfDischarge.value).split(/\s{2,}/)[0]!.trim()
      : airports.discharge;

  for (const field of [
    documentNumber,
    documentDate,
    shipperLabeled,
    consigneeLabeled,
    notifyParty,
    carrierLabeled,
    vesselName,
    voyageNumber,
    flightNumber,
    portOfLoading,
    portOfDischarge,
    placeOfDelivery,
    sealField,
    grossWeightField,
    packagesField,
    cargoDescription,
  ]) {
    for (const message of field.warnings) {
      warnings.push({
        code: "field_recognition_warning",
        message,
        severity: "warning",
      });
    }
  }

  const containerNumbers = matchAll(normalized, /\b([A-Z]{4}\d{7})\b/g);
  const labeledContainers = matchAll(
    normalized,
    /Container(?:\s+Numbers?)?\s*[:#\-]?\s*([A-Z0-9,\s/-]+)/gi,
  );
  for (const block of labeledContainers) {
    for (const part of block.split(/[,;\s/]+/)) {
      const trimmed = part.trim().toUpperCase();
      if (/^[A-Z]{4}\d{7}$/.test(trimmed) && !containerNumbers.includes(trimmed)) {
        containerNumbers.push(trimmed);
      }
    }
  }

  const uniqueSeals = sealField.value
    ? [
        ...new Set(
          sealField.value
            .split(/[,;/\s]+/)
            .map((part) => part.trim())
            .filter((part) => /^[A-Z0-9-]{3,}$/i.test(part)),
        ),
      ]
    : [];

  const weightHeuristic = heuristicGrossWeight(normalized);
  const grossWeightRaw = grossWeightField.value;
  const grossWeightValue =
    parseNumber(grossWeightRaw) ?? weightHeuristic.value;
  const packagesValue =
    parseNumber(packagesField.value) ?? heuristicPackages(normalized);
  const cargoValue =
    (cargoDescription.value &&
    !looksLikeLegalBoilerplate(cargoDescription.value)
      ? sanitizeFieldValue(cargoDescription.value)
      : null) ?? heuristicCargoDescription(normalized);
  const documentNumberValue =
    (documentNumber.value && !looksLikeLegalBoilerplate(documentNumber.value)
      ? documentNumber.value
      : null) ?? heuristicDocumentNumber(normalized, documentType);

  // Prefer real date tokens over OCR junk when "Date" matched ambiguously.
  let documentDateValue: string | null = null;
  if (documentDate.value && looksLikeDateValue(documentDate.value)) {
    documentDateValue = documentDate.value.match(
      /\b\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}\b/,
    )![0]!;
  } else {
    const dated = [
      ...normalized.matchAll(
        /\bDate\s*:?\s*(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4})\b/gi,
      ),
    ].map((match) => match[1]!);
    const monthDate = normalized.match(
      /\b(\d{1,2}[- ](?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[- ]\d{2,4})\b/i,
    );
    documentDateValue = dated[0] ?? monthDate?.[1] ?? null;
  }

  const flightNumberValue =
    flightNumber.value && looksLikeFlightNumber(flightNumber.value)
      ? flightNumber.value.toUpperCase().replace(/\s+/g, "")
      : heuristicFlightNumber(normalized);

  const fieldStatuses: Record<string, FieldReviewStatus> = {
    documentNumber: documentNumberValue
      ? documentNumber.value === documentNumberValue
        ? documentNumber.status
        : "needs_review"
      : "missing",
    documentDate: documentDateValue ? documentDate.status : "missing",
    shipper: shipper.status,
    consignee: consignee.status,
    notifyParty:
      notifyParty.value && looksLikePartyName(notifyParty.value)
        ? notifyParty.status
        : "missing",
    carrier: carrier.status,
    vesselName: vesselName.status,
    voyageNumber: voyageNumber.status,
    flightNumber: flightNumberValue
      ? flightNumber.value && looksLikeFlightNumber(flightNumber.value)
        ? flightNumber.status
        : "needs_review"
      : "missing",
    portOfLoading: portOfLoadingValue
      ? portOfLoading.value
        ? portOfLoading.status
        : "extracted"
      : "missing",
    portOfDischarge: portOfDischargeValue
      ? portOfDischarge.value
        ? portOfDischarge.status
        : "extracted"
      : "missing",
    placeOfDelivery: placeOfDeliveryValue ? placeOfDelivery.status : "missing",
    sealNumbers: sealField.status,
    grossWeight: grossWeightValue != null
      ? grossWeightField.value
        ? grossWeightField.status
        : "extracted"
      : "missing",
    totalPackages: packagesValue != null
      ? packagesField.value
        ? packagesField.status
        : "extracted"
      : "missing",
    cargoDescription: cargoValue
      ? cargoDescription.value
        ? cargoDescription.status
        : "extracted"
      : "missing",
    containerNumbers:
      containerNumbers.length > 0 ? "extracted" : "missing",
  };

  const fieldSources: Record<string, SourceLocation | null> = {
    documentNumber: documentNumber.source,
    documentDate: documentDate.source,
    shipper: shipperLabeled.source,
    consignee: consigneeLabeled.source,
    notifyParty: notifyParty.source,
    carrier: carrierLabeled.source,
    vesselName: vesselName.source,
    voyageNumber: voyageNumber.source,
    flightNumber: flightNumber.source,
    portOfLoading: portOfLoading.source,
    portOfDischarge: portOfDischarge.source,
    placeOfDelivery: placeOfDelivery.source,
    sealNumbers: sealField.source,
    grossWeight: grossWeightField.source,
    totalPackages: packagesField.source,
    cargoDescription: cargoDescription.source,
    containerNumbers:
      containerNumbers.length > 0
        ? locateTextInSegments({
            text: containerNumbers[0]!,
            documentId: options?.documentId,
            segments: options?.segments,
            extractionMethod: options?.extractionMethod,
          })
        : null,
  };

  const transport: ExtractedTransportDocument = {
    documentNumber: documentNumberValue,
    documentDate: documentDateValue,
    shipper: shipper.value,
    consignee: consignee.value,
    notifyParty:
      notifyParty.value && looksLikePartyName(notifyParty.value)
        ? cleanCompanyName(notifyParty.value)
        : null,
    carrier: carrier.value,
    vesselName: vesselName.value,
    voyageNumber: voyageNumber.value,
    flightNumber: flightNumberValue,
    portOfLoading: portOfLoadingValue,
    portOfDischarge: portOfDischargeValue,
    placeOfDelivery: placeOfDeliveryValue,
    containerNumbers,
    sealNumbers: uniqueSeals,
    totalPackages: packagesValue,
    grossWeight: grossWeightValue,
    weightUnit:
      normalizeWeightUnit(
        recognizeLabeledField({
          ...parseOpts,
          labels: TRANSPORT_FIELD_LABELS.weightUnit,
        }).value,
      ) ??
      weightHeuristic.unit ??
      normalizeWeightUnit(grossWeightRaw),
    cargoDescription: cargoValue,
    mode,
    fieldSources,
    fieldStatuses,
  };

  let transportResult = transport;
  const preliminaryMissing: string[] = [];
  if (!transportResult.documentNumber) preliminaryMissing.push("documentNumber");
  if (!transportResult.shipper) preliminaryMissing.push("shipper");
  if (!transportResult.consignee) preliminaryMissing.push("consignee");
  if (!transportResult.portOfLoading) preliminaryMissing.push("portOfLoading");
  if (!transportResult.portOfDischarge) {
    preliminaryMissing.push("portOfDischarge");
  }
  if (!transportResult.flightNumber && documentType === "air_waybill") {
    preliminaryMissing.push("flightNumber");
  }

  if (preliminaryMissing.length > 0) {
    const recovery = recoverMissingFields({
      text: normalized,
      missingFields: preliminaryMissing,
      documentId: options?.documentId,
      segments: options?.segments,
      extractionMethod: options?.extractionMethod,
    });
    for (const item of recovery.recovered) {
      if (!item.value || item.status === "ambiguous") continue;
      const key = item.fieldPath as keyof ExtractedTransportDocument;
      if (
        key === "containerNumbers" ||
        key === "sealNumbers" ||
        key === "fieldSources" ||
        key === "fieldStatuses" ||
        key === "mode"
      ) {
        continue;
      }
      const current = transportResult[key];
      if (current != null && current !== "") continue;
      transportResult = {
        ...transportResult,
        [key]: item.value,
        fieldStatuses: {
          ...transportResult.fieldStatuses,
          [key]: "needs_review",
        },
        fieldSources: {
          ...transportResult.fieldSources,
          [key]: item.source,
        },
      } as ExtractedTransportDocument;
      warnings.push({
        code: "field_recovered",
        message: `Recovered ${item.fieldPath} via second-pass label search`,
        field: item.fieldPath,
        severity: "warning",
      });
    }
  }

  const missingFields: string[] = [];
  if (!transportResult.documentNumber) missingFields.push("documentNumber");
  if (!transportResult.shipper) missingFields.push("shipper");
  if (!transportResult.consignee) missingFields.push("consignee");
  if (
    documentType === "bill_of_lading" &&
    transportResult.containerNumbers.length === 0
  ) {
    warnings.push({
      code: "containers_missing",
      message: "No container numbers were detected on the document.",
    });
  }

  if (
    !transportResult.documentNumber &&
    !transportResult.shipper &&
    !transportResult.consignee
  ) {
    errors.push({
      code: "transport_fields_not_found",
      message:
        "Transportation fields could not be identified from the document text.",
    });
  }

  return { transport: transportResult, warnings, errors, missingFields };
}
