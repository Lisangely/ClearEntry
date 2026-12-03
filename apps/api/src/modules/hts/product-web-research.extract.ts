import type {
  ProductFactConfidence,
  ProductWebMatchLevel,
  ProductWebResearchFact,
  ProductWebResearchInterpretation,
  ProductWebResearchSource,
} from "@clearentry/shared";
import type { BraveWebResult } from "./brave-search.client";

export type ResearchQueryIdentity = {
  productName: string | null;
  description: string | null;
  sku: string | null;
  manufacturer: string | null;
  brand: string | null;
  modelNumber: string | null;
};

const RETAILER_HOST_HINTS = [
  "amazon.",
  "walmart.",
  "target.",
  "bestbuy.",
  "homedepot.",
  "lowes.",
  "ebay.",
  "etsy.",
  "wayfair.",
  "costco.",
  "bhphotovideo.",
  "newegg.",
];

const MANUFACTURER_HOST_HINTS = [
  "official",
  "manufacturer",
  "product",
  "catalog",
  "shop.",
  "store.",
];

/** Phrase cues observed in snippets — never invent kit contents or specs. */
const TYPE_CUES: Array<{
  pattern: RegExp;
  productType: string;
  primaryFunction: string;
  intendedUse: string;
  productCategory: string;
  confidence: ProductFactConfidence;
}> = [
  {
    pattern:
      /\b(science\s+kit|stem\s+kit|educational\s+kit|learning\s+kit|activity\s+kit|experiment\s+kit)\b/i,
    productType: "Educational / science activity kit",
    primaryFunction: "Hands-on educational or science activity",
    intendedUse: "Educational play or learning activity",
    productCategory: "kits_and_sets",
    confidence: "observed_in_source",
  },
  {
    pattern: /\b(toy|toys|play\s+set|playset|children'?s?\s+toy)\b/i,
    productType: "Toy or play set",
    primaryFunction: "Children's play",
    intendedUse: "Toy / recreational play",
    productCategory: "kits_and_sets",
    confidence: "observed_in_source",
  },
  {
    pattern: /\b(costume|dress[\s-]?up|cosplay|outfit\s+set)\b/i,
    productType: "Costume or dress-up set",
    primaryFunction: "Dress-up / costume wear",
    intendedUse: "Costume or role-play apparel set",
    productCategory: "textiles_and_apparel",
    confidence: "observed_in_source",
  },
  {
    pattern:
      /\b(tablet\s+cover|tablet\s+case|ipad\s+cover|ipad\s+case|protective\s+cover|protective\s+case)\b/i,
    productType: "Protective tablet cover or case",
    primaryFunction: "Protecting or enclosing a tablet",
    intendedUse: "Protective accessory for a tablet device",
    productCategory: "protective_cases_and_covers",
    confidence: "observed_in_source",
  },
  {
    pattern:
      /\b(monitor\s+arm|monitor\s+mount|desk\s+mount|monitor\s+stand|display\s+arm)\b/i,
    productType: "Monitor arm / desk mount",
    primaryFunction: "Supporting or positioning a monitor",
    intendedUse: "Desk or workstation monitor support",
    productCategory: "furniture_and_supports",
    confidence: "observed_in_source",
  },
  {
    pattern: /\b(starter\s+motor|engine\s+starter|automotive\s+starter)\b/i,
    productType: "Automotive starter motor",
    primaryFunction: "Starting an internal combustion engine",
    intendedUse: "Automotive electrical starting component",
    productCategory: "automotive_parts",
    confidence: "observed_in_source",
  },
];

const MATERIAL_PHRASES = [
  "stainless steel",
  "aluminum",
  "aluminium",
  "plastic",
  "polycarbonate",
  "polyurethane",
  "silicone",
  "rubber",
  "leather",
  "nylon",
  "polyester",
  "cotton",
  "steel",
  "iron",
  "wood",
  "glass",
  "fabric",
  "foam",
  "abs",
  "tpu",
  "tpe",
] as const;

function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(text: string) {
  return normalize(text)
    .split(" ")
    .filter((token) => token.length > 1);
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function scoreMatchLevel(
  result: BraveWebResult,
  identity: ResearchQueryIdentity,
): { level: ProductWebMatchLevel; explanation: string } {
  const hay = normalize(`${result.title} ${result.description} ${result.url}`);
  const name = identity.productName?.trim() || "";
  const sku = identity.sku?.trim() || "";
  const model = identity.modelNumber?.trim() || "";
  const brand = (identity.brand || identity.manufacturer || "").trim();

  if (sku && hay.includes(normalize(sku))) {
    return {
      level: "exact_product_match",
      explanation: "SKU/part identifier appears in the result.",
    };
  }
  if (model && hay.includes(normalize(model))) {
    return {
      level: "exact_product_match",
      explanation: "Model number appears in the result.",
    };
  }

  const nameNorm = normalize(name);
  const nameHit = nameNorm.length >= 4 && hay.includes(nameNorm);
  const brandHit = brand && hay.includes(normalize(brand));
  const host = hostOf(result.url);
  const retailer = RETAILER_HOST_HINTS.some((hint) => host.includes(hint));
  const manufacturerLike =
    Boolean(brandHit) ||
    MANUFACTURER_HOST_HINTS.some((hint) => host.includes(hint));

  if (nameHit && (brandHit || manufacturerLike)) {
    return {
      level: "exact_product_match",
      explanation:
        "Product name and brand/manufacturer signals appear together.",
    };
  }
  if (nameHit && retailer) {
    return {
      level: "likely_same_product",
      explanation:
        "Product name appears on a retailer listing; exact SKU not confirmed.",
    };
  }
  if (nameHit) {
    return {
      level: "likely_same_product",
      explanation:
        "Product name appears in title/snippet; identity not fully verified.",
    };
  }

  const nameTokens = tokens(name).filter((t) => t.length > 3);
  const overlap =
    nameTokens.length === 0
      ? 0
      : nameTokens.filter((token) => hay.includes(token)).length /
        nameTokens.length;
  if (overlap >= 0.5) {
    return {
      level: "similar_name_only",
      explanation:
        "Partial name overlap only — may be a differently configured or unrelated item.",
    };
  }

  return {
    level: "unrelated_or_unclear",
    explanation:
      "Result does not clearly refer to the same product; treat as background only.",
  };
}

function pushFact(
  facts: ProductWebResearchFact[],
  input: {
    key: string;
    label: string;
    value: string;
    confidence: ProductFactConfidence;
    sourceUrls: string[];
    notes?: string | null;
  },
) {
  const value = input.value.trim();
  if (!value) return;
  if (
    facts.some(
      (fact) =>
        fact.key === input.key &&
        normalize(fact.value) === normalize(value),
    )
  ) {
    return;
  }
  facts.push({
    key: input.key,
    label: input.label,
    value,
    confidence: input.confidence,
    sourceUrls: [...new Set(input.sourceUrls)].slice(0, 8),
    notes: input.notes ?? null,
  });
}

/**
 * Snippet-only extraction. Never invents materials, kit contents, or specs
 * that are not evidenced in returned search snippets/titles.
 */
export function interpretProductWebResearch(input: {
  identity: ResearchQueryIdentity;
  results: BraveWebResult[];
}): {
  sources: ProductWebResearchSource[];
  interpretation: ProductWebResearchInterpretation;
} {
  const sources: ProductWebResearchSource[] = input.results.map((result) => {
    const match = scoreMatchLevel(result, input.identity);
    return {
      title: result.title,
      url: result.url,
      snippet: result.description,
      matchLevel: match.level,
      matchExplanation: match.explanation,
    };
  });

  const preferred = sources.filter(
    (source) =>
      source.matchLevel === "exact_product_match" ||
      source.matchLevel === "likely_same_product",
  );
  const working =
    preferred.length > 0
      ? preferred
      : sources.filter((source) => source.matchLevel !== "unrelated_or_unclear");

  const facts: ProductWebResearchFact[] = [];
  const caveats: string[] = [
    "Findings are derived from search snippets only; pages were not fetched.",
    "User confirmation is required before using these facts for HTS matching.",
    "Internet search never auto-approves an HTS code.",
  ];

  if (preferred.length === 0) {
    caveats.push(
      "No exact or likely product match was found; interpretation remains uncertain.",
    );
  }

  let productType: string | null = null;
  let primaryFunction: string | null = null;
  let intendedUse: string | null = null;
  let material: string | null = null;
  let components: string | null = null;
  let technicalCharacteristics: string | null = null;
  let productCategory: string | null = null;

  for (const source of working) {
    const blob = `${source.title} ${source.snippet}`;
    for (const cue of TYPE_CUES) {
      if (!cue.pattern.test(blob)) continue;
      if (!productType) {
        productType = cue.productType;
        primaryFunction = cue.primaryFunction;
        intendedUse = cue.intendedUse;
        productCategory = cue.productCategory;
        pushFact(facts, {
          key: "productType",
          label: "Product Type",
          value: cue.productType,
          confidence: cue.confidence,
          sourceUrls: [source.url],
        });
        pushFact(facts, {
          key: "primaryFunction",
          label: "Primary Function",
          value: cue.primaryFunction,
          confidence: cue.confidence,
          sourceUrls: [source.url],
        });
        pushFact(facts, {
          key: "intendedUse",
          label: "Intended Use",
          value: cue.intendedUse,
          confidence: cue.confidence,
          sourceUrls: [source.url],
        });
        pushFact(facts, {
          key: "productCategory",
          label: "Product Category",
          value: cue.productCategory,
          confidence: "inferred_from_source",
          sourceUrls: [source.url],
          notes: "Internal research category — not an official HTS chapter.",
        });
      }
      break;
    }

    for (const phrase of MATERIAL_PHRASES) {
      const re = new RegExp(`\\b${phrase.replace(/\s+/g, "\\s+")}\\b`, "i");
      if (!re.test(blob)) continue;
      const labeled =
        phrase === "abs" || phrase === "tpu" || phrase === "tpe"
          ? phrase.toUpperCase()
          : phrase;
      if (!material) material = labeled;
      pushFact(facts, {
        key: "material",
        label: "Material",
        value: labeled,
        confidence: "observed_in_source",
        sourceUrls: [source.url],
      });
    }

    const includesMatch = blob.match(
      /\b(?:includes?|contains?|kit\s+includes?|what'?s?\s+in(?:cluded)?)\s*[:\-–]?\s*([^.!?]{8,160})/i,
    );
    if (includesMatch?.[1]) {
      const value = includesMatch[1].trim();
      if (!components) components = value;
      pushFact(facts, {
        key: "components",
        label: "Components",
        value,
        confidence: "observed_in_source",
        sourceUrls: [source.url],
        notes: "Copied from snippet wording only — verify before relying on it.",
      });
    }

    const techMatch = blob.match(
      /\b(\d+(?:\.\d+)?\s?(?:inch|in|mm|cm|kg|g|lb|oz|v|w|mhz|ghz|usb[-\s]?c?))\b/i,
    );
    if (techMatch?.[1]) {
      const value = techMatch[1].trim();
      if (!technicalCharacteristics) technicalCharacteristics = value;
      pushFact(facts, {
        key: "technicalCharacteristics",
        label: "Technical Characteristics",
        value,
        confidence: "observed_in_source",
        sourceUrls: [source.url],
      });
    }
  }

  // Ambiguous commercial names without supporting type cues stay unknown.
  const name = input.identity.productName || input.identity.description || "";
  if (!productType && /\bstarter\s+kit\b/i.test(name)) {
    caveats.push(
      "Name contains “starter kit” but sources did not confirm whether it is a toy, science kit, costume, or another article. Do not assume category.",
    );
    pushFact(facts, {
      key: "productType",
      label: "Product Type",
      value: "Unconfirmed kit / set (category unknown)",
      confidence: "uncertain",
      sourceUrls: working.slice(0, 3).map((s) => s.url),
      notes:
        "Ambiguous commercial naming — reject automotive starter-motor assumptions without evidence.",
    });
    productType = "Unconfirmed kit / set (category unknown)";
    productCategory = "kits_and_sets";
  }

  if (!material) {
    caveats.push("No material statement was observed in search snippets.");
  }
  if (!components) {
    caveats.push(
      "Kit/set contents were not observed in snippets; do not invent components.",
    );
  }

  return {
    sources,
    interpretation: {
      productType,
      primaryFunction,
      intendedUse,
      material,
      components,
      technicalCharacteristics,
      productCategory,
      facts,
      caveats,
    },
  };
}

export function buildProductWebResearchQuery(
  identity: ResearchQueryIdentity,
): string {
  const parts: string[] = [];
  const push = (value: string | null | undefined) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    if (parts.some((part) => normalize(part) === normalize(trimmed))) return;
    parts.push(trimmed);
  };
  push(identity.productName);
  push(identity.brand);
  push(identity.manufacturer);
  push(identity.modelNumber);
  push(identity.sku);
  // Keep description short — identifying only, no shipment/customer PII.
  if (identity.description) {
    push(identity.description.slice(0, 180));
  }
  return parts.join(" ").trim();
}
