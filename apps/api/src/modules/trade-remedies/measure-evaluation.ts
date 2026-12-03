import {
  normalizeHtsCode,
  type ApplicabilityStatus,
  type TariffMeasure,
} from "@clearentry/shared";

export function isDateWithinEffectivePeriod(
  entryDate: string | null | undefined,
  effectiveFrom: string | null | undefined,
  effectiveTo: string | null | undefined,
): "unknown" | "active" | "future" | "expired" {
  if (!entryDate) return "unknown";
  if (effectiveFrom && entryDate < effectiveFrom) return "future";
  if (effectiveTo && entryDate > effectiveTo) return "expired";
  if (!effectiveFrom && !effectiveTo) return "unknown";
  return "active";
}

export function countryMatchesScope(
  originCountry: string | null | undefined,
  countryScope: string | null | undefined,
): boolean | null {
  if (!originCountry?.trim()) return null;
  if (!countryScope?.trim()) return null;
  const origin = originCountry.trim().toLowerCase();
  const scopes = countryScope
    .split(/[;,|/]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  if (scopes.length === 0) return null;
  if (scopes.includes("all") || scopes.includes("worldwide")) return true;
  return scopes.some(
    (scope) =>
      origin === scope ||
      origin.includes(scope) ||
      scope.includes(origin) ||
      (scope === "cn" && (origin.includes("china") || origin === "prc")) ||
      (scope === "china" && (origin.includes("china") || origin === "cn" || origin === "prc")),
  );
}

export function htsMatchesScope(
  htsCode: string | null | undefined,
  htsScope: string | null | undefined,
): boolean | null {
  const productDigits = normalizeHtsCode(htsCode);
  if (!productDigits) return null;
  if (!htsScope?.trim()) return null;

  const scopes = htsScope
    .split(/[;,|]/)
    .map((part) => normalizeHtsCode(part.trim()))
    .filter((part): part is string => Boolean(part));
  if (scopes.length === 0) return null;

  return scopes.some(
    (scope) =>
      productDigits === scope ||
      productDigits.startsWith(scope) ||
      scope.startsWith(productDigits),
  );
}

export function evaluateMeasureApplicability(input: {
  measure: Pick<
    TariffMeasure,
    | "countryScope"
    | "htsScope"
    | "effectiveFrom"
    | "effectiveTo"
    | "legalConditions"
    | "exclusionNotes"
    | "dataStatus"
    | "cumulativeTreatment"
    | "rawRateExpression"
  >;
  htsCode: string | null | undefined;
  originCountry: string | null | undefined;
  entryDate: string | null | undefined;
  classificationConfirmed: boolean;
}): {
  status: ApplicabilityStatus;
  reasons: string[];
  missingInformation: string[];
} {
  const reasons: string[] = [];
  const missingInformation: string[] = [];

  if (!input.htsCode?.trim()) {
    missingInformation.push("HTS classification");
  }
  if (!input.originCountry?.trim()) {
    missingInformation.push("Country of origin");
  }
  if (!input.entryDate) {
    missingInformation.push("Applicable entry date");
  }
  if (!input.classificationConfirmed) {
    missingInformation.push("Confirmed HTS classification review");
  }

  if (input.measure.dataStatus === "unverified") {
    reasons.push(
      "Measure record is unverified. Manual confirmation against the official source is required.",
    );
  }
  if (input.measure.dataStatus === "superseded") {
    reasons.push("Measure record is marked superseded.");
  }
  if (input.measure.dataStatus === "historical") {
    reasons.push("Measure record is historical and may not apply to the entry date.");
  }

  const period = isDateWithinEffectivePeriod(
    input.entryDate,
    input.measure.effectiveFrom,
    input.measure.effectiveTo,
  );
  if (period === "expired") {
    return {
      status: "not_applicable_verified",
      reasons: [
        ...reasons,
        "Entry date is after the measure effective-to date.",
      ],
      missingInformation,
    };
  }
  if (period === "future") {
    return {
      status: "not_applicable_verified",
      reasons: [
        ...reasons,
        "Entry date is before the measure effective-from date.",
      ],
      missingInformation,
    };
  }
  if (period === "unknown") {
    missingInformation.push("Verified effective period relative to entry date");
  }

  const countryMatch = countryMatchesScope(
    input.originCountry,
    input.measure.countryScope,
  );
  if (countryMatch === false) {
    return {
      status: "not_applicable_verified",
      reasons: [
        ...reasons,
        "Country of origin is outside the stored country scope for this measure.",
      ],
      missingInformation,
    };
  }
  if (countryMatch === null && input.measure.countryScope) {
    missingInformation.push("Country-of-origin match confirmation");
  }
  if (countryMatch === true) {
    reasons.push("Country of origin matches the stored country scope.");
  }

  const htsMatch = htsMatchesScope(input.htsCode, input.measure.htsScope);
  if (htsMatch === false) {
    return {
      status: "not_applicable_verified",
      reasons: [
        ...reasons,
        "Product HTS code is outside the stored HTS scope for this measure.",
      ],
      missingInformation,
    };
  }
  if (htsMatch === null && input.measure.htsScope) {
    missingInformation.push("HTS scope match confirmation");
  }
  if (htsMatch === true) {
    reasons.push(
      "Product HTS overlaps the stored HTS scope. This is not proof of legal applicability.",
    );
  }

  if (input.measure.legalConditions?.trim()) {
    missingInformation.push("Legal condition evaluation");
    reasons.push("Legal conditions must be reviewed manually.");
  }
  if (input.measure.exclusionNotes?.trim()) {
    missingInformation.push("Exclusion / exemption evaluation");
    reasons.push("Exclusion notes are present and require manual review.");
  }
  if (input.measure.cumulativeTreatment === "unknown") {
    reasons.push(
      "Cumulative vs alternative treatment relative to other measures is unknown.",
    );
  }
  if (!input.measure.rawRateExpression?.trim()) {
    missingInformation.push("Supported additional duty rate expression");
  }

  if (missingInformation.length > 0) {
    return {
      status:
        countryMatch === true || htsMatch === true
          ? "requires_manual_review"
          : "requires_additional_information",
      reasons,
      missingInformation,
    };
  }

  // Even with no missing fields, code/country match alone never auto-verifies.
  return {
    status: "potentially_applicable",
    reasons: [
      ...reasons,
      "Potential match only. Applicability remains unverified until an authorized review records evidence.",
    ],
    missingInformation,
  };
}

export function tokenizeForLooseMatch(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 4);
}

export function descriptionsOverlap(
  productDescription: string,
  caseDescription: string,
): boolean {
  const productTokens = new Set(tokenizeForLooseMatch(productDescription));
  const caseTokens = tokenizeForLooseMatch(caseDescription);
  if (productTokens.size === 0 || caseTokens.length === 0) return false;
  let hits = 0;
  for (const token of caseTokens) {
    if (productTokens.has(token)) hits += 1;
  }
  return hits >= 2;
}
