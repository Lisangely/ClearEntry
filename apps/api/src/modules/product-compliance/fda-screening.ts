import {
  FDA_IMPORT_PROGRAM_URL,
  type FdaSuspectedCategory,
  type ProductComplianceEvidenceType,
} from "@clearentry/shared";

export interface FdaScreeningInput {
  description: string;
  productName?: string | null;
  technicalSpecs?: string | null;
  intendedUse?: string | null;
  htsCode?: string | null;
}

export interface FdaScreeningResult {
  shouldWarn: boolean;
  fingerprint: string;
  evidenceType: ProductComplianceEvidenceType;
  fdaCategory: FdaSuspectedCategory | null;
  explanation: string;
  missingInformation: string[];
  sourceReferences: string[];
  details: Record<string, unknown>;
}

const FDA_CATEGORY_RULES: Array<{
  category: FdaSuspectedCategory;
  fingerprint: string;
  pattern: RegExp;
  reason: string;
}> = [
  {
    category: "dietary_supplement",
    fingerprint: "supplement",
    pattern: /\b(vitamin|dietary\s+supplement|multivitamin|omega[-\s]?3)\b/i,
    reason:
      "Description suggests a dietary supplement / vitamin product that may fall under FDA import jurisdiction.",
  },
  {
    category: "drug",
    fingerprint: "drug",
    pattern:
      /\b(prescription|rx\b|antibiotic|otc\b|over[-\s]?the[-\s]?counter|medication|medicine|pharmaceutical|tablet|capsule)\b/i,
    reason:
      "Description suggests a human or veterinary drug / medicine that may require FDA import review.",
  },
  {
    category: "biologic_vaccine",
    fingerprint: "vaccine",
    pattern: /\b(vaccine|vaccines|biologic|biological\s+product)\b/i,
    reason:
      "Description suggests a vaccine or biological product that may be FDA-regulated.",
  },
  {
    category: "medical_device",
    fingerprint: "device",
    pattern:
      /\b(surgical\s+gloves?|surgical\s+forceps|tongue\s+depressors?|medical\s+devices?|diagnostic\s+devices?|syringes?|catheters?|bandage\s+for\s+wound)\b/i,
    reason:
      "Description suggests a medical device that may fall under FDA jurisdiction. Confirm intended use and device classification.",
  },
  {
    category: "cosmetic",
    fingerprint: "cosmetic",
    pattern:
      /\b(moisturizer|lipstick|shampoo|cosmetic|makeup|face\s+cream|perfume|cologne)\b/i,
    reason:
      "Description suggests a cosmetic product that may be FDA-regulated for import.",
  },
  {
    category: "radiation_emitting",
    fingerprint: "radiation",
    pattern:
      /\b(microwave\s+oven|x[-\s]?ray|laser\s+product|radiation[-\s]?emitting|ultrasound\s+imaging)\b/i,
    reason:
      "Description suggests a radiation-emitting electronic product that may require FDA import review.",
  },
  {
    category: "tobacco",
    fingerprint: "tobacco",
    pattern: /\b(cigarettes?|cigars?|tobacco|e[-\s]?cigarettes?|vape\s+products?|nicotine)\b/i,
    reason:
      "Description suggests a tobacco product that may fall under FDA tobacco import requirements.",
  },
  {
    category: "animal_feed",
    fingerprint: "animal_feed",
    pattern: /\b(animal\s+feed|pet\s+food|livestock\s+feed)\b/i,
    reason:
      "Description suggests animal feed / pet food that may involve FDA oversight.",
  },
  {
    category: "food_contact",
    fingerprint: "food_contact",
    pattern: /\b(food[-\s]?contact|food\s+grade\s+container|cutting\s+board\s+for\s+food)\b/i,
    reason:
      "Description suggests a food-contact article that may involve FDA requirements.",
  },
  {
    category: "food",
    fingerprint: "food",
    pattern:
      /\b(food|snack|beverage|juice|sauce|spice|ingredient|frozen\s+meal|candy|chocolate)\b/i,
    reason:
      "Description suggests a food or food ingredient that may fall under FDA import requirements. Confirm agency jurisdiction and prior-notice needs separately.",
  },
];

const USDA_PATTERNS: Array<{ pattern: RegExp; note: string }> = [
  {
    pattern: /\b(beef|pork|poultry|chicken|turkey|lamb|mutton|processed\s+egg|egg\s+product)\b/i,
    note: "Meat, poultry, or processed egg products may fall primarily under USDA FSIS rather than FDA-only requirements.",
  },
];

function combinedText(input: FdaScreeningInput) {
  return [input.description, input.productName, input.technicalSpecs, input.intendedUse]
    .filter(Boolean)
    .join(" \n ");
}

export function screenFdaJurisdiction(
  input: FdaScreeningInput,
): FdaScreeningResult {
  const text = combinedText(input);

  // Ordinary computer monitors are not assumed to be medical devices.
  if (
    /\b(computer\s+monitor|lcd\s+monitor|led\s+monitor|display\s+monitor)\b/i.test(
      text,
    ) &&
    !/\b(medical|diagnostic|x[-\s]?ray)\b/i.test(text)
  ) {
    // Still check radiation-emitting only if microwave/x-ray etc. — otherwise no FDA warn.
    if (!/\b(microwave|x[-\s]?ray|laser)\b/i.test(text)) {
      return {
        shouldWarn: false,
        fingerprint: "fda:none_monitor",
        evidenceType: "inferred",
        fdaCategory: null,
        explanation:
          "Ordinary computer monitor descriptions are not automatically treated as medical devices or FDA-regulated radiation products.",
        missingInformation: [],
        sourceReferences: [FDA_IMPORT_PROGRAM_URL],
        details: {},
      };
    }
  }

  if (/\bmonitor\s+(arm|mount|stand)\b/i.test(text)) {
    return {
      shouldWarn: false,
      fingerprint: "fda:none_monitor_arm",
      evidenceType: "inferred",
      fdaCategory: null,
      explanation:
        "Monitor arm / mount descriptions alone do not indicate FDA jurisdiction.",
      missingInformation: [],
      sourceReferences: [FDA_IMPORT_PROGRAM_URL],
      details: {},
    };
  }

  for (const usda of USDA_PATTERNS) {
    if (!usda.pattern.test(text)) continue;
    return {
      shouldWarn: true,
      fingerprint: "fda:usda_agency_review",
      evidenceType: "inferred",
      fdaCategory: "usda_agency_review",
      explanation: `${usda.note} Flagged for FDA/USDA agency review rather than an FDA-only determination. This is advisory — confirm the correct agency pathway.`,
      missingInformation: [
        "Confirm FDA vs USDA FSIS jurisdiction",
        "Required entry documentation for the applicable agency",
      ],
      sourceReferences: [FDA_IMPORT_PROGRAM_URL],
      details: { agencyReview: "FDA/USDA" },
    };
  }

  for (const rule of FDA_CATEGORY_RULES) {
    if (!rule.pattern.test(text)) continue;
    return {
      shouldWarn: true,
      fingerprint: `fda:${rule.fingerprint}`,
      evidenceType: "inferred",
      fdaCategory: rule.category,
      explanation: `${rule.reason} Check FDA import requirements; do not treat this as automatic FDA approval, registration, or prior-notice confirmation.`,
      missingInformation: [
        "Confirm intended use",
        "Confirm whether FDA import requirements apply",
        "Supporting FDA documentation if required",
      ],
      sourceReferences: [FDA_IMPORT_PROGRAM_URL],
      details: { suspectedCategory: rule.category },
    };
  }

  return {
    shouldWarn: false,
    fingerprint: "fda:none",
    evidenceType: "inferred",
    fdaCategory: null,
    explanation:
      "No FDA-regulated product category indicators were detected from the available description and attributes.",
    missingInformation: [],
    sourceReferences: [FDA_IMPORT_PROGRAM_URL],
    details: {},
  };
}
