import {
  inferMaterialFromDocumentText,
  type ProductClassificationAttributes,
} from "@clearentry/shared";

/**
 * Internal retrieval taxonomy — not official HTS chapters.
 * A product may map to multiple categories.
 */
export const PRODUCT_RESEARCH_CATEGORIES = [
  "protective_cases_and_covers",
  "electronic_devices",
  "electronic_accessories",
  "mechanical_components",
  "furniture_and_supports",
  "metal_articles",
  "plastic_articles",
  "textiles_and_apparel",
  "food_products",
  "medical_products",
  "industrial_equipment",
  "automotive_parts",
  "household_products",
  "containers_and_vessels",
  "kits_and_sets",
  "unknown",
] as const;

export type ProductResearchCategory =
  (typeof PRODUCT_RESEARCH_CATEGORIES)[number];

export type KeywordRole =
  | "core_noun"
  | "commercial_modifier"
  | "context_modifier"
  | "ambiguous"
  | "technical";

export interface ProductUnderstanding {
  rawDescription: string;
  mainProductType: string;
  primaryFunction: string;
  intendedUse: string | null;
  targetObject: string | null;
  explicitMaterial: string | null;
  inferredMaterialPossibilities: string[];
  technicalCharacteristics: string[];
  categories: ProductResearchCategory[];
  missingCriticalInformation: string[];
  ambiguities: string[];
  /** Facts taken only from user/document input. */
  explicitFacts: string[];
  /** Heuristic inferences — never treated as confirmed specifications. */
  inferredPossibilities: string[];
  /** Prefer these HTS chapter/heading digit prefixes during retrieval. */
  preferHeadingPrefixes: string[];
  /** Suppress these description/false-friend patterns during filtering. */
  avoidDescriptionTerms: string[];
  searchPhrases: string[];
  /** True when description indicates a kit/set/bundle whose contents are unknown. */
  isKitOrSet: boolean;
  /** Tokens that are marketing/commercial modifiers, not article identity. */
  commercialModifiers: string[];
  /** Contextual word-sense notes (e.g. starter≠starter motor). */
  keywordRoles: Array<{ token: string; role: KeywordRole; note: string }>;
  /**
   * When false, hierarchical identity scoring must not treat mainProductType
   * tokens as evidence of product identity (unknown / marketing-only labels).
   */
  identityTokensTrusted: boolean;
}

type AccessoryPattern = {
  articleTerms: string[];
  objectTerms: string[];
  mainProductType: string;
  primaryFunction: string;
  categories: ProductResearchCategory[];
  preferHeadingPrefixes: string[];
  avoidDescriptionTerms: string[];
  missing: string[];
};

const ACCESSORY_PATTERNS: AccessoryPattern[] = [
  {
    articleTerms: [
      "cover",
      "case",
      "protector",
      "sleeve",
      "shell",
      "skin",
      "folio",
      "pouch",
    ],
    objectTerms: [
      "tablet",
      "ipad",
      "phone",
      "smartphone",
      "laptop",
      "notebook",
      "kindle",
      "computer",
      "monitor",
      "keyboard",
      "camera",
    ],
    mainProductType: "Protective cover or case",
    primaryFunction: "Protecting or enclosing an electronic device",
    categories: ["protective_cases_and_covers", "plastic_articles"],
    preferHeadingPrefixes: ["3926", "4202"],
    avoidDescriptionTerms: [
      "writing and cover paper",
      "cover paper",
      "table cover",
      "table covers",
      "curtains",
      "drapes",
      "lavatory seats",
      "lavatory seat",
      "toilet seats",
      "toilet seat",
      "manhole",
      "catch basin",
      "shoe cover",
      "bootie",
      "braille",
      "fertilizer",
      "fertilisers",
      "file cover",
      "binders",
      "folders",
      "pacifier",
      "pacifiers",
      "bucket",
      "buckets",
      "pail",
      "pails",
      "gasket",
      "gaskets",
      "washer",
      "washers",
      "statuette",
      "ornamental",
      "rainwear",
      "baseball",
      "softball",
      "glove",
      "gloves",
      "mitt",
      "mitts",
      "apron",
      "aprons",
      "handle",
      "handles",
      "knob",
      "knobs",
      "office or school supplies",
      "articles of apparel",
      "clothing accessories",
      "floor coverings",
      "floor covering",
      "covering the ankle",
      "covering the knee",
      "surgical",
      "disposable",
      "spring type",
      "seamless",
    ],
    missing: [
      "material",
      "whether it is a fitted protective cover or a carrying case",
      "construction and principal function (protect in use vs transport)",
    ],
  },
  {
    articleTerms: ["arm", "mount", "bracket", "holder", "stand", "support"],
    objectTerms: [
      "monitor",
      "desk",
      "phone",
      "tablet",
      "laptop",
      "tv",
      "display",
      "car",
      "automotive",
    ],
    mainProductType: "Support, mount, arm, or holder",
    primaryFunction: "Supporting or positioning an object",
    categories: ["furniture_and_supports", "mechanical_components"],
    preferHeadingPrefixes: ["8302", "9403", "3926", "8473"],
    avoidDescriptionTerms: [
      "television",
      "reception apparatus",
      "automatic data processing machines",
      "cellular",
      "smartphones",
    ],
    missing: ["material", "intended mounting location", "adjustability"],
  },
  {
    articleTerms: ["holder", "mount", "bracket"],
    objectTerms: ["phone", "smartphone", "car", "auto"],
    mainProductType: "Phone holder or mount",
    primaryFunction: "Holding or mounting a phone",
    categories: ["automotive_parts", "mechanical_components"],
    preferHeadingPrefixes: ["8708", "8302", "3926"],
    avoidDescriptionTerms: ["cellular phones", "smartphones", "telephones"],
    missing: ["material", "vehicle vs desk use"],
  },
  {
    articleTerms: ["cover", "covers"],
    objectTerms: ["seat", "car", "auto", "vehicle"],
    mainProductType: "Seat cover",
    primaryFunction: "Covering a vehicle seat",
    categories: ["automotive_parts", "textiles_and_apparel"],
    preferHeadingPrefixes: ["8708", "6304", "3926"],
    avoidDescriptionTerms: ["seats for motor vehicles", "complete seat"],
    missing: ["material", "whether a fitted cover or complete seat"],
  },
  {
    articleTerms: ["cover", "covers", "housing", "guard"],
    objectTerms: ["motor", "electric"],
    mainProductType: "Motor cover or housing",
    primaryFunction: "Covering or enclosing a motor",
    categories: ["mechanical_components", "plastic_articles", "metal_articles"],
    preferHeadingPrefixes: ["8503", "3926", "7326"],
    avoidDescriptionTerms: ["electric motors of an output"],
    missing: ["material", "whether a complete motor or only a cover/part"],
  },
];

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9%./\-\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function singularize(token: string): string {
  if (token.endsWith("ss") || token.endsWith("us") || token === "glass") {
    return token;
  }
  if (token.length > 4 && token.endsWith("ies")) {
    return `${token.slice(0, -3)}y`;
  }
  if (token.length > 3 && token.endsWith("s")) {
    return token.slice(0, -1);
  }
  return token;
}

function tokensOf(value: string): string[] {
  return [
    ...new Set(
      normalize(value)
        .split(" ")
        .map(singularize)
        .filter((token) => token.length >= 2),
    ),
  ];
}

function includesAny(haystackTokens: Set<string>, terms: string[]): boolean {
  return terms.some((term) => {
    const parts = tokensOf(term);
    return parts.every((part) => haystackTokens.has(part));
  });
}

function detectAccessoryPattern(
  description: string,
): AccessoryPattern | null {
  const tokenSet = new Set(tokensOf(description));
  for (const pattern of ACCESSORY_PATTERNS) {
    const hasArticle = includesAny(tokenSet, pattern.articleTerms);
    const hasObject = includesAny(tokenSet, pattern.objectTerms);
    if (hasArticle && hasObject) return pattern;
  }
  return null;
}

function findTargetObject(
  description: string,
  pattern: AccessoryPattern | null,
): string | null {
  if (!pattern) return null;
  const tokenSet = new Set(tokensOf(description));
  for (const term of pattern.objectTerms) {
    if (includesAny(tokenSet, [term])) return term;
  }
  return null;
}

const KIT_SET_PHRASES = [
  "starter kit",
  "tool kit",
  "gift set",
  "educational kit",
  "science kit",
  "repair kit",
  "accessory bundle",
  "assortment",
  "combo pack",
  "starter set",
  "beginner kit",
  "intro kit",
] as const;

/** Engine/electrical sense of "starter" — requires supporting context. */
const STARTER_MOTOR_CONTEXT =
  /\b(motor|engine|ignition|electric|electrical|automotive|combustion|generator|solenoid)\b/i;

const ENGINE_STARTER_AVOID_TERMS = [
  "starter motors",
  "starter motor",
  "starting equipment",
  "electrical ignition",
  "ignition or starting",
  "dual purpose starter",
  "motor starters",
  "motor controllers",
  "starter-generators",
  "spark-ignition",
  "compression-ignition",
];

const MEDICAL_KIT_AVOID_TERMS = [
  "fungicide",
  "fungicidal",
  "clinical trial",
  "placebo",
  "placebos",
  "blinded clinical",
  "double-blinded",
];

function detectKitOrSet(description: string): {
  phrase: string;
  isStarterKitCommercial: boolean;
} | null {
  const text = normalize(description);
  for (const phrase of KIT_SET_PHRASES) {
    if (text.includes(phrase)) {
      return {
        phrase,
        isStarterKitCommercial:
          phrase.includes("starter") && !STARTER_MOTOR_CONTEXT.test(text),
      };
    }
  }
  const tokenSet = new Set(tokensOf(description));
  // Bare "set"/"bundle" are common in ordinary product names (e.g. lock pick set)
  // and must NOT force the unknown-kit path. Only explicit "kit" (or phrases above).
  if (tokenSet.has("kit") && !STARTER_MOTOR_CONTEXT.test(text)) {
    return {
      phrase: "kit",
      isStarterKitCommercial: tokenSet.has("starter"),
    };
  }
  return null;
}

function detectDirectProduct(description: string): {
  mainProductType: string;
  primaryFunction: string;
  categories: ProductResearchCategory[];
  preferHeadingPrefixes: string[];
  avoidDescriptionTerms: string[];
  missing: string[];
  identityTokensTrusted?: boolean;
  isKitOrSet?: boolean;
  commercialModifiers?: string[];
  keywordRoles?: Array<{ token: string; role: KeywordRole; note: string }>;
} | null {
  const text = normalize(description);
  const tokenSet = new Set(tokensOf(description));

  // Explicit electrical/motor starter — before commercial "starter kit" WSD.
  if (
    (tokenSet.has("starter") || text.includes("starting")) &&
    STARTER_MOTOR_CONTEXT.test(text) &&
    !/\bstarter\s+kit\b/.test(text)
  ) {
    return {
      mainProductType: "Electrical or motor starter / starting equipment",
      primaryFunction: "Starting or controlling an electric motor or engine",
      categories: ["industrial_equipment", "mechanical_components"],
      preferHeadingPrefixes: ["8511", "8536", "8535"],
      avoidDescriptionTerms: [
        "fungicide",
        "clinical trial",
        "placebo",
        "toys",
        "dolls",
      ],
      missing: ["voltage/current rating", "whether for IC engines vs electric motors"],
      identityTokensTrusted: true,
      isKitOrSet: false,
      keywordRoles: [
        {
          token: "starter",
          role: "technical",
          note: "Interpreted in motor/engine electrical sense because supporting technical context is present.",
        },
      ],
    };
  }

  if (tokenSet.has("keyboard")) {
    return {
      mainProductType: "Computer keyboard",
      primaryFunction: "Data input for a computer",
      categories: ["electronic_accessories"],
      preferHeadingPrefixes: ["8471", "8473"],
      avoidDescriptionTerms: ["musical", "piano", "accordion"],
      missing: ["wired vs wireless", "whether a complete unit"],
    };
  }
  if (
    (tokenSet.has("vacuum") || text.includes("thermos")) &&
    (tokenSet.has("bottle") ||
      tokenSet.has("flask") ||
      tokenSet.has("vessel") ||
      tokenSet.has("tumbler"))
  ) {
    return {
      mainProductType: "Vacuum insulated bottle or flask",
      primaryFunction: "Keeping liquids hot or cold",
      categories: ["containers_and_vessels", "household_products"],
      preferHeadingPrefixes: ["9617", "7020"],
      avoidDescriptionTerms: ["vacuum pump", "vacuum cleaner"],
      missing: ["capacity", "complete unit vs inner only"],
    };
  }
  if (tokenSet.has("shirt") || text.includes("t-shirt") || text.includes("tshirt")) {
    return {
      mainProductType: "T-shirt or similar apparel",
      primaryFunction: "Wearing as clothing",
      categories: ["textiles_and_apparel"],
      preferHeadingPrefixes: ["6109", "6105", "6106"],
      avoidDescriptionTerms: [],
      missing: ["knit vs woven", "gender/age if relevant"],
    };
  }
  if (tokenSet.has("glove") || tokenSet.has("gloves")) {
    return {
      mainProductType: "Gloves",
      primaryFunction: "Hand covering",
      categories: text.includes("medical") || text.includes("examination")
        ? ["medical_products"]
        : ["household_products", "textiles_and_apparel"],
      preferHeadingPrefixes: text.includes("medical") || text.includes("examination")
        ? ["4015", "3926"]
        : ["6116", "4203", "4015"],
      avoidDescriptionTerms: ["baseball", "softball"],
      missing: ["material", "medical vs general use"],
    };
  }
  if (tokenSet.has("pump")) {
    return {
      mainProductType: "Pump",
      primaryFunction: "Moving fluids or creating pressure/vacuum",
      categories: ["industrial_equipment", "mechanical_components"],
      preferHeadingPrefixes: ["8413", "8414"],
      avoidDescriptionTerms: [],
      missing: ["powerRating", "liquid vs vacuum/air", "intendedUse"],
    };
  }
  if (tokenSet.has("motor") && (tokenSet.has("electric") || text.includes("electric"))) {
    return {
      mainProductType: "Electric motor",
      primaryFunction: "Converting electrical energy to mechanical motion",
      categories: ["industrial_equipment", "mechanical_components"],
      preferHeadingPrefixes: ["8501"],
      avoidDescriptionTerms: [],
      missing: ["powerRating", "AC/DC", "whether a complete unit"],
    };
  }
  if (
    (tokenSet.has("storage") || tokenSet.has("container")) &&
    (tokenSet.has("plastic") || text.includes("plastic"))
  ) {
    return {
      mainProductType: "Plastic storage container",
      primaryFunction: "Storing or conveying goods",
      categories: ["plastic_articles", "containers_and_vessels", "household_products"],
      preferHeadingPrefixes: ["3923", "3924"],
      avoidDescriptionTerms: [],
      missing: ["capacity", "lid/closure", "intendedUse"],
    };
  }
  if (tokenSet.has("laptop") && tokenSet.has("stand")) {
    return {
      mainProductType: "Laptop stand",
      primaryFunction: "Supporting a laptop",
      categories: ["furniture_and_supports", "electronic_accessories"],
      preferHeadingPrefixes: ["9403", "8302", "8473"],
      avoidDescriptionTerms: ["automatic data processing machines"],
      missing: ["material", "adjustability"],
    };
  }

  // Stainless / steel kitchen utensils & kitchenware (not vacuum bottles).
  const kitchenArticle =
    tokenSet.has("kitchen") ||
    tokenSet.has("kitchenware") ||
    tokenSet.has("utensil") ||
    tokenSet.has("utensils") ||
    tokenSet.has("tableware") ||
    tokenSet.has("cookware");
  const stainlessOrSteel =
    tokenSet.has("stainless") ||
    text.includes("stainless steel") ||
    (tokenSet.has("steel") && kitchenArticle);
  if (kitchenArticle && stainlessOrSteel) {
    return {
      mainProductType: "Kitchen utensil or household article of metal",
      primaryFunction: "Food preparation, cooking, or table use",
      categories: ["household_products", "metal_articles"],
      preferHeadingPrefixes: ["7323", "8215", "8211", "8210"],
      avoidDescriptionTerms: [
        "tableware and kitchenware of plastics",
        "of plastics",
        "vacuum flask",
        "vacuum vessel",
        "ingots",
        "bars and rods of stainless steel",
      ],
      missing: ["exact article form (fork, spoon, pan, etc.)", "coated vs uncoated"],
      identityTokensTrusted: true,
      keywordRoles: [
        {
          token: "stainless",
          role: "technical",
          note: "Material cue for base-metal kitchen/household articles.",
        },
        {
          token: "kitchen",
          role: "core_noun",
          note: "Use context for household/kitchen articles, not industrial steel shapes.",
        },
      ],
    };
  }

  // Decorative / LED lighting — do not treat bare "light" as product identity alone.
  const lightingNoun =
    tokenSet.has("lamp") ||
    tokenSet.has("lighting") ||
    tokenSet.has("luminaire") ||
    tokenSet.has("fixture") ||
    (tokenSet.has("light") &&
      (tokenSet.has("decorative") ||
        tokenSet.has("led") ||
        tokenSet.has("string") ||
        tokenSet.has("fairy") ||
        tokenSet.has("desk") ||
        tokenSet.has("table")));
  if (lightingNoun) {
    return {
      mainProductType: "Lighting fitting, lamp, or decorative light",
      primaryFunction: "Illumination or decorative lighting",
      categories: ["household_products", "electronic_accessories"],
      preferHeadingPrefixes: ["9405", "8539", "8541"],
      avoidDescriptionTerms: [
        "light oils",
        "lighthouse",
        "cigarette lighters",
        "lighter fluid",
        "traffic control",
        "signaling",
        "photocathode",
      ],
      missing: [
        "whether LED vs filament/discharge",
        "indoor decorative vs general luminaire",
        "complete fitting vs bulb/module only",
      ],
      identityTokensTrusted: true,
      keywordRoles: [
        {
          token: "light",
          role: "core_noun",
          note: "Interpreted as illumination/lighting because decorative/LED/fixture context is present.",
        },
      ],
    };
  }

  return null;
}

/**
 * Structured product interpretation for HTS retrieval.
 * Distinguishes the imported article from the object it serves.
 * Does not invent materials or technical specs that are not provided.
 */
export function understandProduct(input: {
  description: string;
  attributes?: ProductClassificationAttributes;
}): ProductUnderstanding {
  const description = input.description.trim();
  const attributes = input.attributes ?? {};
  const explicitFacts: string[] = [];
  const inferredPossibilities: string[] = [];
  const missingCriticalInformation: string[] = [];
  const ambiguities: string[] = [];
  const technicalCharacteristics: string[] = [];

  if (attributes.productType?.trim()) {
    explicitFacts.push(`productType=${attributes.productType.trim()}`);
  }
  if (attributes.technicalSpecs?.trim()) {
    explicitFacts.push(`technicalSpecs=${attributes.technicalSpecs.trim()}`);
    technicalCharacteristics.push(attributes.technicalSpecs.trim());
  }
  if (attributes.weight?.trim()) {
    explicitFacts.push(`weight=${attributes.weight.trim()}`);
    technicalCharacteristics.push(`weight ${attributes.weight.trim()}`);
  }
  if (attributes.powerRating?.trim()) {
    explicitFacts.push(`powerRating=${attributes.powerRating.trim()}`);
    technicalCharacteristics.push(attributes.powerRating.trim());
  }
  if (attributes.capacityRaw?.trim() || attributes.capacityLiters != null) {
    explicitFacts.push(
      `capacity=${attributes.capacityRaw ?? `${attributes.capacityLiters} L`}`,
    );
  }
  if (attributes.intendedUse?.trim()) {
    explicitFacts.push(`intendedUse=${attributes.intendedUse.trim()}`);
  }

  const explicitMaterial =
    attributes.material?.trim() ||
    attributes.composition?.trim() ||
    inferMaterialFromDocumentText(
      [description, attributes.technicalSpecs, attributes.productType]
        .filter(Boolean)
        .join(" "),
    );

  if (attributes.material?.trim() || attributes.composition?.trim()) {
    explicitFacts.push(`material=${explicitMaterial}`);
  } else if (explicitMaterial) {
    inferredPossibilities.push(
      `material phrase present in description text: ${explicitMaterial}`,
    );
  }

  const accessory = detectAccessoryPattern(description);
  const kit = accessory ? null : detectKitOrSet(description);
  const direct = accessory || kit ? null : detectDirectProduct(description);
  // Motor starter may still be detected even when "kit" is absent.
  const directOverride =
    !accessory && !kit ? null : detectDirectProduct(description);
  const resolvedDirect =
    direct ??
    (directOverride?.categories.includes("industrial_equipment")
      ? directOverride
      : null);
  const targetObject = findTargetObject(description, accessory);

  let mainProductType = "Unspecified article";
  let primaryFunction = "Unknown — needs reviewer confirmation";
  let categories: ProductResearchCategory[] = ["unknown"];
  let preferHeadingPrefixes: string[] = [];
  let avoidDescriptionTerms: string[] = [];
  let isKitOrSet = false;
  let commercialModifiers: string[] = [];
  let keywordRoles: Array<{ token: string; role: KeywordRole; note: string }> =
    [];
  let identityTokensTrusted = false;

  if (accessory) {
    mainProductType = accessory.mainProductType;
    primaryFunction = accessory.primaryFunction;
    categories = [...accessory.categories];
    preferHeadingPrefixes = [...accessory.preferHeadingPrefixes];
    avoidDescriptionTerms = [...accessory.avoidDescriptionTerms];
    missingCriticalInformation.push(...accessory.missing);
    identityTokensTrusted = true;
    inferredPossibilities.push(
      `Interpreted as accessory/cover/support pattern; target object may be "${targetObject ?? "unknown"}" but is not the imported article.`,
    );
    ambiguities.push(
      "Confirm whether the article is a fitted protective cover, carrying case, mount, or another construction.",
    );
  } else if (resolvedDirect) {
    mainProductType = resolvedDirect.mainProductType;
    primaryFunction = resolvedDirect.primaryFunction;
    categories = [...resolvedDirect.categories];
    preferHeadingPrefixes = [...resolvedDirect.preferHeadingPrefixes];
    avoidDescriptionTerms = [...resolvedDirect.avoidDescriptionTerms];
    missingCriticalInformation.push(...resolvedDirect.missing);
    identityTokensTrusted = resolvedDirect.identityTokensTrusted !== false;
    isKitOrSet = Boolean(resolvedDirect.isKitOrSet);
    commercialModifiers = [...(resolvedDirect.commercialModifiers ?? [])];
    keywordRoles = [...(resolvedDirect.keywordRoles ?? [])];
  } else if (kit) {
    isKitOrSet = true;
    identityTokensTrusted = false;
    categories = ["kits_and_sets", "unknown"];
    mainProductType =
      "Unknown kit/set associated with themed or introductory activities (contents not specified)";
    primaryFunction = "Unknown — kit contents and purpose are not stated";
    commercialModifiers.push(
      ...(kit.isStarterKitCommercial ? ["starter"] : []),
      "kit",
    );
    if (kit.phrase.includes("set") || kit.phrase === "set") {
      commercialModifiers.push("set");
    }
    keywordRoles.push({
      token: "kit",
      role: "ambiguous",
      note: "Indicates a grouping or set; does not establish a tariff category by itself.",
    });
    if (kit.isStarterKitCommercial) {
      keywordRoles.push({
        token: "starter",
        role: "commercial_modifier",
        note: '"Starter" is a commercial beginner/introductory modifier; not evidence of engine ignition or starter motors.',
      });
      ambiguities.push(
        'Ambiguous term "starter": commercial starter kit sense, not starter motor / ignition equipment.',
      );
      avoidDescriptionTerms.push(...ENGINE_STARTER_AVOID_TERMS);
    }
    // Thematic modifiers (e.g. astronaut) are context, not proven aerospace goods.
    const themeTokens = tokensOf(description).filter(
      (token) =>
        !["kit", "set", "starter", "gift", "combo", "pack", "bundle"].includes(
          token,
        ),
    );
    for (const token of themeTokens) {
      keywordRoles.push({
        token,
        role: "context_modifier",
        note: `"${token}" is a contextual/marketing modifier; not proof of a specific tariff article.`,
      });
    }
    avoidDescriptionTerms.push(...MEDICAL_KIT_AVOID_TERMS);
    ambiguities.push(
      `Description matches kit/set pattern ("${kit.phrase}") but contents, materials, and principal function are unknown.`,
    );
    inferredPossibilities.push(
      "Possible interpretations requiring clarification include toy/activity kit, costume-related set, educational/science kit, or another retail assortment — none confirmed.",
    );
    missingCriticalInformation.push(
      "list of included items",
      "whether primarily a toy, costume, science activity, or another product type",
      "primary purpose of the kit",
      "materials of the main components",
      "whether sold as one retail set",
    );
  } else {
    const tokens = tokensOf(description);
    // Do NOT promote raw marketing tokens to trusted product identity.
    mainProductType = "Unspecified article";
    primaryFunction = attributes.intendedUse?.trim() || primaryFunction;
    identityTokensTrusted = false;
    keywordRoles = tokens.map((token) => ({
      token,
      role: "ambiguous" as const,
      note: "Token retained for retrieval only; not treated as confirmed product identity.",
    }));
    ambiguities.push(
      "Product type could not be mapped to a controlled research pattern; unknown/ambiguous description — retrieval tokens alone must not force recommendations.",
    );
    missingCriticalInformation.push(
      "Clearer product type",
      "material",
      "intended use / function",
    );
  }

  if (explicitMaterial) {
    if (/plastic|polymer|pvc|abs|silicone/.test(explicitMaterial.toLowerCase())) {
      if (!categories.includes("plastic_articles")) {
        categories.push("plastic_articles");
      }
    }
    if (/steel|iron|aluminum|aluminium|metal|brass|copper/.test(explicitMaterial.toLowerCase())) {
      if (!categories.includes("metal_articles")) {
        categories.push("metal_articles");
      }
    }
    if (/cotton|textile|fabric|polyester|nylon/.test(explicitMaterial.toLowerCase())) {
      if (!categories.includes("textiles_and_apparel")) {
        categories.push("textiles_and_apparel");
      }
    }
  } else if (!missingCriticalInformation.includes("material")) {
    missingCriticalInformation.push("material");
  }

  const intendedUse = attributes.intendedUse?.trim() || null;
  if (!intendedUse && accessory) {
    // keep pattern missing list
  } else if (!intendedUse && !missingCriticalInformation.includes("intended use / function")) {
    // already covered in generic branch when needed
  }

  const inferredMaterialPossibilities: string[] = [];
  if (!explicitMaterial && accessory) {
    inferredMaterialPossibilities.push(
      "plastic",
      "textile",
      "leather or composition leather",
    );
    inferredPossibilities.push(
      "Material is unknown; plastic (ch. 39) and cases of heading 4202 are common research paths for device covers — not confirmed facts.",
    );
  }

  const searchPhrases = [
    mainProductType,
    description,
    attributes.productType,
    attributes.technicalSpecs,
    explicitMaterial,
    intendedUse,
  ]
    .filter((value): value is string => Boolean(value?.trim()))
    .map((value) => value.trim());

  // Deduplicate missing list
  const missing = [...new Set(missingCriticalInformation.map((item) => item.trim()).filter(Boolean))];

  return {
    rawDescription: description,
    mainProductType,
    primaryFunction,
    intendedUse,
    targetObject,
    explicitMaterial: explicitMaterial?.trim() || null,
    inferredMaterialPossibilities,
    technicalCharacteristics,
    categories: [...new Set(categories)],
    missingCriticalInformation: missing,
    ambiguities,
    explicitFacts,
    inferredPossibilities,
    preferHeadingPrefixes: [...new Set(preferHeadingPrefixes)],
    avoidDescriptionTerms: [...new Set(avoidDescriptionTerms)],
    searchPhrases: [...new Set(searchPhrases)],
    isKitOrSet,
    commercialModifiers: [...new Set(commercialModifiers)],
    keywordRoles,
    identityTokensTrusted,
  };
}
