import type {
  DocumentDetectionMethod,
  DocumentType,
} from "@clearentry/shared";

export interface DocumentTypeDetection {
  detectedType: DocumentType | "unknown";
  confidence: number | null;
  method: DocumentDetectionMethod;
  warnings: string[];
  requiresUserConfirmation: boolean;
}

const TYPE_PATTERNS: Array<{
  type: DocumentType;
  patterns: RegExp[];
}> = [
  {
    type: "commercial_invoice",
    patterns: [
      /commercial\s+invoice/i,
      /\binvoice\s*(no|number|#)/i,
      /\binvoice\b/i,
    ],
  },
  {
    type: "packing_list",
    patterns: [
      /packing\s+list/i,
      /pack\s*list/i,
      /carton\s+(count|no|number)/i,
    ],
  },
  {
    type: "customs_product_list",
    patterns: [
      /ext\.?\s*bid\s*us/i,
      /rcvd\.?\s*qty/i,
      /tariff\s+code/i,
      /customs\s+product\s+(list|schedule)/i,
      /product\s+schedule/i,
      /liquidation/i,
    ],
  },
  {
    type: "bill_of_lading",
    patterns: [
      /bill\s+of\s+lading/i,
      /\bB\/L\b/,
      /ocean\s+bill/i,
      /port\s+of\s+loading/i,
    ],
  },
  {
    type: "air_waybill",
    patterns: [/air\s+waybill/i, /\bAWB\b/, /flight\s+(no|number)/i],
  },
  {
    type: "certificate_of_origin",
    patterns: [/certificate\s+of\s+origin/i, /\bCOO\b/],
  },
  {
    type: "purchase_order",
    patterns: [/purchase\s+order/i, /\bP\.?\s*O\.?\s*(no|number|#)/i],
  },
];

function scoreText(text: string) {
  const scores = new Map<DocumentType, number>();
  for (const entry of TYPE_PATTERNS) {
    let score = 0;
    for (const pattern of entry.patterns) {
      if (pattern.test(text)) {
        score += 1;
      }
    }
    if (score > 0) {
      scores.set(entry.type, score);
    }
  }
  return scores;
}

function scoreFilename(filename: string) {
  const lower = filename.toLowerCase();
  if (
    lower.includes("liquidation") ||
    lower.includes("customs_product") ||
    lower.includes("product_schedule") ||
    lower.includes("product-schedule")
  ) {
    return "customs_product_list" as const;
  }
  if (lower.includes("packing") || lower.includes("packlist")) {
    return "packing_list" as const;
  }
  if (lower.includes("invoice") || lower.includes("inv_")) {
    return "commercial_invoice" as const;
  }
  if (lower.includes("bol") || lower.includes("billoflading") || lower.includes("bl_")) {
    return "bill_of_lading" as const;
  }
  if (lower.includes("awb") || lower.includes("airway")) {
    return "air_waybill" as const;
  }
  if (lower.includes("coo") || lower.includes("origin")) {
    return "certificate_of_origin" as const;
  }
  if (lower.includes("purchase") || lower.includes("po_")) {
    return "purchase_order" as const;
  }
  return null;
}

/**
 * Heuristic document-type detection from filename + extractable text.
 * Low confidence results require user confirmation.
 */
export function detectDocumentType(input: {
  originalFilename: string;
  userSelectedType?: DocumentType | null;
  text?: string | null;
}): DocumentTypeDetection {
  const warnings: string[] = [];

  if (input.userSelectedType && input.userSelectedType !== "other") {
    return {
      detectedType: input.userSelectedType,
      confidence: 1,
      method: "user_selected",
      warnings,
      requiresUserConfirmation: false,
    };
  }

  const text = (input.text ?? "").trim();
  if (text) {
    const scores = scoreText(text);
    const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
    if (ranked.length > 0) {
      const [topType, topScore] = ranked[0]!;
      const second = ranked[1]?.[1] ?? 0;
      const confidence = Math.min(0.95, 0.45 + topScore * 0.2);
      const ambiguous = topScore === second || confidence < 0.65;
      if (ambiguous) {
        warnings.push(
          "Document type detection confidence is low. Please confirm the document category.",
        );
      }
      return {
        detectedType: topType,
        confidence,
        method: "text_heuristic",
        warnings,
        requiresUserConfirmation: ambiguous,
      };
    }
  }

  const fromName = scoreFilename(input.originalFilename);
  if (fromName) {
    warnings.push(
      "Document type inferred from filename. Confirm before AI scanning.",
    );
    return {
      detectedType: fromName,
      confidence: 0.55,
      method: "filename_heuristic",
      warnings,
      requiresUserConfirmation: true,
    };
  }

  warnings.push(
    "Unable to determine document type automatically. Please select a category.",
  );
  return {
    detectedType: "unknown",
    confidence: null,
    method: "unknown",
    warnings,
    requiresUserConfirmation: true,
  };
}
