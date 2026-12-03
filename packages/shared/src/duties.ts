import { z } from "zod";

export const DUTY_RATE_TYPES = [
  "ad_valorem",
  "free",
  "specific",
  "compound",
  "special_conditional",
  "unsupported",
  "missing",
] as const;
export const dutyRateTypeSchema = z.enum(DUTY_RATE_TYPES);
export type DutyRateType = z.infer<typeof dutyRateTypeSchema>;

export const DUTY_CALCULATION_STATUSES = [
  "not_calculated",
  "ready_for_review",
  "requires_additional_information",
  "requires_additional_duty_review",
  "partial_estimate",
  "reviewed",
  "approved_estimate",
  "stale",
] as const;
export const dutyCalculationStatusSchema = z.enum(DUTY_CALCULATION_STATUSES);
export type DutyCalculationStatus = z.infer<typeof dutyCalculationStatusSchema>;

export const createDutyEstimateSchema = z.object({
  htsCode: z.string().trim().min(1).max(20).optional(),
  htsEditionId: z.string().trim().min(1).optional(),
  originCountry: z.string().trim().min(1).max(100),
  customsValueMajor: z.coerce.number().positive("Customs value must be greater than 0"),
  currency: z
    .string()
    .trim()
    .length(3)
    .transform((value) => value.toUpperCase()),
  entryDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Entry date must be YYYY-MM-DD")
    .optional()
    .nullable(),
  notes: z.string().trim().max(2000).nullable().optional(),
});
export type CreateDutyEstimateInput = z.infer<typeof createDutyEstimateSchema>;

export const reviewDutyEstimateSchema = z.object({
  calculationStatus: dutyCalculationStatusSchema.optional(),
  reviewNotes: z.string().trim().max(2000).nullable().optional(),
  manualBaseDutyMajor: z.coerce.number().nonnegative().nullable().optional(),
  overrideReason: z.string().trim().max(1000).nullable().optional(),
});
export type ReviewDutyEstimateInput = z.infer<typeof reviewDutyEstimateSchema>;

export interface ParsedDutyRate {
  type: DutyRateType;
  /** Basis points where 100 = 1%. Only for ad_valorem. */
  rateBps: number | null;
  raw: string;
  message: string;
}

export interface DutyEstimate {
  id: string;
  shipmentId: string;
  productId: string;
  htsCode: string;
  htsEditionId: string | null;
  htsEditionLabel: string | null;
  originCountry: string;
  customsValue: number;
  currency: string;
  entryDate: string | null;
  generalRateRaw: string | null;
  rateType: DutyRateType;
  baseDutyAmount: number | null;
  additionalDutyAmount: number | null;
  estimatedTotalDuty: number | null;
  calculationStatus: DutyCalculationStatus;
  calculationNotes: string[];
  formula: string | null;
  additionalDutyStatus: string;
  reviewNotes: string | null;
  isStale: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DutyShipmentSummary {
  totalCustomsValue: number;
  estimatedBaseDuty: number | null;
  /** Only verified additional measures with supported rates. */
  identifiedAdditionalDuties: number | null;
  verifiedAdditionalDuties: number | null;
  unresolvedAdditionalMeasures: number;
  potentialAdcvdExposure: number;
  partialEstimatedDutyTotal: number | null;
  estimateLabel: string;
  itemsRequiringDutyReview: number;
  calculationCompleteness: "complete" | "partial" | "unavailable";
  currency: string;
  estimates: DutyEstimate[];
  disclaimer: string;
}

export interface DutyEstimateResponse {
  data: DutyEstimate;
}

export interface DutyShipmentSummaryResponse {
  data: DutyShipmentSummary;
}

export const DUTY_ESTIMATE_DISCLAIMER =
  "Duty estimates use published General-rate expressions from the selected USITC edition when supported. They are not a final determination of total import duty. Additional measures (including Chapter 99, Section 301/232, special programs, and AD/CVD) may apply and require separate review.";

/**
 * Classify a raw USITC duty expression without inventing applicability.
 */
export function parseDutyRateExpression(
  raw: string | null | undefined,
): ParsedDutyRate {
  const value = raw?.trim() ?? "";
  if (!value) {
    return {
      type: "missing",
      rateBps: null,
      raw: value,
      message: "No General duty rate is published on this HTS row.",
    };
  }

  if (/^free$/i.test(value)) {
    return {
      type: "free",
      rateBps: 0,
      raw: value,
      message: "Published General rate is Free.",
    };
  }

  const adValorem = value.match(/^(\d+(?:\.\d+)?)\s*%$/);
  if (adValorem) {
    const percent = Number(adValorem[1]);
    const rateBps = Math.round(percent * 100);
    return {
      type: "ad_valorem",
      rateBps,
      raw: value,
      message: `Ad valorem General rate ${value}.`,
    };
  }

  if (/free\s*\(/i.test(value)) {
    return {
      type: "special_conditional",
      rateBps: null,
      raw: value,
      message:
        "Special/conditional rate expression requires program eligibility review.",
    };
  }

  if (/[¢$]|\/\s*(kg|no\.?|doz|liter|each)/i.test(value) && /%/.test(value)) {
    return {
      type: "compound",
      rateBps: null,
      raw: value,
      message:
        "Compound duty expression requires manual review; automatic calculation is not supported.",
    };
  }

  if (/[¢$]|\/\s*(kg|no\.?|doz|liter|each)/i.test(value)) {
    return {
      type: "specific",
      rateBps: null,
      raw: value,
      message:
        "Specific duty expression requires quantity/unit inputs and manual review.",
    };
  }

  return {
    type: "unsupported",
    rateBps: null,
    raw: value,
    message:
      "Duty expression is not supported for automatic calculation. Manual duty review is required.",
  };
}

/** Base duty in minor units for supported ad valorem/free rates. */
export function calculateAdValoremDutyMinor(
  customsValueMinor: number,
  rateBps: number,
): number {
  if (!Number.isFinite(customsValueMinor) || customsValueMinor < 0) {
    return 0;
  }
  if (!Number.isFinite(rateBps) || rateBps < 0) {
    return 0;
  }
  return Math.round((customsValueMinor * rateBps) / 10_000);
}

export function dutyCalculationStatusLabel(status: DutyCalculationStatus) {
  switch (status) {
    case "not_calculated":
      return "Not Calculated";
    case "ready_for_review":
      return "Ready for Review";
    case "requires_additional_information":
      return "Requires Additional Information";
    case "requires_additional_duty_review":
      return "Requires Additional Duty Review";
    case "partial_estimate":
      return "Partial Estimate";
    case "reviewed":
      return "Reviewed";
    case "approved_estimate":
      return "Approved Estimate";
    case "stale":
      return "Stale";
    default:
      return status;
  }
}

export function dutyRateTypeLabel(type: DutyRateType) {
  switch (type) {
    case "ad_valorem":
      return "Ad Valorem";
    case "free":
      return "Free";
    case "specific":
      return "Specific";
    case "compound":
      return "Compound";
    case "special_conditional":
      return "Special Conditional";
    case "unsupported":
      return "Unsupported";
    case "missing":
      return "Missing";
    default:
      return type;
  }
}
