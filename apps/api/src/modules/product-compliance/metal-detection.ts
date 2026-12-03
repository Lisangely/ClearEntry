import type {
  MetalContentStatus,
  ProductComplianceEvidenceType,
  ProductMaterialProfile,
} from "@clearentry/shared";

export interface MetalDetectionInput {
  description: string;
  productName?: string | null;
  technicalSpecs?: string | null;
  materialAttribute?: string | null;
  materialProfile?: ProductMaterialProfile | null;
  htsCode?: string | null;
}

export interface MetalDetectionResult {
  shouldWarn: boolean;
  fingerprint: string;
  evidenceType: ProductComplianceEvidenceType;
  metalStatus: MetalContentStatus;
  category: string;
  detectedMaterials: string[];
  explanation: string;
  missingInformation: string[];
  sourceReferences: string[];
  details: Record<string, unknown>;
}

const EXPLICIT_METAL_PATTERNS: Array<{
  label: string;
  category: "steel" | "aluminum" | "copper" | "iron" | "other_metal";
  pattern: RegExp;
}> = [
  { label: "stainless steel", category: "steel", pattern: /\bstainless\s+steel\b/i },
  { label: "carbon steel", category: "steel", pattern: /\bcarbon\s+steel\b/i },
  { label: "galvanized steel", category: "steel", pattern: /\bgalvanized\s+steel\b/i },
  { label: "steel", category: "steel", pattern: /\bsteel\b/i },
  { label: "cast iron", category: "iron", pattern: /\bcast\s+iron\b/i },
  { label: "iron", category: "iron", pattern: /\biron\b/i },
  { label: "aluminum", category: "aluminum", pattern: /\balumin(?:um|ium)\b/i },
  { label: "copper", category: "copper", pattern: /\bcopper\b/i },
  { label: "brass", category: "copper", pattern: /\bbrass\b/i },
  { label: "bronze", category: "copper", pattern: /\bbronze\b/i },
  { label: "sheet metal", category: "other_metal", pattern: /\bsheet\s+metal\b/i },
  { label: "metal alloy", category: "other_metal", pattern: /\bmetal\s+alloy\b/i },
  { label: "metal frame", category: "other_metal", pattern: /\bmetal\s+frame\b/i },
  { label: "metal", category: "other_metal", pattern: /\bmetal\b/i },
];

/**
 * Configurable product-category knowledge: common construction patterns.
 * Inferred only — never invents exact metal percentages.
 */
const INFERRED_METAL_CATEGORIES: Array<{
  id: string;
  pattern: RegExp;
  reason: string;
}> = [
  {
    id: "monitor_arm",
    pattern: /\bmonitor\s+(arm|mount|stand|bracket)\b|\bdesk\s+monitor\s+arm\b/i,
    reason:
      "Desktop monitor arms and mounts commonly contain metal structural components. Confirm the actual material composition and whether metal-content documentation is applicable.",
  },
  {
    id: "laptop_stand",
    pattern: /\blaptop\s+stand\b|\bnotebook\s+stand\b/i,
    reason:
      "Laptop stands often use aluminum or steel frames depending on the model. Material composition is not confirmed from the description alone.",
  },
  {
    id: "desk_mount_bracket",
    pattern: /\b(desk|wall)\s+(mount|bracket|clamp)\b|\bmounting\s+bracket\b/i,
    reason:
      "Desk and wall mounting brackets commonly use metal construction. Verify the actual material before concluding Section 232 reporting applicability.",
  },
  {
    id: "shelving_rack",
    pattern: /\b(metal\s+)?(shelving|shelf\s+unit|storage\s+rack|kitchen\s+rack)\b/i,
    reason:
      "Shelving and rack products frequently include metal frames or supports. Confirm composition from supplier documentation.",
  },
  {
    id: "hinge_fitting",
    pattern: /\b(hinge|pipe\s+fitting|steel\s+fitting|industrial\s+fitting)\b/i,
    reason:
      "Hinges and industrial fittings are commonly metal articles. Confirm metal type and content details.",
  },
  {
    id: "cookware_metal",
    pattern: /\b(cookware|frying\s+pan|saucepan)\b/i,
    reason:
      "Cookware may be aluminum, steel, or other metals. Confirm the construction material from product specifications.",
  },
  {
    id: "electrical_conductor",
    pattern: /\b(electrical\s+wire|copper\s+wire|conductor\s+cable)\b/i,
    reason:
      "Electrical conductors are often copper or aluminum. Confirm conductor metal and whether metal-content documentation applies.",
  },
  {
    id: "wall_mount",
    pattern: /\bwall\s+mount(?:ing)?\b|\bwallmount\b/i,
    reason:
      "Wall mounts commonly use metal brackets or arms. Confirm the actual construction material and whether metal-content documentation is applicable.",
  },
  {
    id: "docking_station",
    pattern: /\bdocking\s+station\b|\bdockingstation\b/i,
    reason:
      "Docking stations may include metal housings, brackets, or structural components. This is not confirmed from the product name alone — confirm material composition before treating metal content as established.",
  },
];

const NON_METAL_OVERRIDES: Array<{ pattern: RegExp; note: string }> = [
  {
    pattern:
      /\b(plastic\s+construction|all[-\s]?plastic|plastic\s+only|made\s+of\s+plastic|plastic\s+storage\s+container|plastic\s+container)\b/i,
    note: "Description indicates plastic construction.",
  },
  {
    pattern: /\b(cotton\s+shirt|cotton\s+t-?shirt|textile\s+apparel|fabric\s+only)\b/i,
    note: "Description indicates textile/apparel construction without metal cues.",
  },
];

function combinedText(input: MetalDetectionInput) {
  return [
    input.description,
    input.productName,
    input.technicalSpecs,
    input.materialAttribute,
    input.materialProfile?.materialComposition,
  ]
    .filter(Boolean)
    .join(" \n ");
}

function fromVerifiedProfile(
  profile: ProductMaterialProfile,
): MetalDetectionResult | null {
  const materials: string[] = [];
  if (profile.containsSteel === true) materials.push("steel");
  if (profile.containsAluminum === true) materials.push("aluminum");
  if (profile.containsCopper === true) materials.push("copper");
  if (profile.containsOtherMetal === true) materials.push("other_metal");

  if (materials.length === 0) {
    if (
      profile.containsSteel === false &&
      profile.containsAluminum === false &&
      profile.containsCopper === false &&
      profile.containsOtherMetal === false
    ) {
      return {
        shouldWarn: false,
        fingerprint: "metal:none_verified",
        evidenceType: "manual",
        metalStatus: "none_indicated",
        category: "none",
        detectedMaterials: [],
        explanation:
          "Verified material profile indicates no relevant steel, aluminum, copper, or other metal content.",
        missingInformation: [],
        sourceReferences: [],
        details: { source: "material_profile" },
      };
    }
    return null;
  }

  const incomplete =
    (profile.containsSteel === true && profile.steelPercentage == null) ||
    (profile.containsAluminum === true && profile.aluminumPercentage == null) ||
    (profile.containsCopper === true && profile.copperPercentage == null);

  return {
    shouldWarn: true,
    fingerprint: `metal:confirmed:${materials.sort().join("+")}`,
    evidenceType: "explicit",
    metalStatus: "confirmed",
    category: materials[0] ?? "other_metal",
    detectedMaterials: materials,
    explanation:
      "Relevant metal content is recorded on the product material profile. Review whether a Steel / Metal Content Worksheet or Section 232 documentation applies. This warning is advisory and does not apply tariffs automatically.",
    missingInformation: incomplete
      ? [
          "Metal content percentages (if applicable)",
          "Supporting supplier documentation",
          "Section 232 applicability confirmation",
        ]
      : [
          "Section 232 applicability confirmation",
          "Supporting worksheet / supplier documentation if required",
        ],
    sourceReferences: [],
    details: {
      source: "material_profile",
      verified: Boolean(profile.materialCompositionVerified),
    },
  };
}

export function detectMetalContent(
  input: MetalDetectionInput,
): MetalDetectionResult {
  if (input.materialProfile) {
    const fromProfile = fromVerifiedProfile(input.materialProfile);
    if (fromProfile) return fromProfile;
  }

  const text = combinedText(input);
  const lower = text.toLowerCase();

  for (const override of NON_METAL_OVERRIDES) {
    if (override.pattern.test(text) && !/\b(steel|aluminum|aluminium|copper|brass|bronze|iron|metal)\b/i.test(text)) {
      return {
        shouldWarn: false,
        fingerprint: "metal:override_non_metal",
        evidenceType: "explicit",
        metalStatus: "none_indicated",
        category: "none",
        detectedMaterials: [],
        explanation: `${override.note} No metal worksheet warning was generated from the description alone.`,
        missingInformation: [],
        sourceReferences: [],
        details: { override: true },
      };
    }
  }

  const explicitHits = EXPLICIT_METAL_PATTERNS.filter((item) =>
    item.pattern.test(text),
  );
  // Prefer longer/more specific labels already ordered above.
  const uniqueExplicit: typeof explicitHits = [];
  for (const hit of explicitHits) {
    if (
      uniqueExplicit.some(
        (existing) =>
          existing.category === hit.category &&
          existing.label.includes(hit.label),
      )
    ) {
      continue;
    }
    if (
      hit.label === "steel" &&
      uniqueExplicit.some((existing) => existing.category === "steel")
    ) {
      continue;
    }
    if (
      hit.label === "metal" &&
      uniqueExplicit.some((existing) => existing.category !== "other_metal")
    ) {
      continue;
    }
    uniqueExplicit.push(hit);
  }

  if (uniqueExplicit.length > 0) {
    const materials = [
      ...new Set(uniqueExplicit.map((item) => item.category)),
    ];
    const labels = uniqueExplicit.map((item) => item.label);
    const specificSteel = labels.some((label) =>
      /steel|iron/.test(label),
    );
    return {
      shouldWarn: true,
      fingerprint: `metal:explicit:${materials.sort().join("+")}`,
      evidenceType: "explicit",
      metalStatus: "confirmed",
      category: materials[0] ?? "other_metal",
      detectedMaterials: labels,
      explanation: specificSteel
        ? `Product text explicitly references ${labels.join(", ")}. May Need Steel Worksheet — confirm documentation needs and Section 232 applicability. Exact metal percentages were not invented.`
        : `Product text explicitly references ${labels.join(", ")}. Metal-content documentation may be relevant. The warning label uses the internal "May Need Steel Worksheet" business name; confirm the actual metal type and whether Section 232 reporting applies.`,
      missingInformation: [
        "Metal content percentages (if applicable)",
        "Country of melt/pour or smelt/cast when required",
        "Section 232 applicability review",
      ],
      sourceReferences: [],
      details: { matchedTerms: labels },
    };
  }

  for (const category of INFERRED_METAL_CATEGORIES) {
    if (!category.pattern.test(text)) continue;
    return {
      shouldWarn: true,
      fingerprint: `metal:inferred:${category.id}`,
      evidenceType: "inferred",
      metalStatus: "suspected",
      category: "suspected_metal",
      detectedMaterials: ["possible metal components"],
      explanation: `${category.reason} Do not treat inferred construction as confirmed steel content.`,
      missingInformation: [
        "Actual material composition",
        "Metal type (steel, aluminum, copper, or other)",
        "Metal content details / percentages if applicable",
        "Supplier confirmation",
      ],
      sourceReferences: [],
      details: {
        inferenceCategory: category.id,
        materialStatusLabel: "Suspected Metal Content",
      },
    };
  }

  // Weak HTS chapter hints (72/73/74/76) as supporting evidence only.
  const hts = (input.htsCode ?? "").replace(/\D/g, "");
  if (
    hts.startsWith("72") ||
    hts.startsWith("73") ||
    hts.startsWith("74") ||
    hts.startsWith("76")
  ) {
    return {
      shouldWarn: true,
      fingerprint: `metal:hts_chapter:${hts.slice(0, 2)}`,
      evidenceType: "verified_rule",
      metalStatus: "suspected",
      category: "hts_metal_chapter",
      detectedMaterials: ["possible metal article (HTS chapter hint)"],
      explanation:
        "The assigned HTS code falls in a chapter commonly associated with base metals or metal articles. This is supporting evidence only — confirm material composition and Section 232 applicability separately.",
      missingInformation: [
        "Confirmed material composition",
        "Section 232 applicability review",
      ],
      sourceReferences: [],
      details: { htsChapter: hts.slice(0, 2) },
    };
  }

  if (/\bplastic\b/i.test(lower) && !/\bmetal\b/i.test(lower)) {
    return {
      shouldWarn: false,
      fingerprint: "metal:plastic_unknown",
      evidenceType: "inferred",
      metalStatus: "unknown",
      category: "unknown",
      detectedMaterials: [],
      explanation:
        "Description mentions plastic. Internal metal components are not confirmed or ruled out. Material composition remains unknown; no steel worksheet warning was raised from this text alone.",
      missingInformation: ["Confirm whether any metal components are present"],
      sourceReferences: [],
      details: {},
    };
  }

  return {
    shouldWarn: false,
    fingerprint: "metal:none",
    evidenceType: "inferred",
    metalStatus: "none_indicated",
    category: "none",
    detectedMaterials: [],
    explanation:
      "No explicit metal terms and no configured product-category inference indicated relevant metal content.",
    missingInformation: [],
    sourceReferences: [],
    details: {},
  };
}
