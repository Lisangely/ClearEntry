import type {
  FieldReviewStatus,
  SourceLocation,
} from "@clearentry/shared";
import { mergeBoundingBoxes } from "@clearentry/shared";
import type { OcrTextSegment } from "../ocr/types";

/** Ranked candidate from label search — rank is relative preference, not OCR confidence %. */
export interface FieldCandidate {
  value: string;
  labelMatched: string;
  rank: number;
  accepted: boolean;
  rejectReason?: string;
  source: SourceLocation | null;
}

export interface RecognizedField {
  value: string | null;
  sourceText: string | null;
  status: FieldReviewStatus;
  source: SourceLocation | null;
  warnings: string[];
  /** All accepted + rejected candidates inspected for this field. */
  candidates: FieldCandidate[];
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const TRAILING_LABEL_CUTOFF =
  /\b(?:Date|Invoice\s*No\.?|Invoice\s*Number|Invoice\s*#|Terms?\s+of\s+Delivery|Incoterms?|Port\s+of\s+Loading|Port\s+of\s+Discharge|Final\s+Destination|Delivered\s+by|Ship\s+To|Sold\s+To|Purchase\s+Order|PO\s*#|Total\s+Weight|Att(?:ention)?|TEL|Phone)\s*[:#]/i;

/** Truncate OCR values that swallowed the next labeled field on the same line. */
export function sanitizeFieldValue(value: string) {
  const cutoff = value.search(TRAILING_LABEL_CUTOFF);
  const trimmed = (cutoff >= 0 ? value.slice(0, cutoff) : value).trim();
  return trimmed.replace(/[,;:\-–—]+$/g, "").trim();
}

/** Reject OCR leftovers that are clearly addresses, not identifiers. */
export function looksLikeAddressNotIdentifier(value: string) {
  const normalized = value.trim();
  if (!normalized) return false;
  if (/\b(terms?\s+of\s+delivery|port\s+of|final\s+destination)\b/i.test(normalized)) {
    return true;
  }
  if (/\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/.test(normalized)) {
    return true;
  }
  if (/^\d+\s+\w+/.test(normalized) && /\b(st|rd|ave|blvd|street|road|avenue)\b/i.test(normalized)) {
    return true;
  }
  return false;
}

/**
 * BOL/AWB form noise: legal print, label fragments, sentence continuations.
 * Prefer leaving the field empty over importing this into review as a "value".
 */
export function looksLikeLegalBoilerplate(value: string) {
  const normalized = value.trim();
  if (!normalized) return true;
  if (/^,\s*/.test(normalized)) return true;
  if (
    /^(or\s+producer|or\s+his\s+agent|or\s+its\s+agent|from\)?|to\)?|per\b|signature|nota?\s+part|'?s\s+name|and\s+address|copies?\b)/i.test(
      normalized,
    )
  ) {
    return true;
  }
  // Sentence starters — but allow company names like "THE WESTPORT COMPANY LTD".
  if (
    /^(that|which|who|whom|may|shall|will|being|agrees|hereby|without|unless|subject)\b/i.test(
      normalized,
    )
  ) {
    return true;
  }
  if (
    /^the\b/i.test(normalized) &&
    !/\b(ltd|limited|inc|llc|corp|co|company)\b/i.test(normalized)
  ) {
    return true;
  }
  if (
    /\b(without\s+recourse|may\s+decline|hereby\s+certifies|terms\s+and\s+conditions|said\s+destination|uniform\s+(domestic|freight)|apparent\s+good\s+order|lawful\s+charges|mutually\s+agreed|mail\s+or\s+street\s+address|for\s+purposes\s+of\s+notification|interstate\s+commerce|name\s+and\s+address|account\s+number|not\s+negotiable|contrary\s+instructions|conditions\s+of\s+contract|limitation\s+of\s+liability|shipper'?s?\s+name|consignee'?s?\s+name|issuing\s+carrier'?s?\s+agent|accounting\s+information|optional\s+shipping|requested\s+(flight|routing)|amount\s+of\s+insurance|agent\s+name\s+and\s+city)\b/i.test(
      normalized,
    )
  ) {
    return true;
  }
  // Party / carrier names are short; multi-line contract prose is not.
  if (normalized.length > 100) return true;
  return false;
}

export function looksLikePartyName(value: string) {
  const normalized = value.trim();
  if (!normalized || looksLikeLegalBoilerplate(normalized)) return false;
  if (!/[A-Za-z]{2,}/.test(normalized)) return false;
  if (/^[)\],.\-_\s]+/.test(normalized)) return false;
  // Form captions / truncated IATA box labels mistaken for parties.
  if (
    /^(and\s+address|copies?\b|account\s+number|issuing\s+carrier|notify\s+party|airport\s+of|nature\s+and|accounting|optional|requested)\b/i.test(
      normalized,
    )
  ) {
    return false;
  }
  if (/\b(agent\s+name|accounting\s+information|name\s+and\s+city)\b/i.test(normalized)) {
    return false;
  }
  // Single generic nouns grabbed from mid-sentence OCR (e.g. "carrier shipment").
  if (
    /^(shipment|shipper|consignee|consignor|carrier|property|person|corporation|route|destination|notification|signature|agent|producer|or its agent|or his agent)$/i.test(
      normalized,
    )
  ) {
    return false;
  }
  if (/^(or\s+(its|his)\s+agent)\b/i.test(normalized)) {
    return false;
  }
  // Reject sentence fragments OCR pulled from contract prose.
  if (/[.!?].+\b(the|and|to|of|for|by)\b/i.test(normalized)) {
    return false;
  }
  if (
    /\b(deems\s+appropriate|attention\s+is\s+drawn|limitation\s+of\s+liability|subject\s+to\s+the)\b/i.test(
      normalized,
    )
  ) {
    return false;
  }
  // Require a company-like token or multi-word proper name.
  if (
    !/\b(ltd|limited|inc|llc|corp|co|company|industrial|transport|trading|international|gmbh|plc|cargo|airlines?)\b/i.test(
      normalized,
    ) &&
    normalized.split(/\s+/).length < 2
  ) {
    return false;
  }
  return true;
}

export function looksLikeAirportOrPortValue(value: string) {
  const normalized = value.trim();
  if (!normalized || looksLikeLegalBoilerplate(normalized)) return false;
  if (normalized.length > 48) return false;
  if (
    /\b(addr\.?|routing|reference|insurance|requested|first\s+carrier|amount\s+of|optional|shipping\s+information|currency|declared)\b/i.test(
      normalized,
    )
  ) {
    return false;
  }
  // Allow "BAIYUN INTL", "PEARSON INTERNATIONAL", city names.
  return /^[A-Za-z][A-Za-z0-9\s.'-]{1,46}$/.test(normalized);
}

/** Soft OCR fix: trailing LTR → LTD on company lines (common Tesseract confusion). */
export function correctCompanyOcrTypos(value: string) {
  return value.replace(/\bLTR\.?\b/g, "LTD").replace(/\s+/g, " ").trim();
}

export function looksLikeDateValue(value: string) {
  return /\b\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}\b/.test(value.trim());
}

export function normalizeWeightUnit(value: string | null | undefined) {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^(KG|KGS)$/i.test(trimmed) || /\bkgs?\b/i.test(trimmed)) return "KG";
  if (/^(LB|LBS)$/i.test(trimmed) || /\blbs?\b/i.test(trimmed)) return "LB";
  if (/^(MT|TON|TONS)$/i.test(trimmed)) return "MT";
  return null;
}

function isSentenceEmbeddedLabel(text: string, labelStart: number) {
  const before = text.slice(Math.max(0, labelStart - 40), labelStart);
  return (
    /\b(the|to\s+the|of\s+the|said|by\s+a|any|each|said)\s+$/i.test(before) ||
    /\b(delivered\s+to\s+the|address\s+of|understood\s+throughout|word)\s+$/i.test(
      before,
    )
  );
}

/**
 * When a label ends a line (or has only a separator), take the next non-empty line.
 * Common on BOL/AWB boxed forms where the value sits below the caption.
 */
export function valueBelowLabel(
  text: string,
  labelEndIndex: number,
): string | null {
  const after = text.slice(labelEndIndex);
  const lines = after.split(/\r?\n/).slice(0, 4);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!.replace(/^[\s:.#\-–—]+/, "").trim();
    if (i === 0 && !line) continue;
    if (i === 0 && line.length > 0) {
      // Same-line residue already handled by the primary pattern.
      continue;
    }
    if (!line) continue;
    if (/^[A-Z0-9][A-Z0-9&.,'# /\-]{0,80}$/i.test(line) || line.length <= 80) {
      const sanitized = sanitizeFieldValue(line);
      if (sanitized && !looksLikeLegalBoilerplate(sanitized)) {
        return sanitized;
      }
    }
    break;
  }
  return null;
}

/**
 * Label-based field extraction from plain text with optional OCR segment linking.
 * Does not invent values; marks ambiguous multi-matches as needs_review.
 */
export function recognizeLabeledField(input: {
  text: string;
  labels: readonly string[];
  documentId?: string | null;
  segments?: OcrTextSegment[];
  extractionMethod?: string | null;
  /** Optional validator — rejected values are kept as candidates for diagnostics/recovery. */
  validate?: (value: string) => boolean;
}): RecognizedField {
  const warnings: string[] = [];
  const candidates: FieldCandidate[] = [];
  const matches: Array<{
    value: string;
    label: string;
    index: number;
    ranked: number;
  }> = [];

  // Longer labels first so "Invoice Number" wins over "Invoice No".
  const labels = [...input.labels].sort((a, b) => b.length - a.length);
  for (const label of labels) {
    // Allow mid-line labels (common in OCR two-column header layouts).
    // Also capture labels with empty same-line values (value may be below).
    const pattern = new RegExp(
      `(?:^|\\n|\\s)(${label})(?![A-Za-z])(\\s*[:#\\-]?)\\s*([^\\n\\r]*)`,
      "gi",
    );
    for (const match of input.text.matchAll(pattern)) {
      const matchedLabel = match[1] ?? label;
      const separator = match[2] ?? "";
      let value = sanitizeFieldValue((match[3] ?? "").trim());
      const full = match[0] ?? "";
      const labelOffsetInMatch = full.toLowerCase().indexOf(
        matchedLabel.toLowerCase(),
      );
      const labelStart =
        (match.index ?? 0) + (labelOffsetInMatch >= 0 ? labelOffsetInMatch : 0);
      const labelEnd = labelStart + matchedLabel.length + (separator?.length ?? 0);

      if (!value) {
        const below = valueBelowLabel(input.text, labelEnd);
        if (below) {
          value = below;
        }
      }
      if (!value) continue;

      if (isSentenceEmbeddedLabel(input.text, labelStart)) {
        candidates.push({
          value,
          labelMatched: matchedLabel,
          rank: 0,
          accepted: false,
          rejectReason: "sentence_embedded_label",
          source: null,
        });
        continue;
      }

      if (looksLikeLegalBoilerplate(value)) {
        candidates.push({
          value,
          labelMatched: matchedLabel,
          rank: 0,
          accepted: false,
          rejectReason: "legal_boilerplate",
          source: null,
        });
        continue;
      }

      // Prefer real form labels (Shipper:) over prose ("Shipper hereby...").
      const hasExplicitSeparator = /[:#]/.test(separator);
      if (
        !hasExplicitSeparator &&
        /^(hereby|hereby\b|certifies|imprint|are\/?required|to\s+be)\b/i.test(
          value,
        )
      ) {
        candidates.push({
          value,
          labelMatched: matchedLabel,
          rank: 0,
          accepted: false,
          rejectReason: "prose_after_label",
          source: null,
        });
        continue;
      }

      if (input.validate && !input.validate(value)) {
        candidates.push({
          value,
          labelMatched: matchedLabel,
          rank: hasExplicitSeparator ? 1 : 0,
          accepted: false,
          rejectReason: "failed_validator",
          source: locateTextInSegments({
            text: value,
            documentId: input.documentId,
            segments: input.segments,
            extractionMethod: input.extractionMethod,
          }),
        });
        continue;
      }

      // Skip overlapping shorter-label hits at the same position.
      if (
        matches.some(
          (existing) =>
            existing.index === (match.index ?? 0) &&
            existing.label.length >= label.length,
        )
      ) {
        continue;
      }
      matches.push({
        value,
        label: matchedLabel,
        index: match.index ?? 0,
        ranked: hasExplicitSeparator ? 2 : 1,
      });
    }
  }

  if (matches.length === 0) {
    return {
      value: null,
      sourceText: null,
      status: "missing",
      source: null,
      warnings,
      candidates,
    };
  }

  // Prefer colon-labeled hits when mixed with weaker prose matches.
  const bestRank = Math.max(...matches.map((item) => item.ranked));
  const rankedMatches = matches.filter((item) => item.ranked === bestRank);
  const uniqueValues = [...new Set(rankedMatches.map((item) => item.value))];

  for (const match of matches) {
    const isWinner =
      match.ranked === bestRank && uniqueValues.includes(match.value);
    candidates.push({
      value: match.value,
      labelMatched: match.label,
      rank: match.ranked,
      accepted: isWinner && uniqueValues.length === 1,
      rejectReason:
        isWinner && uniqueValues.length > 1
          ? "ambiguous_peer"
          : !isWinner
            ? "lower_rank"
            : undefined,
      source: locateTextInSegments({
        text: match.value,
        documentId: input.documentId,
        segments: input.segments,
        extractionMethod: input.extractionMethod,
      }),
    });
  }

  if (uniqueValues.length > 1) {
    const dateShaped = uniqueValues.filter((value) => looksLikeDateValue(value));
    const preferred =
      dateShaped.length === 1 ? dateShaped[0]! : uniqueValues[0]!;
    warnings.push(
      `Multiple candidate values found (${uniqueValues.slice(0, 3).join(", ")}). Manual review required.`,
    );
    return {
      value: preferred,
      sourceText: preferred,
      status: "ambiguous",
      source: locateTextInSegments({
        text: preferred,
        documentId: input.documentId,
        segments: input.segments,
        extractionMethod: input.extractionMethod,
      }),
      warnings,
      candidates,
    };
  }

  const value = uniqueValues[0]!;
  return {
    value,
    sourceText: value,
    status: "extracted",
    source: locateTextInSegments({
      text: value,
      documentId: input.documentId,
      segments: input.segments,
      extractionMethod: input.extractionMethod,
    }),
    warnings,
    candidates,
  };
}

export function locateTextInSegments(input: {
  text: string;
  documentId?: string | null;
  segments?: OcrTextSegment[];
  extractionMethod?: string | null;
}): SourceLocation | null {
  const needle = input.text.trim();
  if (!needle || !input.segments || input.segments.length === 0) {
    return null;
  }

  const normalizedNeedle = needle.toLowerCase();
  const matched = input.segments.filter((segment) =>
    segment.text.toLowerCase().includes(normalizedNeedle) ||
    normalizedNeedle.includes(segment.text.toLowerCase()),
  );

  // Prefer exact token sequence match by joining nearby reading-order words.
  if (matched.length === 0) {
    const joined = findSequentialMatch(input.segments, needle);
    if (!joined) return null;
    return {
      documentId: input.documentId ?? null,
      pageNumber: joined.pageNumber,
      boundingBox: joined.bbox,
      coordinateSystem: "normalized",
      sourceText: needle,
      confidence: joined.confidence,
      extractionMethod: input.extractionMethod ?? "local_ocr",
    };
  }

  const pageNumber = matched[0]!.pageNumber;
  const samePage = matched.filter((segment) => segment.pageNumber === pageNumber);
  return {
    documentId: input.documentId ?? null,
    pageNumber,
    boundingBox: mergeBoundingBoxes(samePage.map((segment) => segment.bbox)),
    coordinateSystem: "normalized",
    sourceText: needle,
    confidence:
      samePage.reduce((sum, segment) => sum + (segment.confidence ?? 0), 0) /
        Math.max(1, samePage.filter((segment) => segment.confidence != null).length) ||
      null,
    extractionMethod: input.extractionMethod ?? matched[0]?.extractionMethod ?? null,
  };
}

function findSequentialMatch(segments: OcrTextSegment[], needle: string) {
  const tokens = needle.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;

  for (let i = 0; i < segments.length; i += 1) {
    const window = segments.slice(i, i + tokens.length);
    if (window.length < tokens.length) break;
    const ok = tokens.every(
      (token, index) =>
        window[index]!.text.toLowerCase() === token.toLowerCase() ||
        window[index]!.text.toLowerCase().includes(token.toLowerCase()),
    );
    if (!ok) continue;
    if (!window.every((segment) => segment.pageNumber === window[0]!.pageNumber)) {
      continue;
    }
    const confidences = window
      .map((segment) => segment.confidence)
      .filter((value): value is number => value != null);
    return {
      pageNumber: window[0]!.pageNumber,
      bbox: mergeBoundingBoxes(window.map((segment) => segment.bbox)),
      confidence:
        confidences.length > 0
          ? confidences.reduce((sum, value) => sum + value, 0) / confidences.length
          : null,
    };
  }
  return null;
}

export function buildLabelPattern(labels: readonly string[]) {
  return labels.map((label) => escapeRegExp(label).replace(/\\\s/g, "\\s+"));
}
