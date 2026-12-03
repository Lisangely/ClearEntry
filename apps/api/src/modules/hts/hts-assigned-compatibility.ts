import {
  formatHtsCodeDisplay,
  isValidHtsFormat,
  normalizeHtsCode,
  type HtsAssignedValidationStatus,
} from "@clearentry/shared";
import {
  reconstructHierarchy,
  type HtsIndexRow,
} from "./hts-matching";
import {
  understandProduct,
  type ProductUnderstanding,
} from "./product-understanding";

export interface AssignedCodeCompatibilityInput {
  productName?: string | null;
  description: string;
  material?: string | null;
  intendedUse?: string | null;
  technicalSpecs?: string | null;
  submittedHtsCode: string;
  byNormalized: Map<string, HtsIndexRow>;
}

export interface AssignedCodeCompatibilityResult {
  status: HtsAssignedValidationStatus;
  explanation: string;
  supportingEvidence: string[];
  conflictingCharacteristics: string[];
  missingInformation: string[];
  officialSources: string[];
  officialDescription: string | null;
  hierarchyPath: string | null;
  normalizedSubmittedCode: string | null;
  existsInEdition: boolean;
  isCompleteStatistical: boolean;
  codeKind:
    | "ordinary_merchandise"
    | "chapter_98"
    | "chapter_99"
    | "heading_only"
    | "subheading_only"
    | "unknown";
  understanding: ProductUnderstanding;
  submittedRow: HtsIndexRow | null;
}

const STOPWORDS = new Set([
  "other",
  "whether",
  "including",
  "parts",
  "thereof",
  "articles",
  "similar",
  "with",
  "without",
  "and",
  "the",
  "for",
  "from",
  "into",
  "used",
  "uses",
  "use",
  "type",
  "kinds",
  "kind",
  "nesoi",
]);

function meaningfulTokens(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STOPWORDS.has(token));
}

function findExactOrPrefixRow(
  normalized: string,
  byNormalized: Map<string, HtsIndexRow>,
): HtsIndexRow | null {
  const exact = byNormalized.get(normalized);
  if (exact) return exact;
  // Prefer longest existing prefix in the edition.
  for (let len = normalized.length - (normalized.length % 2 === 0 ? 2 : 1); len >= 4; len -= 2) {
    const row = byNormalized.get(normalized.slice(0, len));
    if (row) return row;
  }
  return null;
}

function chapterOf(normalized: string | null) {
  if (!normalized || normalized.length < 2) return null;
  return normalized.slice(0, 2);
}

function headingOf(normalized: string | null) {
  if (!normalized || normalized.length < 4) return null;
  return normalized.slice(0, 4);
}

function detectFalseFriendConflicts(
  understanding: ProductUnderstanding,
  hierarchyLower: string,
  codeDescriptionLower: string,
): string[] {
  const conflicts: string[] = [];
  const combined = `${hierarchyLower} ${codeDescriptionLower}`;

  for (const term of understanding.avoidDescriptionTerms) {
    if (term.length >= 5 && combined.includes(term.toLowerCase())) {
      conflicts.push(
        `Official HTS text references "${term}", which Product Understanding treats as a false-friend for this product.`,
      );
    }
  }

  // Starter-motor sense vs commercial/protective products.
  if (
    /\bstarter\s+motors?\b|\bignition\s+magnetos?\b|\bstarting\s+equipment\b/i.test(
      combined,
    ) &&
    (understanding.categories.includes("protective_cases_and_covers") ||
      understanding.categories.includes("kits_and_sets") ||
      understanding.keywordRoles.some(
        (role) =>
          role.token === "starter" && role.role === "commercial_modifier",
      ))
  ) {
    conflicts.push(
      "The submitted HTS provision concerns starter motors / starting equipment, while the product is not identified as ignition or starter-motor merchandise.",
    );
  }

  if (
    understanding.categories.includes("protective_cases_and_covers") &&
    /\b(engines?|motors?|ignition|magnetos?|generators?)\b/i.test(combined) &&
    !/\b(case|cover|container|bag|pouch)\b/i.test(combined)
  ) {
    conflicts.push(
      `The product is identified as a ${understanding.mainProductType.toLowerCase()}, while the submitted provision describes mechanical/electrical equipment rather than a protective cover or case.`,
    );
  }

  return conflicts;
}

function headingPreferenceConflict(
  understanding: ProductUnderstanding,
  normalized: string,
): string | null {
  const heading = headingOf(normalized);
  const chapter = chapterOf(normalized);
  if (!heading || understanding.preferHeadingPrefixes.length === 0) {
    return null;
  }
  const matchesPreferred = understanding.preferHeadingPrefixes.some(
    (prefix) =>
      normalized.startsWith(prefix) ||
      heading.startsWith(prefix) ||
      (chapter != null && prefix.startsWith(chapter)),
  );
  if (matchesPreferred) return null;

  // Only treat as conflict when product identity is trusted and preferred
  // headings are specific (not empty/unknown).
  if (!understanding.identityTokensTrusted) return null;
  if (
    understanding.categories.includes("unknown") &&
    understanding.preferHeadingPrefixes.length === 0
  ) {
    return null;
  }

  // Strong conflict when chapter differs entirely from preferred prefixes.
  const preferredChapters = new Set(
    understanding.preferHeadingPrefixes.map((prefix) => prefix.slice(0, 2)),
  );
  if (chapter && preferredChapters.size > 0 && !preferredChapters.has(chapter)) {
    return `Product Understanding prefers headings beginning with ${understanding.preferHeadingPrefixes.join(", ")}, but the submitted code begins with ${heading}.`;
  }
  return null;
}

/**
 * Evaluate whether a submitted/assigned HTS code is compatible with the product.
 * Does not invent legal certainty — returns review-oriented statuses only.
 */
export function evaluateAssignedHtsCompatibility(
  input: AssignedCodeCompatibilityInput,
): AssignedCodeCompatibilityResult {
  const productText = [
    input.productName,
    input.description,
    input.material,
    input.intendedUse,
    input.technicalSpecs,
  ]
    .filter(Boolean)
    .join("\n");

  const understanding = understandProduct({
    description: productText || input.description,
    attributes: {
      productType: input.productName ?? null,
      material: input.material ?? null,
      intendedUse: input.intendedUse ?? null,
      technicalSpecs: input.technicalSpecs ?? null,
    },
  });

  const officialSources = [
    "USITC Harmonized Tariff Schedule (imported edition)",
    "ClearEntry Product Understanding (local retrieval aid)",
  ];

  if (!input.submittedHtsCode?.trim()) {
    return {
      status: "insufficient_information",
      explanation: "No HTS code is assigned to this product.",
      supportingEvidence: [],
      conflictingCharacteristics: [],
      missingInformation: ["Assigned HTS code"],
      officialSources,
      officialDescription: null,
      hierarchyPath: null,
      normalizedSubmittedCode: null,
      existsInEdition: false,
      isCompleteStatistical: false,
      codeKind: "unknown",
      understanding,
      submittedRow: null,
    };
  }

  if (!isValidHtsFormat(input.submittedHtsCode)) {
    return {
      status: "invalid_not_found",
      explanation:
        "The submitted HTS code is malformed. Expected 4–10 digits (commonly ####.##.##.##).",
      supportingEvidence: [],
      conflictingCharacteristics: [
        `Submitted value "${input.submittedHtsCode}" failed format checks.`,
      ],
      missingInformation: [],
      officialSources,
      officialDescription: null,
      hierarchyPath: null,
      normalizedSubmittedCode: normalizeHtsCode(input.submittedHtsCode),
      existsInEdition: false,
      isCompleteStatistical: false,
      codeKind: "unknown",
      understanding,
      submittedRow: null,
    };
  }

  const normalized = normalizeHtsCode(input.submittedHtsCode)!;
  const exact = input.byNormalized.get(normalized) ?? null;
  const nearest = exact ?? findExactOrPrefixRow(normalized, input.byNormalized);
  const existsInEdition = Boolean(exact);
  const hierarchyPath = nearest
    ? reconstructHierarchy(nearest, input.byNormalized)
    : null;
  const officialDescription = exact?.description ?? nearest?.description ?? null;
  const hierarchyLower = (hierarchyPath ?? "").toLowerCase();
  const descriptionLower = (officialDescription ?? "").toLowerCase();

  let codeKind: AssignedCodeCompatibilityResult["codeKind"] = "ordinary_merchandise";
  if (normalized.startsWith("98")) codeKind = "chapter_98";
  else if (normalized.startsWith("99")) codeKind = "chapter_99";
  else if (normalized.length <= 4) codeKind = "heading_only";
  else if (normalized.length === 6) codeKind = "subheading_only";

  const isCompleteStatistical = normalized.length === 10 && existsInEdition;

  if (!existsInEdition && !nearest) {
    return {
      status: "invalid_not_found",
      explanation:
        "The submitted HTS code was not found in the active imported USITC edition.",
      supportingEvidence: [],
      conflictingCharacteristics: [
        `Code ${formatHtsCodeDisplay(normalized)} does not exist in the selected edition.`,
      ],
      missingInformation: [],
      officialSources,
      officialDescription: null,
      hierarchyPath: null,
      normalizedSubmittedCode: normalized,
      existsInEdition: false,
      isCompleteStatistical: false,
      codeKind,
      understanding,
      submittedRow: null,
    };
  }

  if (!existsInEdition && nearest) {
    // Code digits not exact — may be outdated suffix or incomplete entry.
    const status: HtsAssignedValidationStatus =
      normalized.length < 10 ? "insufficient_information" : "outdated_code";
    return {
      status,
      explanation:
        status === "outdated_code"
          ? `Code ${formatHtsCodeDisplay(normalized)} was not found exactly in the active edition. A related provision ${nearest.htsCode} exists — confirm whether the statistical suffix changed between editions.`
          : `Code ${formatHtsCodeDisplay(normalized)} is incomplete for U.S. statistical reporting. Nearest related provision in the edition is ${nearest.htsCode}.`,
      supportingEvidence: [
        `Nearest related official description: ${nearest.description}`,
      ],
      conflictingCharacteristics: [],
      missingInformation:
        normalized.length < 10
          ? ["Complete 10-digit statistical reporting number"]
          : ["Confirm code against the applicable HTS edition/date"],
      officialSources,
      officialDescription: nearest.description,
      hierarchyPath,
      normalizedSubmittedCode: normalized,
      existsInEdition: false,
      isCompleteStatistical: false,
      codeKind,
      understanding,
      submittedRow: nearest,
    };
  }

  if (codeKind === "chapter_99" || codeKind === "chapter_98") {
    return {
      status: "manual_review_required",
      explanation:
        codeKind === "chapter_99"
          ? "The submitted code is a Chapter 99 additional tariff / temporary provision. It is not interchangeable with an ordinary merchandise classification for the product itself."
          : "The submitted code is a Chapter 98 special classification provision. Confirm whether it is intended as an additional/special provision rather than the product's ordinary classification.",
      supportingEvidence: [
        officialDescription
          ? `Official description: ${officialDescription}`
          : "Code exists in the imported edition.",
      ],
      conflictingCharacteristics: [],
      missingInformation: [
        "Ordinary merchandise HTS classification for the product",
        "Confirmation of whether Chapter 98/99 is intentionally claimed",
      ],
      officialSources,
      officialDescription,
      hierarchyPath,
      normalizedSubmittedCode: normalized,
      existsInEdition: true,
      isCompleteStatistical,
      codeKind,
      understanding,
      submittedRow: exact,
    };
  }

  if (normalized.length < 10) {
    return {
      status: "insufficient_information",
      explanation: `Submitted code ${formatHtsCodeDisplay(normalized)} exists but is not a complete 10-digit U.S. statistical reporting number (${normalized.length} digits).`,
      supportingEvidence: [
        officialDescription
          ? `Official description: ${officialDescription}`
          : "Code exists at a higher hierarchical level.",
      ],
      conflictingCharacteristics: [],
      missingInformation: [
        "Complete 10-digit statistical suffix",
        ...understanding.missingCriticalInformation,
      ],
      officialSources,
      officialDescription,
      hierarchyPath,
      normalizedSubmittedCode: normalized,
      existsInEdition: true,
      isCompleteStatistical: false,
      codeKind:
        normalized.length <= 4
          ? "heading_only"
          : normalized.length === 6
            ? "subheading_only"
            : codeKind,
      understanding,
      submittedRow: exact,
    };
  }

  const conflicts = detectFalseFriendConflicts(
    understanding,
    hierarchyLower,
    descriptionLower,
  );
  const headingConflict = headingPreferenceConflict(understanding, normalized);
  if (headingConflict) conflicts.push(headingConflict);

  const productTokens = new Set(
    meaningfulTokens(
      [
        understanding.mainProductType,
        understanding.primaryFunction,
        understanding.targetObject ?? "",
        input.productName ?? "",
        input.description,
      ].join(" "),
    ),
  );
  const htsTokens = meaningfulTokens(`${officialDescription} ${hierarchyPath}`);
  const overlap = htsTokens.filter((token) => productTokens.has(token));

  // Identity mismatch: trusted product identity with zero meaningful overlap
  // and chapter-level conflict evidence.
  const strongIdentity =
    understanding.identityTokensTrusted &&
    understanding.mainProductType.length > 3 &&
    !understanding.categories.includes("unknown");

  if (conflicts.length > 0) {
    const primaryConflict = conflicts[0]!;
    return {
      status: "potential_mismatch",
      explanation: `Potential HTS Mismatch: ${primaryConflict}`,
      supportingEvidence: [
        `Product identity: ${understanding.mainProductType}`,
        `Primary function: ${understanding.primaryFunction}`,
        officialDescription
          ? `Submitted HTS description: ${officialDescription}`
          : "Submitted code exists in the edition.",
        hierarchyPath ? `Hierarchy: ${hierarchyPath}` : "",
      ].filter(Boolean),
      conflictingCharacteristics: conflicts,
      missingInformation: understanding.missingCriticalInformation,
      officialSources,
      officialDescription,
      hierarchyPath,
      normalizedSubmittedCode: normalized,
      existsInEdition: true,
      isCompleteStatistical,
      codeKind,
      understanding,
      submittedRow: exact,
    };
  }

  if (
    strongIdentity &&
    overlap.length === 0 &&
    htsTokens.length >= 2 &&
    productTokens.size >= 2
  ) {
    return {
      status: "potential_mismatch",
      explanation: `Potential HTS Mismatch: The submitted HTS provision ("${officialDescription}") does not share meaningful product-identity terms with "${understanding.mainProductType}" / "${input.description}". Shared generic commercial wording alone is not treated as evidence of compatibility.`,
      supportingEvidence: [
        `Product identity: ${understanding.mainProductType}`,
        `Primary function: ${understanding.primaryFunction}`,
        hierarchyPath ? `Hierarchy: ${hierarchyPath}` : "",
      ].filter(Boolean),
      conflictingCharacteristics: [
        "Little or no overlap between product identity tokens and the official HTS hierarchy description.",
      ],
      missingInformation: understanding.missingCriticalInformation,
      officialSources,
      officialDescription,
      hierarchyPath,
      normalizedSubmittedCode: normalized,
      existsInEdition: true,
      isCompleteStatistical,
      codeKind,
      understanding,
      submittedRow: exact,
    };
  }

  if (
    understanding.missingCriticalInformation.length > 0 &&
    overlap.length < 2
  ) {
    return {
      status: "insufficient_information",
      explanation:
        "The submitted code exists, but available product facts are insufficient to assess compatibility with confidence.",
      supportingEvidence: [
        officialDescription
          ? `Official description: ${officialDescription}`
          : "Code exists in the imported edition.",
      ],
      conflictingCharacteristics: [],
      missingInformation: understanding.missingCriticalInformation,
      officialSources,
      officialDescription,
      hierarchyPath,
      normalizedSubmittedCode: normalized,
      existsInEdition: true,
      isCompleteStatistical,
      codeKind,
      understanding,
      submittedRow: exact,
    };
  }

  if (understanding.ambiguities.length > 0 && overlap.length < 2) {
    return {
      status: "manual_review_required",
      explanation:
        "Competing interpretations or ambiguous product facts require manual classification review. The submitted code was not rejected automatically.",
      supportingEvidence: [
        officialDescription
          ? `Official description: ${officialDescription}`
          : "Code exists in the imported edition.",
        ...understanding.ambiguities.slice(0, 3),
      ],
      conflictingCharacteristics: [],
      missingInformation: understanding.missingCriticalInformation,
      officialSources,
      officialDescription,
      hierarchyPath,
      normalizedSubmittedCode: normalized,
      existsInEdition: true,
      isCompleteStatistical,
      codeKind,
      understanding,
      submittedRow: exact,
    };
  }

  const supporting = [
    officialDescription
      ? `Official HTS description: ${officialDescription}`
      : "Code exists in the imported edition.",
    `Product identity: ${understanding.mainProductType}`,
    `Primary function: ${understanding.primaryFunction}`,
  ];
  if (overlap.length > 0) {
    supporting.push(
      `Shared meaningful terms with official text: ${overlap.slice(0, 8).join(", ")}`,
    );
  }
  if (
    understanding.preferHeadingPrefixes.some((prefix) =>
      normalized.startsWith(prefix),
    )
  ) {
    supporting.push(
      `Submitted heading aligns with preferred retrieval prefixes (${understanding.preferHeadingPrefixes.join(", ")}).`,
    );
  }

  return {
    status: "plausible_review_required",
    explanation:
      "Plausible — Review Required: The submitted code exists in the imported USITC edition and is compatible with available product facts, but automated analysis does not conclusively establish legal classification correctness.",
    supportingEvidence: supporting,
    conflictingCharacteristics: [],
    missingInformation: understanding.missingCriticalInformation,
    officialSources: [
      ...officialSources,
      "General Rules of Interpretation still require human legal review",
    ],
    officialDescription,
    hierarchyPath,
    normalizedSubmittedCode: normalized,
    existsInEdition: true,
    isCompleteStatistical,
    codeKind,
    understanding,
    submittedRow: exact,
  };
}
