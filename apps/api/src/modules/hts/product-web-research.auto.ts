import type {
  ProductClassificationAttributes,
  ProductEnrichedProfile,
  ProductWebResearchTrigger,
} from "@clearentry/shared";
import { understandProduct } from "./product-understanding";

/**
 * Soft-merge provisional (draft) web findings into matching attributes.
 * Never writes confirmed classification attributes; marks evidence as unverified.
 */
export function attributesFromProvisionalProfile(
  profile: ProductEnrichedProfile,
  existing: ProductClassificationAttributes = {},
): ProductClassificationAttributes {
  const uncertainType =
    !profile.productType ||
    /unconfirmed|unknown/i.test(profile.productType);

  const notesParts = [
    existing.notes?.trim() || null,
    "Unverified web evidence (automatic research — not user-confirmed).",
    profile.productType && !uncertainType
      ? `Provisional product type: ${profile.productType}`
      : null,
    profile.intendedUse
      ? `Provisional intended use: ${profile.intendedUse}`
      : null,
    profile.components
      ? `Provisional components: ${profile.components}`
      : null,
    profile.acceptedSourceUrls.length
      ? `Provisional sources: ${profile.acceptedSourceUrls.slice(0, 5).join(" | ")}`
      : null,
  ].filter(Boolean);

  return {
    ...existing,
    // Prefer existing confirmed/user attributes; fill gaps only.
    productType:
      existing.productType?.trim() ||
      (!uncertainType ? profile.productType?.trim() : null) ||
      null,
    intendedUse:
      existing.intendedUse?.trim() ||
      profile.intendedUse?.trim() ||
      profile.primaryFunction?.trim() ||
      null,
    material: existing.material?.trim() || profile.material?.trim() || null,
    technicalSpecs:
      existing.technicalSpecs?.trim() ||
      profile.technicalCharacteristics?.trim() ||
      null,
    notes: notesParts.join("\n") || existing.notes || null,
  };
}

export function localResearchIsInsufficient(input: {
  productName: string | null;
  description: string;
  attributes?: ProductClassificationAttributes;
}): {
  insufficient: boolean;
  reasons: string[];
} {
  const queryText = [input.productName, input.description]
    .filter(Boolean)
    .join(" ")
    .trim();
  const understanding = understandProduct({
    description: queryText || input.description,
    attributes: input.attributes,
  });
  const reasons: string[] = [];

  if (!understanding.identityTokensTrusted) {
    reasons.push("Product identity tokens are not trusted from local text alone.");
  }
  if (understanding.isKitOrSet) {
    reasons.push("Product appears to be a kit/set with unknown contents.");
  }
  if (
    /unknown|unconfirmed|ambiguous/i.test(understanding.mainProductType) ||
    understanding.mainProductType.toLowerCase() === "unknown article"
  ) {
    reasons.push("Local engine could not identify a clear product type.");
  }
  if (understanding.missingCriticalInformation.length > 0) {
    reasons.push(
      `Missing characteristics: ${understanding.missingCriticalInformation.slice(0, 3).join("; ")}`,
    );
  }
  if (understanding.ambiguities.length > 0) {
    reasons.push("Ambiguous commercial wording detected.");
  }

  return { insufficient: reasons.length > 0, reasons };
}

export function shouldScheduleAutomaticResearch(input: {
  automaticEnabled: boolean;
  providerConfigured: boolean;
  trigger: ProductWebResearchTrigger;
  hasConfirmedProfile: boolean;
  confirmedSnapshotMatches: boolean;
  hasActiveRun: boolean;
  hasFreshCompletedForFingerprint: boolean;
  localInsufficient: boolean;
  force?: boolean;
}): { schedule: boolean; skipReason: string | null; notConfigured: boolean } {
  if (input.force && input.trigger === "manual_retry") {
    if (!input.providerConfigured) {
      return {
        schedule: false,
        skipReason: "Brave Search API is not configured.",
        notConfigured: true,
      };
    }
    return { schedule: true, skipReason: null, notConfigured: false };
  }

  if (!input.automaticEnabled) {
    return {
      schedule: false,
      skipReason: "Automatic Product Research is disabled.",
      notConfigured: false,
    };
  }

  if (!input.providerConfigured) {
    return {
      schedule: false,
      skipReason:
        "Online research is not configured. Local HTS matching continues.",
      notConfigured: true,
    };
  }

  if (input.hasActiveRun) {
    return {
      schedule: false,
      skipReason: "Automatic research already pending or in progress.",
      notConfigured: false,
    };
  }

  if (input.hasConfirmedProfile && input.confirmedSnapshotMatches) {
    return {
      schedule: false,
      skipReason: "Confirmed enriched profile already covers this product text.",
      notConfigured: false,
    };
  }

  if (input.hasFreshCompletedForFingerprint) {
    return {
      schedule: false,
      skipReason: "Fresh cached research already exists for this fingerprint.",
      notConfigured: false,
    };
  }

  const alwaysTrigger =
    input.trigger === "hts_weak_candidates" ||
    input.trigger === "hts_ambiguous" ||
    input.trigger === "missing_characteristics" ||
    input.trigger === "product_import" ||
    input.trigger === "product_create" ||
    input.trigger === "product_update";

  if (alwaysTrigger && input.localInsufficient) {
    return { schedule: true, skipReason: null, notConfigured: false };
  }

  if (alwaysTrigger && !input.localInsufficient) {
    // Still research on import/create when type is clear but material missing
    // only if trigger is missing_characteristics; otherwise skip.
    if (input.trigger === "product_import" || input.trigger === "product_create") {
      // Prefer researching ambiguous commercial names; skip if local understanding is solid.
      return {
        schedule: false,
        skipReason: "Local product understanding is sufficient; research skipped.",
        notConfigured: false,
      };
    }
  }

  return {
    schedule: false,
    skipReason: "Automatic research not required for this product state.",
    notConfigured: false,
  };
}

export function classifyAutoRunOutcome(input: {
  providerAvailable: boolean;
  researchStatus: "completed" | "failed" | "unavailable";
  hasExactOrLikelyMatch: boolean;
  productType: string | null;
}): "completed" | "needs_review" | "failed" | "not_configured" {
  if (!input.providerAvailable || input.researchStatus === "unavailable") {
    return "not_configured";
  }
  if (input.researchStatus === "failed") {
    return "failed";
  }
  const uncertain =
    !input.productType || /unconfirmed|unknown/i.test(input.productType);
  if (!input.hasExactOrLikelyMatch || uncertain) {
    return "needs_review";
  }
  return "completed";
}
