import type {
  Chapter98EligibilityStatus,
  ReturnedGoodsStatus,
} from "@clearentry/shared";

export interface ReturnedGoodsEligibilityInput {
  isReturnedGoods: boolean;
  countryOfOrigin?: string | null;
  countryOfExport?: string | null;
  originalExportDate?: string | null;
  returnDate?: string | null;
  returnReason?: string | null;
  returnedGoodsStatus?: ReturnedGoodsStatus | string | null;
  evidence?: string[] | null;
  advancedInValueOrImproved?: boolean | null;
  repairedOrAlteredAbroad?: boolean | null;
  chapter98CodeValid?: boolean;
  importerDeclarationPresent?: boolean | null;
}

export interface ReturnedGoodsEligibilityResult {
  status: Chapter98EligibilityStatus;
  unresolvedRequirements: string[];
  explanation: string;
  autoCertified: false;
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value?.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isUsOrigin(country: string | null | undefined): boolean {
  const value = (country ?? "").trim().toLowerCase();
  return (
    value === "us" ||
    value === "usa" ||
    value === "united states" ||
    value === "united states of america"
  );
}

function yearsBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
}

/**
 * Code validity never equals eligibility. This function never auto-certifies.
 */
export function evaluateReturnedGoodsEligibility(
  input: ReturnedGoodsEligibilityInput,
): ReturnedGoodsEligibilityResult {
  if (!input.isReturnedGoods) {
    return {
      status: "not_applicable",
      unresolvedRequirements: [],
      explanation: "Product is not identified as returned goods.",
      autoCertified: false,
    };
  }

  if (input.chapter98CodeValid === false) {
    return {
      status: "validation_failed",
      unresolvedRequirements: ["Chapter 98 statistical code is invalid or not in the active edition."],
      explanation: "A Chapter 98 proposal cannot be eligible when the code fails catalog validation.",
      autoCertified: false,
    };
  }

  const unresolved: string[] = [];
  const originUs = isUsOrigin(input.countryOfOrigin);
  const exportDate = parseDate(input.originalExportDate);
  const returnDate = parseDate(input.returnDate) ?? new Date();

  if (input.advancedInValueOrImproved === true) {
    return {
      status: "not_eligible",
      unresolvedRequirements: [
        "Goods appear to have been advanced in value or improved in condition while abroad.",
      ],
      explanation:
        "9801.00.10 requires that the goods were not advanced in value or improved in condition while abroad. Another Chapter 98 provision may apply.",
      autoCertified: false,
    };
  }

  if (input.repairedOrAlteredAbroad === true) {
    unresolved.push(
      "Repairs, alterations, or processing abroad require review under 9801.00.10.12 or another special provision.",
    );
  }

  if (!exportDate) {
    unresolved.push("Original U.S. export date is required.");
  }
  if (!input.returnDate) {
    unresolved.push("Return date is required.");
  }
  if (!input.countryOfExport?.trim()) {
    unresolved.push("Country of export / return is required.");
  }

  const evidence = (input.evidence ?? []).map((item) => item.trim()).filter(Boolean);
  if (evidence.length === 0) {
    unresolved.push(
      "Supporting evidence is required (prior export documentation, original invoice, shipping records, or importer declaration).",
    );
  }
  if (input.importerDeclarationPresent !== true) {
    unresolved.push("Importer/shipper returned-goods declaration has not been confirmed.");
  }

  if (!originUs) {
    if (!exportDate) {
      unresolved.push(
        "Foreign-origin goods must show return within 3 years after U.S. export.",
      );
    } else if (yearsBetween(exportDate, returnDate) > 3) {
      return {
        status: "not_eligible",
        unresolvedRequirements: [
          "Foreign-origin goods were returned more than 3 years after export.",
        ],
        explanation:
          "9801.00.10 allows other (non-U.S.) products only when returned within 3 years after having been exported.",
        autoCertified: false,
      };
    }
  } else {
    unresolved.push(
      "U.S. origin alone does not establish 9801.00.10 eligibility; prior U.S. export and condition must be documented.",
    );
  }

  if (input.advancedInValueOrImproved == null) {
    unresolved.push(
      "Confirm the goods were not advanced in value or improved in condition while abroad.",
    );
  }

  const unique = [...new Set(unresolved)];
  if (unique.length === 0) {
    return {
      status: "needs_review",
      unresolvedRequirements: [
        "Authorized user approval is required before returned-goods treatment is certified.",
      ],
      explanation:
        "Available facts may support 9801.00.10, but ClearEntry does not automatically certify eligibility.",
      autoCertified: false,
    };
  }

  const missingCritical = unique.some((item) =>
    /export date|evidence|declaration|not advanced/i.test(item),
  );
  return {
    status: missingCritical ? "evidence_required" : "potentially_eligible",
    unresolvedRequirements: unique,
    explanation:
      "Returned-goods treatment remains conditional until evidence is reviewed and an authorized user approves eligibility.",
    autoCertified: false,
  };
}
