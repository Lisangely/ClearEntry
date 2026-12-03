import type { DocumentType } from "@clearentry/shared";

export interface PageTypeSignal {
  pageNumber: number;
  detectedType: DocumentType | "unknown";
  score: number;
  scores: Partial<Record<DocumentType, number>>;
}

export interface DocumentSegment {
  documentType: DocumentType;
  startPage: number;
  endPage: number;
  pageNumbers: number[];
  score: number;
}

export interface MultiDocumentPlan {
  shouldSplit: boolean;
  segments: DocumentSegment[];
  pageSignals: PageTypeSignal[];
  warnings: string[];
}

const TYPE_PATTERNS: Array<{
  type: DocumentType;
  patterns: RegExp[];
  weight?: number;
}> = [
  {
    type: "commercial_invoice",
    weight: 2,
    patterns: [
      /commercial\s+invoice/i,
      /\binvoice\s*(no|number|#|date)/i,
      /\bunit\s+price\b/i,
      /\bline\s+total\b/i,
      /\binvoice\s+total\b/i,
      /quantity\s+unit\s+description/i,
      /\b(price|unit)\b.{0,40}\b(extension|extention)\b/i,
      /\btax\s*id\s*#?/i,
      /\bext(?:ension|ention)\b/i,
    ],
  },
  {
    type: "packing_list",
    weight: 2,
    patterns: [
      /packing\s+list/i,
      /packing\s+slip/i,
      /pack\s*list/i,
      /carton\s+(count|no|number)/i,
      /total\s+units?\s+shipped/i,
      /crate\s+code/i,
    ],
  },
  {
    type: "bill_of_lading",
    weight: 2,
    patterns: [
      /bill\s+of\s+lading/i,
      /\bB\/L\b/,
      /ocean\s+bill/i,
      /port\s+of\s+loading/i,
      /port\s+of\s+discharge/i,
      /freight\s+collect/i,
      /uniform\s+domestic\s+straight\s+bill/i,
      /shipper\s+per\b/i,
    ],
  },
  {
    type: "air_waybill",
    weight: 2,
    patterns: [/air\s+waybill/i, /\bAWB\b/, /flight\s+(no|number)/i],
  },
  {
    type: "certificate_of_origin",
    weight: 2,
    patterns: [/certificate\s+of\s+origin/i, /\bCOO\b/],
  },
  {
    type: "purchase_order",
    weight: 1,
    patterns: [/purchase\s+order/i, /\bP\.?\s*O\.?\s*(no|number|#)/i],
  },
];

const SPLITTABLE_TYPES = new Set<DocumentType>([
  "commercial_invoice",
  "packing_list",
  "bill_of_lading",
  "air_waybill",
  "certificate_of_origin",
]);

function isCoverOrFaxSheet(text: string) {
  return (
    /#\s*OF\s*PAGES/i.test(text) ||
    /\bPORT\s+OF\s+ARRIVAL\b/i.test(text) ||
    /\bFIRMS\s+CODE\b/i.test(text) ||
    /\bPAPS\s+SHIPMENT\b/i.test(text) ||
    /\bFAX\s*#/i.test(text)
  );
}

function scorePageText(text: string) {
  const scores: Partial<Record<DocumentType, number>> = {};
  for (const entry of TYPE_PATTERNS) {
    let score = 0;
    for (const pattern of entry.patterns) {
      if (pattern.test(text)) {
        score += entry.weight ?? 1;
      }
    }
    if (score > 0) {
      scores[entry.type] = score;
    }
  }
  return scores;
}

function topType(
  scores: Partial<Record<DocumentType, number>>,
): { type: DocumentType | "unknown"; score: number } {
  const ranked = Object.entries(scores).sort(
    (a, b) => (b[1] ?? 0) - (a[1] ?? 0),
  ) as Array<[DocumentType, number]>;
  if (ranked.length === 0) {
    return { type: "unknown", score: 0 };
  }
  const [type, score] = ranked[0]!;
  const second = ranked[1]?.[1] ?? 0;
  // Require a clear winner so weak "invoice" hits inside BOLs don't flip type.
  if (score < 2 || score === second) {
    return { type: "unknown", score };
  }
  return { type, score };
}

/**
 * Classify each page and group contiguous same-type pages into segments.
 * Splits only when 2+ distinct customs document types are confidently found.
 */
export function detectDocumentSegments(
  pages: Array<{ pageNumber: number; text: string }>,
): MultiDocumentPlan {
  const warnings: string[] = [];
  const pageSignals: PageTypeSignal[] = pages
    .slice()
    .sort((a, b) => a.pageNumber - b.pageNumber)
    .map((page) => {
      const scores = scorePageText(page.text ?? "");
      const top = topType(scores);
      return {
        pageNumber: page.pageNumber,
        detectedType: top.type,
        score: top.score,
        scores,
      };
    });

  // Fill unknown pages from nearest confident neighbor (skip fax/cover sheets).
  const resolved = pageSignals.map((signal, index) => ({
    ...signal,
    cover: isCoverOrFaxSheet(pages[index]?.text ?? ""),
  }));
  for (let i = 0; i < resolved.length; i += 1) {
    if (resolved[i]!.detectedType !== "unknown") continue;
    if (resolved[i]!.cover) continue;
    const prev = [...resolved.slice(0, i)]
      .reverse()
      .find((item) => item.detectedType !== "unknown");
    const next = resolved
      .slice(i + 1)
      .find((item) => item.detectedType !== "unknown");
    if (prev && next && prev.detectedType === next.detectedType) {
      resolved[i]!.detectedType = prev.detectedType;
      resolved[i]!.score = Math.min(prev.score, next.score);
    } else if (prev && !next) {
      resolved[i]!.detectedType = prev.detectedType;
      resolved[i]!.score = prev.score;
    } else if (next && !prev) {
      resolved[i]!.detectedType = next.detectedType;
      resolved[i]!.score = next.score;
    }
  }

  const segments: DocumentSegment[] = [];
  for (const signal of resolved) {
    if (signal.detectedType === "unknown") continue;
    if (!SPLITTABLE_TYPES.has(signal.detectedType)) continue;
    const last = segments[segments.length - 1];
    if (
      last &&
      last.documentType === signal.detectedType &&
      last.endPage + 1 === signal.pageNumber
    ) {
      last.endPage = signal.pageNumber;
      last.pageNumbers.push(signal.pageNumber);
      last.score = Math.max(last.score, signal.score);
      continue;
    }
    segments.push({
      documentType: signal.detectedType,
      startPage: signal.pageNumber,
      endPage: signal.pageNumber,
      pageNumbers: [signal.pageNumber],
      score: signal.score,
    });
  }

  // Attach leading cover/unknown pages to the first segment so fax covers
  // travel with the first real customs document.
  if (segments.length > 0) {
    const first = segments[0]!;
    for (const signal of resolved) {
      if (signal.pageNumber >= first.startPage) break;
      if (signal.detectedType !== "unknown" && !signal.cover) continue;
      first.startPage = Math.min(first.startPage, signal.pageNumber);
      if (!first.pageNumbers.includes(signal.pageNumber)) {
        first.pageNumbers.unshift(signal.pageNumber);
        first.pageNumbers.sort((a, b) => a - b);
      }
    }
  }

  const distinctTypes = new Set(segments.map((segment) => segment.documentType));
  const shouldSplit =
    segments.length >= 2 &&
    distinctTypes.size >= 2 &&
    segments.every((segment) => segment.score >= 2);

  if (segments.length >= 2 && !shouldSplit) {
    warnings.push(
      "Multiple document cues were found but confidence was too low to auto-split.",
    );
  }

  return {
    shouldSplit,
    segments: shouldSplit ? segments : [],
    pageSignals,
    warnings,
  };
}

export function segmentFilename(
  originalFilename: string,
  segment: DocumentSegment,
) {
  const base = originalFilename.replace(/\.pdf$/i, "");
  const suffix =
    segment.startPage === segment.endPage
      ? `p${segment.startPage}`
      : `p${segment.startPage}-${segment.endPage}`;
  const typeLabel = segment.documentType.replace(/_/g, "-");
  return `${base}__${typeLabel}__${suffix}.pdf`;
}
