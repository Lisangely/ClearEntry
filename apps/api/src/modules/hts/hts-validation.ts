import {
  HTS_CLASSIFICATION_DISCLAIMER,
  formatHtsCodeDisplay,
  isValidHtsFormat,
  normalizeHtsCode,
  type HtsReferenceCode,
  type HtsValidationResult,
} from "@clearentry/shared";

function tokenize(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2);
}

export function buildConsistencyNotes(input: {
  productDescription: string | null | undefined;
  htsCode: string | null | undefined;
  reference: HtsReferenceCode | null;
}): string[] {
  const notes: string[] = [];
  const productDescription = input.productDescription?.trim() ?? "";
  const htsCode = input.htsCode?.trim() ?? "";

  if (!productDescription) {
    notes.push(
      "Product description is missing. Additional product details are required before classification can be confirmed.",
    );
  }

  if (!htsCode) {
    notes.push("No HTS code is assigned to this product.");
  }

  if (input.reference) {
    const level = input.reference.classificationLevel;
    if (level === "heading" || level === "subheading" || level === "chapter") {
      notes.push(
        `Selected code is a ${level}. A more specific tariff line or statistical suffix may be required.`,
      );
    }

    if (productDescription && input.reference.description) {
      const productTokens = new Set(tokenize(productDescription));
      const referenceTokens = tokenize(input.reference.description).filter(
        (token) =>
          ![
            "other",
            "whether",
            "including",
            "parts",
            "thereof",
            "articles",
            "similar",
          ].includes(token),
      );
      const overlap = referenceTokens.filter((token) =>
        productTokens.has(token),
      );
      if (
        referenceTokens.length >= 1 &&
        overlap.length === 0 &&
        productTokens.size > 0
      ) {
        notes.push(
          "Product description and official HTS description share little obvious wording. This is not proof of an incorrect classification, but additional review is recommended.",
        );
      }
    }
  }

  return notes;
}

export function validateHtsCodeAgainstReference(input: {
  htsCode: string | null | undefined;
  productDescription?: string | null;
  referenceDataAvailable: boolean;
  exactMatch: HtsReferenceCode | null;
  moreSpecificMatches?: HtsReferenceCode[];
}): HtsValidationResult {
  const consistencyBase = {
    productDescription: input.productDescription,
    htsCode: input.htsCode,
    reference: input.exactMatch,
  };

  if (!input.htsCode?.trim()) {
    return {
      status: "missing_hts_code",
      message: "HTS code is missing for this product.",
      normalizedCode: null,
      reference: null,
      existsInReference: false,
      consistencyNotes: buildConsistencyNotes(consistencyBase),
    };
  }

  if (!isValidHtsFormat(input.htsCode)) {
    return {
      status: "invalid_format",
      message:
        "HTS code format is invalid. Expected 4–10 digits, commonly written as ####.##.## or ####.##.##.##.",
      normalizedCode: normalizeHtsCode(input.htsCode),
      reference: null,
      existsInReference: false,
      consistencyNotes: buildConsistencyNotes(consistencyBase),
    };
  }

  const normalized = normalizeHtsCode(input.htsCode)!;

  if (!input.referenceDataAvailable) {
    return {
      status: "reference_data_unavailable",
      message:
        "No HTS reference edition is imported. Import official USITC data before validating code existence.",
      normalizedCode: normalized,
      reference: null,
      existsInReference: false,
      consistencyNotes: buildConsistencyNotes(consistencyBase),
    };
  }

  if (input.exactMatch) {
    const notes = buildConsistencyNotes({
      ...consistencyBase,
      reference: input.exactMatch,
    });
    const incompleteLevel =
      input.exactMatch.classificationLevel === "heading" ||
      input.exactMatch.classificationLevel === "subheading" ||
      input.exactMatch.classificationLevel === "chapter";

    if (incompleteLevel || notes.length > 0) {
      return {
        status: "needs_classification_review",
        message: incompleteLevel
          ? "Code exists in the reference edition but may not be at a complete tariff-line level for import classification."
          : "Code exists in the reference edition, but additional classification review is recommended.",
        normalizedCode: normalized,
        reference: input.exactMatch,
        existsInReference: true,
        consistencyNotes: [
          ...notes,
          HTS_CLASSIFICATION_DISCLAIMER,
        ],
      };
    }

    return {
      status: "valid_reference_code",
      message:
        "Code exists in the selected USITC reference edition. Existence is not proof of correct product classification.",
      normalizedCode: normalized,
      reference: input.exactMatch,
      existsInReference: true,
      consistencyNotes: [HTS_CLASSIFICATION_DISCLAIMER],
    };
  }

  const moreSpecific = input.moreSpecificMatches ?? [];
  if (moreSpecific.length > 0) {
    const example = moreSpecific[0]!;
    return {
      status: "needs_classification_review",
      message: `Code ${formatHtsCodeDisplay(normalized)} was not found as an exact reference row, but more specific codes such as ${example.htsCode} exist. Confirm the complete classification.`,
      normalizedCode: normalized,
      reference: example,
      existsInReference: false,
      consistencyNotes: [
        ...buildConsistencyNotes({
          ...consistencyBase,
          reference: example,
        }),
        HTS_CLASSIFICATION_DISCLAIMER,
      ],
    };
  }

  return {
    status: "code_not_found",
    message:
      "HTS code was not found in the selected USITC reference edition.",
    normalizedCode: normalized,
    reference: null,
    existsInReference: false,
    consistencyNotes: buildConsistencyNotes(consistencyBase),
  };
}
