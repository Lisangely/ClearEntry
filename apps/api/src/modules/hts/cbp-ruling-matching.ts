import type {
  CbpRulingSimilarityLabel,
  ProductClassificationAttributes,
} from "@clearentry/shared";
import type { ProductUnderstanding } from "./product-understanding";

export interface RulingMatchFacts {
  rulingNumber: string;
  productDescription: string;
  productType?: string | null;
  materials?: string | null;
  intendedUse?: string | null;
  technicalCharacteristics?: string | null;
  htsCode?: string | null;
  status: string;
}

export interface RulingMatchResult {
  rulingNumber: string;
  similarityLabel: CbpRulingSimilarityLabel;
  factualSimilarities: string[];
  factualDifferences: string[];
  relevanceExplanation: string;
  relevanceScore: number;
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9%./\-\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(value: string | null | undefined): string[] {
  if (!value?.trim()) return [];
  return [
    ...new Set(
      normalize(value)
        .split(" ")
        .filter((token) => token.length >= 3),
    ),
  ];
}

function overlap(a: string[], b: string[]): string[] {
  const setB = new Set(b);
  return a.filter((token) => setB.has(token));
}

/**
 * Compare a product understanding/profile against a stored CBP ruling.
 * Similarity is factual research aid only — never legally controlling.
 */
export function compareProductToRuling(input: {
  understanding: ProductUnderstanding;
  attributes?: ProductClassificationAttributes;
  ruling: RulingMatchFacts;
}): RulingMatchResult {
  const { understanding, ruling } = input;
  const attributes = input.attributes ?? {};
  const similarities: string[] = [];
  const differences: string[] = [];

  const productTokens = tokens(
    [
      understanding.mainProductType,
      understanding.primaryFunction,
      understanding.rawDescription,
      attributes.productType,
      attributes.technicalSpecs,
    ]
      .filter(Boolean)
      .join(" "),
  );
  const rulingTokens = tokens(
    [
      ruling.productDescription,
      ruling.productType,
      ruling.technicalCharacteristics,
    ]
      .filter(Boolean)
      .join(" "),
  );
  const shared = overlap(productTokens, rulingTokens);
  if (shared.length > 0) {
    similarities.push(`Shared descriptive terms: ${shared.slice(0, 8).join(", ")}`);
  }

  // Target-object trap: ruling about the protected device itself is not a strong match.
  if (
    understanding.targetObject &&
    normalize(ruling.productDescription).includes(
      normalize(understanding.targetObject),
    ) &&
    !normalize(ruling.productDescription).includes("cover") &&
    !normalize(ruling.productDescription).includes("case") &&
    !normalize(ruling.productDescription).includes("protector") &&
    !normalize(ruling.productDescription).includes("holder") &&
    !normalize(ruling.productDescription).includes("mount")
  ) {
    differences.push(
      `Ruling appears focused on the target object ("${understanding.targetObject}") rather than a protective/support article.`,
    );
  }

  const productMaterial =
    understanding.explicitMaterial || attributes.material || null;
  if (productMaterial && ruling.materials) {
    const matProduct = tokens(productMaterial);
    const matRuling = tokens(ruling.materials);
    const matShared = overlap(matProduct, matRuling);
    if (matShared.length > 0) {
      similarities.push(`Material overlap: ${matShared.join(", ")}`);
    } else {
      differences.push(
        `Material differs or is not aligned (product: ${productMaterial}; ruling: ${ruling.materials}).`,
      );
    }
  } else if (!productMaterial && !ruling.materials) {
    differences.push("Material is unknown on both sides — insufficient for material comparison.");
  } else if (!productMaterial) {
    differences.push("Product material is not confirmed; cannot confirm material comparability.");
  }

  const productUse =
    attributes.intendedUse || understanding.intendedUse || understanding.primaryFunction;
  if (productUse && ruling.intendedUse) {
    const useShared = overlap(tokens(productUse), tokens(ruling.intendedUse));
    if (useShared.length > 0) {
      similarities.push(`Intended-use overlap: ${useShared.join(", ")}`);
    } else {
      differences.push("Intended use wording does not clearly align.");
    }
  }

  if (
    understanding.categories.includes("protective_cases_and_covers") &&
    /(cover|case|protector|sleeve|folio)/.test(normalize(ruling.productDescription))
  ) {
    similarities.push("Ruling merchandise appears to be a cover/case-type article.");
  }

  if (
    ruling.status === "revoked" ||
    ruling.status === "superseded"
  ) {
    differences.push(
      `Ruling status is ${ruling.status}; treat as historical evidence requiring verification.`,
    );
  }

  let score = Math.min(40, shared.length * 4) + similarities.length * 8;
  score -= differences.length * 10;
  score = Math.max(0, Math.min(100, score));

  let similarityLabel: CbpRulingSimilarityLabel = "insufficient_information";
  if (
    differences.some((item) => item.includes("target object")) &&
    similarities.length === 0
  ) {
    similarityLabel = "not_comparable";
  } else if (
    differences.some((item) => item.includes("Material differs")) &&
    similarities.length <= 1
  ) {
    similarityLabel = "material_differences_identified";
  } else if (
    similarities.length >= 3 &&
    !differences.some((item) => item.includes("target object")) &&
    score >= 55
  ) {
    similarityLabel = "highly_comparable_facts";
  } else if (similarities.length >= 1 && score >= 30) {
    similarityLabel = "potentially_comparable";
  } else if (similarities.length === 0 && differences.length === 0) {
    similarityLabel = "insufficient_information";
  } else if (score < 20) {
    similarityLabel = "not_comparable";
  } else {
    similarityLabel = "insufficient_information";
  }

  const relevanceExplanation = [
    `Factual comparison only — ruling ${ruling.rulingNumber} is not automatically controlling for this product.`,
    similarities.length
      ? `Similarities: ${similarities.join(" ")}`
      : "No strong factual similarities identified from stored ruling fields.",
    differences.length
      ? `Differences / gaps: ${differences.join(" ")}`
      : "No explicit factual conflicts recorded from available fields.",
  ].join(" ");

  return {
    rulingNumber: ruling.rulingNumber,
    similarityLabel,
    factualSimilarities: similarities,
    factualDifferences: differences,
    relevanceExplanation,
    relevanceScore: score,
  };
}
