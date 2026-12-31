import type {
  HtsCandidateLabel,
  HtsClassificationQuestion,
  ProductClassificationAttributes,
} from "@clearentry/shared";
import { scoreClientHtsHintBoost } from "./client-hts-references";
import {
  understandProduct,
  type ProductUnderstanding,
} from "./product-understanding";

const STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "or",
  "the",
  "of",
  "for",
  "to",
  "in",
  "on",
  "with",
  "other",
  "others",
  "including",
  "parts",
  "thereof",
  "whether",
  "not",
  "from",
  "by",
  "as",
  "at",
  "into",
  "than",
  "such",
  "any",
  "all",
]);

/** Low-discriminative tokens — never sufficient alone for a strong match. */
const AMBIGUOUS_TOKENS = new Set([
  "cover",
  "case",
  "set",
  "kit",
  "ring",
  "frame",
  "tablet",
  "paper",
  "article",
  "articles",
  "product",
  "products",
  "type",
  "general",
  "special",
  "part",
  "parts",
  "unit",
  "item",
  "goods",
  "material",
  "form",
  "forms",
  "package",
  "packages",
  "accessory",
  "accessories",
  "component",
  "components",
  "equipment",
  "other",
]);

/** Controlled synonym groups — research aids, not legal equivalence. */
export const HTS_SYNONYM_GROUPS: string[][] = [
  ["vacuum", "insulated"],
  ["flask", "bottle", "vessel", "thermos"],
  ["stainless", "steel"],
  ["cotton", "textile"],
  ["keyboard", "keyboards"],
  ["monitor", "display", "screen"],
  ["hoodie", "sweatshirt", "pullover"],
  ["cap", "hat", "headgear"],
  ["motor", "motors", "electric motor"],
  ["pump", "pumps"],
  ["toy", "toys", "game", "games"],
  ["kit", "kits", "set", "sets"],
  ["protector", "protective", "protection"],
  ["sleeve", "sheath"],
  ["cover", "covering"],
];

export interface HtsIndexRow {
  id: string;
  htsCode: string;
  normalizedCode: string;
  parentCode: string | null;
  description: string;
  descriptionLower: string;
  classificationLevel: string;
  generalRate: string | null;
  specialRate: string | null;
  tokens: Set<string>;
}

export interface ScoredHtsCandidate {
  row: HtsIndexRow;
  searchRelevanceScore: number;
  candidateLabel: HtsCandidateLabel;
  matchingAttributes: string[];
  missingAttributes: string[];
  conflictFlags: string[];
  recommendationReason: string;
  hierarchicalDescription: string;
}

function singularize(token: string): string {
  if (
    token.endsWith("ss") ||
    token.endsWith("us") ||
    token === "thermos" ||
    token === "glass"
  ) {
    return token;
  }
  if (token.length > 4 && token.endsWith("ies")) {
    return `${token.slice(0, -3)}y`;
  }
  if (token.length > 3 && token.endsWith("ses")) {
    return token.slice(0, -2);
  }
  if (token.length > 3 && token.endsWith("s")) {
    return token.slice(0, -1);
  }
  return token;
}

export function normalizeSearchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9%./\-\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeForHts(value: string): string[] {
  const normalized = normalizeSearchText(value);
  const tokens = normalized
    .split(" ")
    .map((token) => singularize(token))
    .filter((token) => token.length >= 2 && !STOPWORDS.has(token));
  return [...new Set(tokens)];
}

export function expandWithSynonyms(tokens: string[]): string[] {
  const expanded = new Set(tokens);
  for (const token of tokens) {
    for (const group of HTS_SYNONYM_GROUPS) {
      if (group.some((item) => singularize(item) === token || item === token)) {
        for (const item of group) {
          expanded.add(singularize(item));
        }
      }
    }
  }
  return [...expanded];
}

function tokenWeight(token: string): number {
  if (/^\d+$/.test(token)) return 0.2;
  if (AMBIGUOUS_TOKENS.has(token)) return 0.3;
  if (token.length < 4) return 0.5;
  return 1;
}

function isDistinctiveToken(token: string): boolean {
  return (
    token.length >= 4 && !AMBIGUOUS_TOKENS.has(token) && !/^\d+$/.test(token)
  );
}

export function buildHtsSearchQuery(
  primaryDescription: string,
  attributes: ProductClassificationAttributes = {},
  options?: { productName?: string | null },
): string {
  const parts: string[] = [];
  const pushUnique = (value: string | null | undefined) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    const normalized = normalizeSearchText(trimmed);
    if (!normalized) return;
    const existing = normalizeSearchText(parts.join(" "));
    if (existing.includes(normalized)) return;
    parts.push(trimmed);
  };

  // Product name first — identifies the article; description adds function/specs.
  pushUnique(options?.productName);
  pushUnique(attributes.productType);
  pushUnique(primaryDescription);
  pushUnique(attributes.technicalSpecs);
  pushUnique(attributes.material);
  pushUnique(attributes.composition);
  pushUnique(attributes.weight);
  pushUnique(attributes.dimensions);
  pushUnique(attributes.intendedUse);
  pushUnique(attributes.powerRating);
  pushUnique(attributes.capacityRaw);

  return parts.join(" ").trim();
}

export function normalizeHtsHintDigits(value: string): string {
  return value.replace(/\D/g, "");
}

export function extractDocumentHtsHint(
  attributes: ProductClassificationAttributes = {},
  skuOrCode?: string | null,
  extraNotes?: string | null,
): string | null {
  const notes = [attributes.notes, extraNotes]
    .map((part) => part?.trim() || "")
    .filter(Boolean)
    .join(" | ");
  // Attributes use "Document HS Tariff:"; packing import product.notes use "Document HTS …".
  const fromNotes = notes.match(
    /Document\s+(?:HS\s+Tariff|HTS)\s*:?\s*([0-9][0-9.]{3,})/i,
  );
  if (fromNotes?.[1]) {
    const digits = normalizeHtsHintDigits(fromNotes[1]);
    if (digits.length >= 4) return digits;
  }

  const raw = skuOrCode?.trim() || "";
  if (/^\d{4}(\.\d{2,4}){1,4}$/.test(raw) || /^\d{6,10}$/.test(raw)) {
    const digits = normalizeHtsHintDigits(raw);
    if (digits.length >= 6) return digits;
  }
  return null;
}

export function parseCapacityLiters(
  text: string,
  attributes?: ProductClassificationAttributes,
): number | null {
  if (
    attributes?.capacityLiters != null &&
    Number.isFinite(attributes.capacityLiters)
  ) {
    return attributes.capacityLiters;
  }
  const raw = attributes?.capacityRaw?.trim() || text;
  const ml = raw.match(/(\d+(?:\.\d+)?)\s*(?:ml|milliliters?)\b/i);
  if (ml) return Number(ml[1]) / 1000;
  const l = raw.match(/(\d+(?:\.\d+)?)\s*(?:l|liters?|litres?)\b/i);
  if (l) return Number(l[1]);
  const oz = raw.match(/(\d+(?:\.\d+)?)\s*(?:fl\.?\s*oz|fluid\s*ounces?)\b/i);
  if (oz) return Number(oz[1]) * 0.0295735;
  return null;
}

export function buildHtsIndexRow(input: {
  id: string;
  htsCode: string;
  normalizedCode: string;
  parentCode: string | null;
  description: string;
  classificationLevel: string;
  generalRate: string | null;
  specialRate: string | null;
}): HtsIndexRow {
  const descriptionLower = input.description.toLowerCase();
  return {
    ...input,
    descriptionLower,
    tokens: new Set(tokenizeForHts(input.description)),
  };
}

function levelBoost(level: string): number {
  switch (level) {
    case "heading":
      return 4;
    case "subheading":
      return 5;
    case "tariff_line":
      return 4;
    case "statistical":
      return 3;
    default:
      return 1;
  }
}

export function reconstructHierarchy(
  row: HtsIndexRow,
  byNormalized: Map<string, HtsIndexRow>,
): string {
  const parts: string[] = [];
  const seen = new Set<string>();
  let current: HtsIndexRow | undefined = row;
  while (current && !seen.has(current.normalizedCode)) {
    seen.add(current.normalizedCode);
    parts.unshift(`${current.htsCode}: ${current.description}`);
    if (!current.parentCode) break;
    const parentNormalized = current.parentCode.replace(/\./g, "");
    current =
      byNormalized.get(parentNormalized) ??
      byNormalized.get(current.parentCode.replace(/\./g, "")) ??
      undefined;
    if (!current && parentNormalized.length >= 4) {
      current = byNormalized.get(parentNormalized.slice(0, 4));
    }
  }
  return parts.join(" › ");
}

function descriptionMentionsCapacity(descriptionLower: string): boolean {
  return (
    /\bcapacity\b/.test(descriptionLower) ||
    /(\d+(?:\.\d+)?)\s*(?:ml|milliliters?)\b/.test(descriptionLower) ||
    /(\d+(?:\.\d+)?)\s*(?:l|liters?|litres?)\b/.test(descriptionLower)
  );
}

function querySuggestsLiquidCapacity(queryLower: string): boolean {
  return /\b(ml|milliliter|liter|litre|flask|bottle|thermos|vessel|jug|carafe|tumbler)\b/.test(
    queryLower,
  );
}

function sharedDigitPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i += 1;
  return i;
}

function documentHintBoost(
  row: HtsIndexRow,
  documentHtsHint: string | null,
): { boost: number; matched: boolean } {
  if (!documentHtsHint || documentHtsHint.length < 4) {
    return { boost: 0, matched: false };
  }
  const code = row.normalizedCode;
  const shared = sharedDigitPrefixLength(code, documentHtsHint);
  if (shared < 4) return { boost: 0, matched: false };

  const related =
    code === documentHtsHint ||
    documentHtsHint.startsWith(code) ||
    code.startsWith(documentHtsHint);
  if (related) {
    if (shared >= 10 || code === documentHtsHint) {
      return { boost: 40, matched: true };
    }
    if (shared >= 8) return { boost: 34, matched: true };
    if (shared >= 6) return { boost: 26, matched: true };
    return { boost: 16, matched: true };
  }
  if (shared >= 8) return { boost: 6, matched: true };
  if (shared >= 6) return { boost: 4, matched: true };
  return { boost: 2, matched: true };
}

function isGenericLeafDescription(descriptionLower: string): boolean {
  const trimmed = descriptionLower.trim();
  return (
    trimmed === "other" ||
    trimmed.startsWith("other:") ||
    trimmed === "other." ||
    /^(other|n\.?e\.?s\.?o\.?i\.?|nesoi)\b/.test(trimmed) ||
    trimmed === "seamless" ||
    trimmed === "disposable" ||
    trimmed === "spring type"
  );
}

function hierarchyIdentityScore(
  hierarchyLower: string,
  understanding: ProductUnderstanding,
): { score: number; matched: boolean } {
  // Prefer multi-word identity phrases first so bare "cover" does not match
  // floor coverings / ankle coverings.
  const identityPhrases: string[] = [];
  if (understanding.categories.includes("protective_cases_and_covers")) {
    identityPhrases.push(
      "articles of plastics",
      "similar containers",
      "trunks, suitcases",
      "traveling bags",
      "sheeting of plastics",
      "composition leather",
      "camera cases",
      "spectacle cases",
    );
  }
  if (understanding.categories.includes("containers_and_vessels")) {
    identityPhrases.push("vacuum flask", "vacuum vessel", "vacuum bottle");
  }
  if (understanding.categories.includes("electronic_accessories")) {
    identityPhrases.push("automatic data processing", "keyboards");
  }
  if (understanding.categories.includes("textiles_and_apparel")) {
    identityPhrases.push("t-shirts", "of cotton");
  }
  if (understanding.categories.includes("industrial_equipment")) {
    identityPhrases.push(
      "electric motor",
      "pumps",
      "starter motors",
      "starting equipment",
      "motor starters",
    );
  }
  if (understanding.categories.includes("furniture_and_supports")) {
    identityPhrases.push(
      "base metal mountings",
      "office furniture",
      "brackets and similar",
      "hat-racks",
      "hat pegs",
      "hat-pegs",
      "similar fixtures",
    );
  }
  if (understanding.categories.includes("household_products")) {
    if (
      /kitchen|utensil|tableware|household article/i.test(
        understanding.mainProductType,
      )
    ) {
      identityPhrases.push(
        "table, kitchen or other household articles",
        "kitchen or other household",
        "tableware and kitchenware",
      );
    }
    if (/light|lamp|lighting|luminaire/i.test(understanding.mainProductType)) {
      identityPhrases.push(
        "luminaires and lighting fittings",
        "lighting fittings",
        "electric filament",
        "light-emitting diode",
        "discharge lamps",
      );
    }
  }

  let phraseHits = 0;
  for (const phrase of identityPhrases) {
    if (hierarchyLower.includes(phrase)) phraseHits += 1;
  }

  // Never treat untrusted marketing tokens (e.g. "astronaut starter kit") as
  // hierarchical product identity — that caused starter-motor false positives.
  const trustedTypeText = understanding.identityTokensTrusted
    ? understanding.mainProductType
    : "";
  const trustedFunctionText =
    understanding.identityTokensTrusted ||
    understanding.categories.includes("industrial_equipment")
      ? understanding.primaryFunction
      : "";

  const blockedIdentityTokens = new Set(
    [
      ...understanding.commercialModifiers,
      ...understanding.keywordRoles
        .filter(
          (item) =>
            item.role === "commercial_modifier" ||
            item.role === "context_modifier" ||
            item.role === "ambiguous",
        )
        .map((item) => singularize(item.token)),
      "kit",
      "kits",
      "set",
      "sets",
      "starter", // only allowed via trusted industrial phrase hits above
      "astronaut",
      "gift",
      "combo",
      "pack",
      "bundle",
      "assortment",
    ].map((token) => singularize(token)),
  );

  const identityTerms = tokenizeForHts(
    [
      trustedTypeText,
      trustedFunctionText,
      ...(understanding.categories.includes("protective_cases_and_covers")
        ? ["protective", "suitcase", "handbag", "backpack"]
        : []),
      ...(understanding.categories.includes("containers_and_vessels")
        ? ["vacuum", "flask", "vessel", "bottle"]
        : []),
      ...(understanding.categories.includes("electronic_accessories")
        ? ["keyboard"]
        : []),
      ...(understanding.categories.includes("textiles_and_apparel")
        ? ["shirt", "cotton"]
        : []),
      ...(understanding.categories.includes("industrial_equipment")
        ? ["motor", "pump", "starter"]
        : []),
      ...(understanding.categories.includes("furniture_and_supports")
        ? ["mount", "stand", "bracket", "fixture", "arm"]
        : []),
      ...(/kitchen|utensil|tableware|household article of metal/i.test(
        understanding.mainProductType,
      )
        ? ["kitchen", "household", "tableware", "utensil"]
        : []),
      ...(/light|lamp|lighting|luminaire/i.test(understanding.mainProductType)
        ? ["luminaire", "lighting", "lamp", "fitting"]
        : []),
    ].join(" "),
  ).filter(
    (token) =>
      token.length >= 4 &&
      isDistinctiveToken(token) &&
      // Allow "starter" only for trusted industrial/electrical interpretations.
      (!(token === "starter") ||
        understanding.categories.includes("industrial_equipment")),
  );

  let hits = 0;
  let weight = phraseHits * 1.5;
  for (const term of identityTerms) {
    if (blockedIdentityTokens.has(term) && term !== "starter") continue;
    if (
      term === "starter" &&
      !understanding.categories.includes("industrial_equipment")
    ) {
      continue;
    }
    if (hierarchyLower.includes(term)) {
      hits += 1;
      weight += 1;
    }
  }
  if (phraseHits === 0 && hits === 0) return { score: 0, matched: false };
  return {
    score: Math.min(34, Math.round(weight * 7)),
    matched: true,
  };
}

function includesWholeTerm(haystack: string, term: string): boolean {
  const normalizedTerm = term.toLowerCase().trim();
  if (!normalizedTerm) return false;
  // Prefer phrase/word-boundary checks so "toilet" does not match "toiletry".
  const escaped = normalizedTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`,
    "i",
  );
  return pattern.test(haystack);
}

function overlappingQueryEvidence(input: {
  hierarchyLower: string;
  row: HtsIndexRow;
  understanding: ProductUnderstanding;
}): {
  meaningfulSupport: boolean;
  onlyCommercialOrAmbiguous: boolean;
  sharedTokens: string[];
} {
  const queryTokens = tokenizeForHts(input.understanding.rawDescription);
  const commercial = new Set(
    input.understanding.commercialModifiers.map((token) => singularize(token)),
  );
  // Only commercial/context modifiers are non-evidence — do NOT treat the
  // generic "unknown product" ambiguous labeling as proof of irrelevance.
  const nonEvidenceRoles = new Set(
    input.understanding.keywordRoles
      .filter(
        (item) =>
          item.role === "commercial_modifier" ||
          item.role === "context_modifier",
      )
      .map((item) => singularize(item.token)),
  );
  const sharedTokens = queryTokens.filter(
    (token) =>
      input.row.tokens.has(token) || input.hierarchyLower.includes(token),
  );
  if (sharedTokens.length === 0) {
    return {
      meaningfulSupport: false,
      onlyCommercialOrAmbiguous: false,
      sharedTokens,
    };
  }
  const meaningful = sharedTokens.filter(
    (token) =>
      !commercial.has(token) &&
      !nonEvidenceRoles.has(token) &&
      isDistinctiveToken(token) &&
      token !== "kit" &&
      token !== "set" &&
      !(
        token === "starter" &&
        !input.understanding.categories.includes("industrial_equipment")
      ),
  );
  // Industrial starter interpretations may use "starter" as meaningful.
  if (
    input.understanding.categories.includes("industrial_equipment") &&
    sharedTokens.includes("starter") &&
    !meaningful.includes("starter")
  ) {
    meaningful.push("starter");
  }
  return {
    meaningfulSupport: meaningful.length > 0,
    onlyCommercialOrAmbiguous:
      meaningful.length === 0 &&
      (commercial.size > 0 ||
        nonEvidenceRoles.size > 0 ||
        input.understanding.isKitOrSet),
    sharedTokens,
  };
}

function semanticCompatibility(input: {
  row: HtsIndexRow;
  hierarchyLower: string;
  understanding: ProductUnderstanding;
}): {
  compatible: boolean;
  weakOnly: boolean;
  reason: string | null;
  flags: string[];
} {
  const flags: string[] = [];
  const haystack = `${input.row.descriptionLower} ${input.hierarchyLower}`;
  const understanding = input.understanding;

  for (const term of understanding.avoidDescriptionTerms) {
    if (includesWholeTerm(haystack, term)) {
      flags.push("semantic_incompatible");
      return {
        compatible: false,
        weakOnly: true,
        reason: `Excluded from recommendations: description/hierarchy matches unrelated pattern "${term}".`,
        flags,
      };
    }
  }

  // Mandatory gate: commercial "starter kit" must never promote engine starters.
  if (
    understanding.commercialModifiers.includes("starter") &&
    !understanding.categories.includes("industrial_equipment") &&
    (/starter motor|starting equipment|ignition|motor starter|motor controller/i.test(
      haystack,
    ) ||
      input.row.normalizedCode.startsWith("8511") ||
      input.row.normalizedCode.startsWith("8533"))
  ) {
    flags.push("semantic_incompatible");
    flags.push("wsd_starter_kit_not_starter_motor");
    return {
      compatible: false,
      weakOnly: true,
      reason:
        'Excluded: "starter" in the product description is a commercial kit modifier, not evidence of engine ignition or starter motors.',
      flags,
    };
  }

  // Kits without known contents: reject medical/fungicide senses and bare "kit" hits.
  if (understanding.isKitOrSet) {
    if (
      /fungicide|fungicidal|clinical trial|placebo|blinded clinical/i.test(
        haystack,
      ) ||
      input.row.normalizedCode.startsWith("3006") ||
      input.row.normalizedCode.startsWith("9902")
    ) {
      flags.push("semantic_incompatible");
      flags.push("kit_without_medical_evidence");
      return {
        compatible: false,
        weakOnly: true,
        reason:
          "Excluded: kit/set description provides no evidence of fungicidal, clinical-trial, or placebo goods.",
        flags,
      };
    }
  }

  const evidence = overlappingQueryEvidence({
    hierarchyLower: input.hierarchyLower,
    row: input.row,
    understanding,
  });
  const identity = hierarchyIdentityScore(input.hierarchyLower, understanding);

  // Kit / commercial-modifier products: a shared generic token alone is not enough.
  if (
    (understanding.isKitOrSet ||
      understanding.commercialModifiers.length > 0) &&
    evidence.onlyCommercialOrAmbiguous &&
    !identity.matched &&
    understanding.preferHeadingPrefixes.length === 0
  ) {
    flags.push("semantic_incompatible");
    flags.push("ambiguous_token_only");
    return {
      compatible: false,
      weakOnly: true,
      reason:
        "Excluded from recommendations: candidate is supported only by ambiguous/commercial tokens without credible product-identity evidence.",
      flags,
    };
  }

  // Preferred chapter without identity in hierarchy and without being a residual "other"
  // under a preferred heading → treat as weak chapter noise (RC4).
  const underPreferred = understanding.preferHeadingPrefixes.some((prefix) =>
    input.row.normalizedCode.startsWith(prefix.replace(/\./g, "")),
  );
  if (underPreferred) {
    const residualOther =
      isGenericLeafDescription(input.row.descriptionLower) &&
      /articles of plastics|other articles of plastics|trunks|suitcases|cases|containers/.test(
        input.hierarchyLower,
      );
    const headingOrSubheading =
      input.row.classificationLevel === "heading" ||
      input.row.classificationLevel === "subheading";
    const code = input.row.normalizedCode;
    const protectivePlasticBranch =
      understanding.categories.includes("protective_cases_and_covers") &&
      code.startsWith("3926") &&
      code !== "3926" &&
      !code.startsWith("392690");

    if (protectivePlasticBranch) {
      flags.push("semantic_incompatible");
      flags.push("chapter_noise_without_identity");
      return {
        compatible: false,
        weakOnly: true,
        reason:
          "Other 3926 branches (apparel, fittings, ornaments, etc.) are not a primary research path for device covers/cases; review 3926.90 / 4202 instead.",
        flags,
      };
    }

    if (
      !identity.matched &&
      !residualOther &&
      !headingOrSubheading &&
      understanding.categories.includes("protective_cases_and_covers")
    ) {
      flags.push("semantic_incompatible");
      flags.push("chapter_noise_without_identity");
      return {
        compatible: false,
        weakOnly: true,
        reason:
          "Same broad plastics/cases chapter, but the hierarchical description does not support this product identity.",
        flags,
      };
    }
  }

  return { compatible: true, weakOnly: false, reason: null, flags };
}

function scoreCandidateV3(input: {
  row: HtsIndexRow;
  queryText: string;
  queryTokens: string[];
  expandedTokens: string[];
  attributes: ProductClassificationAttributes;
  capacityLiters: number | null;
  hierarchicalDescription: string;
  documentHtsHint: string | null;
  clientHtsHint?: string | null;
  /** Normalized HTS digits previously rejected for this company product fingerprint. */
  rejectedHtsCodes?: Set<string> | null;
  understanding: ProductUnderstanding;
}): ScoredHtsCandidate {
  const {
    row,
    queryText,
    queryTokens,
    expandedTokens,
    attributes,
    capacityLiters,
    understanding,
  } = input;
  const queryLower = normalizeSearchText(queryText);
  const hierarchyLower = input.hierarchicalDescription.toLowerCase();
  const matchingAttributes: string[] = [];
  const missingAttributes: string[] = [];
  const conflictFlags: string[] = [];

  const semantic = semanticCompatibility({
    row,
    hierarchyLower,
    understanding,
  });
  conflictFlags.push(...semantic.flags);

  // --- Text similarity (capped; must not dominate) ---
  let phraseScore = 0;
  if (queryLower.length >= 4 && row.descriptionLower.includes(queryLower)) {
    phraseScore = 18;
    matchingAttributes.push("exact_phrase");
  } else if (
    queryLower.length >= 4 &&
    hierarchyLower.includes(queryLower)
  ) {
    phraseScore = 16;
    matchingAttributes.push("exact_phrase_hierarchy");
  } else {
    const significant = queryTokens.filter((t) => t.length >= 4);
    const hitCount = significant.filter((t) => hierarchyLower.includes(t)).length;
    if (significant.length > 0 && hitCount === significant.length) {
      phraseScore = 14;
      matchingAttributes.push("all_keywords");
    } else if (hitCount > 0) {
      const distinctiveHits = significant.filter(
        (t) => isDistinctiveToken(t) && hierarchyLower.includes(t),
      ).length;
      const raw = (hitCount / Math.max(significant.length, 1)) * 12;
      phraseScore = Math.round(
        distinctiveHits === 0 ? raw * 0.25 : raw,
      );
      matchingAttributes.push("partial_phrase");
    }
  }

  const coverageBase =
    queryTokens.reduce((sum, token) => sum + tokenWeight(token), 0) || 1;
  const tokenHitWeight = queryTokens.reduce((sum, token) => {
    if (!row.tokens.has(token) && !hierarchyLower.includes(token)) return sum;
    return sum + tokenWeight(token);
  }, 0);
  const tokenCoverage = Math.round((tokenHitWeight / coverageBase) * 14);
  if (tokenHitWeight > 0) matchingAttributes.push("keyword_tokens");

  const synonymOnly = expandedTokens.filter((t) => !queryTokens.includes(t));
  const synonymHits = synonymOnly.filter(
    (token) => row.tokens.has(token) || hierarchyLower.includes(token),
  ).length;
  const synonymScore = Math.min(8, synonymHits * 3);
  if (synonymHits > 0) matchingAttributes.push("synonym_terms");

  // --- Identity / function / category (primary factors) ---
  const identity = hierarchyIdentityScore(hierarchyLower, understanding);
  if (identity.matched) matchingAttributes.push("product_identity");

  let headingPreference = 0;
  if (
    understanding.preferHeadingPrefixes.some((prefix) =>
      row.normalizedCode.startsWith(prefix.replace(/\./g, "")),
    )
  ) {
    if (identity.matched || semantic.compatible) {
      headingPreference =
        row.classificationLevel === "heading" ||
        row.classificationLevel === "subheading"
          ? 22
          : isGenericLeafDescription(row.descriptionLower)
            ? 18
            : 10;
      // Residual "other" under 3926.90.99 is a common research path for plastic
      // protective articles when no more specific provision fits.
      if (
        understanding.categories.includes("protective_cases_and_covers") &&
        row.normalizedCode.startsWith("39269099") &&
        isGenericLeafDescription(row.descriptionLower)
      ) {
        headingPreference += 8;
      }
      if (
        understanding.categories.includes("protective_cases_and_covers") &&
        row.normalizedCode.startsWith("420292")
      ) {
        headingPreference += 6;
      }
      // Monitor/desk arms: prefer bracket/fixture leaf text (not parent heading
      // text that mentions "brackets" for the whole 8302 family).
      if (
        understanding.categories.includes("furniture_and_supports") &&
        /arm|mount|bracket|holder|stand|support/i.test(
          understanding.mainProductType,
        )
      ) {
        const leaf = row.descriptionLower;
        if (
          row.normalizedCode.startsWith("830250") ||
          /bracket|fixture|hat-rack|hat peg|hat-peg/i.test(leaf)
        ) {
          headingPreference += 24;
          matchingAttributes.push("support_fixture_identity");
        } else if (
          /hinge|door closer|castor|castors|automatic door/i.test(leaf)
        ) {
          headingPreference = Math.max(0, headingPreference - 18);
          conflictFlags.push("support_fixture_mismatch");
        }
      }
      if (
        /kitchen utensil|household article of metal/i.test(
          understanding.mainProductType,
        ) &&
        row.normalizedCode.startsWith("7323")
      ) {
        headingPreference += 12;
      }
      if (
        /lighting|lamp|decorative light|luminaire/i.test(
          understanding.mainProductType,
        ) &&
        (row.normalizedCode.startsWith("9405") ||
          row.normalizedCode.startsWith("8539"))
      ) {
        headingPreference += 12;
      }
      matchingAttributes.push("product_family_hint");
    }
  }

  let materialScore = 0;
  if (understanding.explicitMaterial) {
    const materialToken = singularize(
      normalizeSearchText(understanding.explicitMaterial).split(" ")[0] ?? "",
    );
    if (materialToken && hierarchyLower.includes(materialToken)) {
      materialScore = 12;
      matchingAttributes.push("material");
    } else if (
      materialToken &&
      /steel|cotton|plastic|glass|aluminum|aluminium|leather|wood/.test(
        hierarchyLower,
      )
    ) {
      conflictFlags.push("material_may_not_match_provision_text");
      missingAttributes.push("confirm_material");
    }
  } else if (
    /of steel|of cotton|of plastic|of glass|stainless|aluminum|aluminium/.test(
      hierarchyLower,
    )
  ) {
    missingAttributes.push("material");
  }

  let intendedUseScore = 0;
  if (attributes.intendedUse?.trim()) {
    const useTokens = tokenizeForHts(attributes.intendedUse).filter(
      (t) => t.length >= 4,
    );
    if (useTokens.some((t) => hierarchyLower.includes(t))) {
      intendedUseScore = 10;
      matchingAttributes.push("intended_use");
    }
  }

  if (attributes.productType?.trim()) {
    const typeTokens = tokenizeForHts(attributes.productType).filter(
      (t) => t.length >= 3,
    );
    if (typeTokens.some((t) => hierarchyLower.includes(t))) {
      matchingAttributes.push("product_name");
    }
  }

  if (attributes.weight?.trim()) {
    matchingAttributes.push("unit_weight_provided");
  }
  if (attributes.technicalSpecs?.trim()) {
    const specTokens = tokenizeForHts(attributes.technicalSpecs).filter(
      (t) => t.length >= 4,
    );
    if (specTokens.some((t) => hierarchyLower.includes(t))) {
      matchingAttributes.push("commodity_specification");
    }
  }

  const hint = documentHintBoost(row, input.documentHtsHint);
  if (hint.matched) matchingAttributes.push("document_hts_hint");
  const clientHint = scoreClientHtsHintBoost(
    row.normalizedCode,
    input.clientHtsHint ?? null,
  );
  if (clientHint.matched) {
    matchingAttributes.push("client_hts_reference");
  }

  if (capacityLiters != null) {
    matchingAttributes.push("capacity_provided");
  } else if (
    descriptionMentionsCapacity(hierarchyLower) &&
    querySuggestsLiquidCapacity(queryLower)
  ) {
    missingAttributes.push("capacity");
  }

  if (
    (/output not exceeding|output exceeding|\b\d+(?:\.\d+)?\s*w\b|\bkw\b|voltage|watt/.test(
      hierarchyLower,
    ) ||
      (/electric|motor|power/.test(hierarchyLower) &&
        !/electric|motor|volt|watt|kw/.test(queryLower))) &&
    !attributes.powerRating?.trim() &&
    understanding.categories.includes("industrial_equipment")
  ) {
    missingAttributes.push("powerRating");
  }

  if (
    understanding.categories.includes("protective_cases_and_covers") &&
    semantic.compatible
  ) {
    if (!understanding.explicitMaterial) missingAttributes.push("material");
    if (!attributes.intendedUse?.trim()) missingAttributes.push("intendedUse");
  }

  const level = levelBoost(row.classificationLevel);
  const textSimilarity = Math.min(
    28,
    phraseScore + tokenCoverage + synonymScore,
  );

  let score =
    identity.score +
    headingPreference +
    materialScore +
    intendedUseScore +
    textSimilarity +
    hint.boost +
    clientHint.boost +
    level;

  // Soft demote for company-scoped rejected suggestions. Never overrides an
  // exact document HTS hint (Auto-Approval ranking still sees document boost).
  if (
    input.rejectedHtsCodes?.has(row.normalizedCode) &&
    !hint.matched
  ) {
    score = Math.max(0, score - 6);
    matchingAttributes.push("rejected_suggestion_scope");
  }

  if (!semantic.compatible) {
    score = Math.min(score, 28);
  }

  if (isGenericLeafDescription(row.descriptionLower) && !identity.matched) {
    score = Math.max(0, score - 8);
    conflictFlags.push("generic_other_line");
  }

  // One keyword match cannot produce Strong Candidate.
  const onlyGenericText =
    textSimilarity > 0 &&
    identity.score === 0 &&
    headingPreference === 0 &&
    !hint.matched &&
    !clientHint.matched &&
    materialScore === 0;
  if (onlyGenericText) {
    score = Math.min(score, 32);
  }

  score = Math.max(0, Math.min(100, Math.round(score)));

  const identitySupported =
    identity.matched || headingPreference > 0 || hint.matched || clientHint.matched;

  let candidateLabel: HtsCandidateLabel = "possible_candidate";
  if (!semantic.compatible || semantic.weakOnly) {
    candidateLabel = "weak_unrelated";
  } else if (conflictFlags.includes("material_may_not_match_provision_text") && score < 55) {
    candidateLabel = "potentially_inconsistent";
  } else if (onlyGenericText || (!identitySupported && score < 40)) {
    candidateLabel = "weak_unrelated";
  } else if (missingAttributes.length > 0 && score >= 34) {
    candidateLabel = "requires_more_information";
  } else if (score >= 70 && identity.matched && !onlyGenericText) {
    candidateLabel = "strong_candidate";
  } else if (score >= 40) {
    candidateLabel = "possible_candidate";
  } else if (identitySupported) {
    candidateLabel = "requires_more_information";
  } else {
    candidateLabel = "weak_unrelated";
  }

  const reasonParts: string[] = [];
  if (semantic.reason) {
    reasonParts.push(semantic.reason);
  } else if (identity.matched) {
    reasonParts.push(
      `Hierarchical description is compatible with interpreted product type "${understanding.mainProductType}" and function "${understanding.primaryFunction}".`,
    );
  } else if (headingPreference > 0) {
    reasonParts.push(
      "Code falls under a research heading often reviewed for this product category; confirm legal applicability.",
    );
  } else {
    reasonParts.push(
      "Retrieved from text/hierarchy similarity only; product identity support is limited.",
    );
  }
  reasonParts.push(
    `Search Relevance Score ${score} (identity ${identity.score}, heading ${headingPreference}, material ${materialScore}, use ${intendedUseScore}, text ${textSimilarity}, documentHint ${hint.boost}, level ${level}).`,
  );
  if (matchingAttributes.length) {
    reasonParts.push(`Matched: ${matchingAttributes.join(", ")}.`);
  }
  if (missingAttributes.length) {
    reasonParts.push(`Needs reviewer input: ${missingAttributes.join(", ")}.`);
  }
  reasonParts.push(
    "Score is retrieval similarity only, not legal classification confidence.",
  );

  return {
    row,
    searchRelevanceScore: score,
    candidateLabel,
    matchingAttributes: [...new Set(matchingAttributes)],
    missingAttributes: [...new Set(missingAttributes)],
    conflictFlags: [...new Set(conflictFlags)],
    recommendationReason: reasonParts.join(" "),
    hierarchicalDescription: input.hierarchicalDescription,
  };
}

function buildClassificationQuestions(
  recommended: ScoredHtsCandidate[],
  understanding: ProductUnderstanding,
  attributes: ProductClassificationAttributes,
  queryText: string,
): HtsClassificationQuestion[] {
  const questions: HtsClassificationQuestion[] = [];
  const push = (
    attributeKey: string,
    question: string,
    reason: string,
  ) => {
    if (questions.some((item) => item.attributeKey === attributeKey)) return;
    questions.push({
      id: `q-${attributeKey}`,
      attributeKey,
      question,
      reason,
    });
  };

  const missing = new Set<string>();
  for (const candidate of recommended.slice(0, 8)) {
    for (const key of candidate.missingAttributes) missing.add(key);
  }
  for (const item of understanding.missingCriticalInformation) {
    if (/material/i.test(item)) missing.add("material");
    if (/carrying case|fitted|protect|transport|function/i.test(item)) {
      missing.add("intendedUse");
    }
    if (/capacity/i.test(item)) missing.add("capacity");
    if (/power/i.test(item)) missing.add("powerRating");
  }

  if (missing.has("material") && !attributes.material) {
    push(
      "material",
      understanding.categories.includes("protective_cases_and_covers")
        ? "What material is the cover/case primarily made from (for example plastic, textile, or leather)?"
        : "What material is the product primarily made from?",
      "Candidate provisions distinguish materials and constructions.",
    );
  }
  if (missing.has("intendedUse") && !attributes.intendedUse) {
    push(
      "intendedUse",
      understanding.categories.includes("protective_cases_and_covers")
        ? "Is it a fitted protective cover or a carrying/storage case, and is it mainly for protection in use or for transport?"
        : "What is the product's primary intended use or function?",
      "CBP often distinguishes protective covers from travel/storage containers and other articles.",
    );
  }
  if (
    missing.has("capacity") &&
    attributes.capacityLiters == null &&
    querySuggestsLiquidCapacity(normalizeSearchText(queryText))
  ) {
    push(
      "capacity",
      "What is the product capacity (for example in liters or milliliters)?",
      "Some official provisions split products by capacity ranges.",
    );
  }
  if (missing.has("powerRating") && !attributes.powerRating) {
    push(
      "powerRating",
      "What is the electrical power rating (voltage/watts/kW) if applicable?",
      "Electrical machine provisions often depend on power characteristics.",
    );
  }

  if (
    understanding.categories.includes("protective_cases_and_covers") &&
    !attributes.notes?.match(/fold|zipper|handle/i)
  ) {
    push(
      "constructionDetails",
      "Does it have a folding cover, zipper, or carrying handle?",
      "Construction details help distinguish fitted protective covers from carrying cases.",
    );
  }

  if (understanding.isKitOrSet) {
    push(
      "kitContents",
      "What items are included in the kit?",
      "Kit/set classification research requires the list of included articles; a shared word like kit is not enough.",
    );
    push(
      "kitProductType",
      "Is it primarily intended as a toy, costume, science activity, or another type of product?",
      "Commercial kit descriptions are ambiguous across many tariff paths until the product type is clarified.",
    );
    push(
      "intendedUse",
      "What is the primary purpose of the kit?",
      "Principal use is needed before GRI set/composite analysis can be researched.",
    );
  }

  return questions;
}

export function rankHtsCandidates(input: {
  rows: HtsIndexRow[];
  byNormalized: Map<string, HtsIndexRow>;
  queryText: string;
  attributes: ProductClassificationAttributes;
  limit: number;
  documentHtsHint?: string | null;
  /** Client/broker reference HTS digits — ranking aid only, not legal verification. */
  clientHtsHint?: string | null;
  /** Company-scoped rejected suggestion codes (normalized digits). Ranking only. */
  rejectedHtsCodes?: Set<string> | null;
}): {
  candidates: ScoredHtsCandidate[];
  recommended: ScoredHtsCandidate[];
  otherSearchResults: ScoredHtsCandidate[];
  questions: HtsClassificationQuestion[];
  understanding: ProductUnderstanding;
} {
  const understanding = understandProduct({
    description: input.queryText,
    attributes: input.attributes,
  });
  const queryText = buildHtsSearchQuery(input.queryText, input.attributes);
  const queryTokens = tokenizeForHts(queryText);
  const expandedTokens = expandWithSynonyms(queryTokens);
  const capacityLiters = parseCapacityLiters(queryText, input.attributes);
  const commercialBlocked = new Set(
    understanding.commercialModifiers.map((token) => singularize(token)),
  );
  // Commercial modifiers (e.g. starter in "starter kit") must not drive retrieval admission.
  const retrievalTokens = expandedTokens.filter(
    (token) => !commercialBlocked.has(token),
  );
  const searchTokenSet = new Set(
    retrievalTokens.length > 0 ? retrievalTokens : expandedTokens,
  );
  const distinctiveTokens = [...searchTokenSet].filter(
    (token) =>
      isDistinctiveToken(token) &&
      !commercialBlocked.has(token) &&
      !(understanding.isKitOrSet && (token === "kit" || token === "set")),
  );
  const documentHtsHint =
    input.documentHtsHint ?? extractDocumentHtsHint(input.attributes);
  const clientHtsHint = input.clientHtsHint ?? null;

  const scored: ScoredHtsCandidate[] = [];

  for (const row of input.rows) {
    if (
      row.normalizedCode.startsWith("99") &&
      !/temporary|special classification|9902/.test(
        normalizeSearchText(queryText),
      )
    ) {
      continue;
    }
    if (
      row.normalizedCode.startsWith("98") &&
      !/returned|9801|chapter 98|special classification/.test(
        normalizeSearchText(queryText),
      )
    ) {
      continue;
    }

    let overlap = 0;
    let distinctiveOverlap = 0;
    let weightedOverlap = 0;
    for (const token of searchTokenSet) {
      if (row.tokens.has(token) || row.descriptionLower.includes(token)) {
        overlap += 1;
        weightedOverlap += tokenWeight(token);
        if (distinctiveTokens.includes(token)) distinctiveOverlap += 1;
      }
    }

    const queryLower = normalizeSearchText(queryText);
    const phraseHit =
      queryLower.length >= 4 &&
      (row.descriptionLower.includes(queryLower) ||
        false);
    const hintHit = documentHintBoost(row, documentHtsHint).matched;
    const clientHintHit = scoreClientHtsHintBoost(
      row.normalizedCode,
      clientHtsHint,
    ).matched;
    const preferredHeading = understanding.preferHeadingPrefixes.some(
      (prefix) =>
        row.normalizedCode.startsWith(prefix.replace(/\./g, "")),
    );

    // Hierarchical retrieval: admit preferred heading branches even without token overlap.
    if (
      !phraseHit &&
      !hintHit &&
      !clientHintHit &&
      !preferredHeading &&
      overlap === 0
    ) {
      continue;
    }
    if (
      !phraseHit &&
      !hintHit &&
      !clientHintHit &&
      !preferredHeading &&
      distinctiveTokens.length > 0 &&
      distinctiveOverlap === 0
    ) {
      continue;
    }
    if (
      !phraseHit &&
      !hintHit &&
      !clientHintHit &&
      !preferredHeading &&
      distinctiveTokens.length === 0 &&
      weightedOverlap < 0.7
    ) {
      continue;
    }

    const hierarchicalDescription = reconstructHierarchy(
      row,
      input.byNormalized,
    );
    const scoredParts = scoreCandidateV3({
      row,
      queryText,
      queryTokens,
      expandedTokens,
      attributes: input.attributes,
      capacityLiters,
      hierarchicalDescription,
      documentHtsHint,
      clientHtsHint,
      rejectedHtsCodes: input.rejectedHtsCodes,
      understanding,
    });
    if (
      scoredParts.searchRelevanceScore < 16 &&
      !phraseHit &&
      !hintHit &&
      !clientHintHit &&
      scoredParts.candidateLabel === "weak_unrelated"
    ) {
      continue;
    }
    scored.push(scoredParts);
  }

  scored.sort((a, b) => {
    if (b.searchRelevanceScore !== a.searchRelevanceScore) {
      return b.searchRelevanceScore - a.searchRelevanceScore;
    }
    return a.row.normalizedCode.localeCompare(b.row.normalizedCode);
  });

  const credible = scored.filter(
    (item) => item.candidateLabel !== "weak_unrelated",
  );
  // Diversify by 4-digit heading so one chapter (e.g. 4202) does not crowd out
  // alternative research paths such as 3926.90.99 residual plastics articles.
  const recommended: ScoredHtsCandidate[] = [];
  const headingCounts = new Map<string, number>();
  for (const item of credible) {
    const heading = item.row.normalizedCode.slice(0, 4);
    const count = headingCounts.get(heading) ?? 0;
    if (count >= 4) continue;
    headingCounts.set(heading, count + 1);
    recommended.push(item);
    if (recommended.length >= input.limit) break;
  }

  const recommendedIds = new Set(recommended.map((item) => item.row.id));
  const otherSearchResults = scored
    .filter((item) => !recommendedIds.has(item.row.id))
    .slice(0, Math.max(10, input.limit));

  const questions = buildClassificationQuestions(
    recommended,
    understanding,
    input.attributes,
    queryText,
  );

  // Vague kits/unknown products: never force filler recommendations.
  const finalRecommended =
    understanding.isKitOrSet &&
    !understanding.identityTokensTrusted &&
    recommended.every(
      (item) =>
        item.candidateLabel === "requires_more_information" ||
        item.matchingAttributes.every((attr) =>
          ["keyword_tokens", "synonym_terms", "partial_phrase"].includes(attr),
        ),
    )
      ? []
      : recommended;

  const finalRecommendedIds = new Set(
    finalRecommended.map((item) => item.row.id),
  );
  const mergedOther = [
    ...recommended.filter((item) => !finalRecommendedIds.has(item.row.id)),
    ...otherSearchResults,
  ]
    .filter(
      (item, index, arr) =>
        arr.findIndex((candidate) => candidate.row.id === item.row.id) ===
        index,
    )
    .slice(0, Math.max(10, input.limit));

  return {
    // Backward-compatible: candidates === recommended only (no weak noise).
    candidates: finalRecommended,
    recommended: finalRecommended,
    otherSearchResults: mergedOther,
    questions,
    understanding,
  };
}
