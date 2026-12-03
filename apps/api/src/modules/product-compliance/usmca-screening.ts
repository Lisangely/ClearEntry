import {
  USMCA_CBP_FAQ_URL,
  type ProductComplianceEvidenceType,
  type UsmcaReviewStatus,
} from "@clearentry/shared";

export interface UsmcaScreeningInput {
  countryOfOrigin: string;
  preferentialTreatmentClaimed?: boolean | null;
  hasUsmcaCertificateDocument?: boolean;
  hasTaxCertificateDocument?: boolean;
}

export interface UsmcaScreeningResult {
  shouldWarn: boolean;
  fingerprint: string;
  evidenceType: ProductComplianceEvidenceType;
  usmcaStatus: UsmcaReviewStatus;
  explanation: string;
  missingInformation: string[];
  sourceReferences: string[];
  details: Record<string, unknown>;
}

function normalizeCountry(value: string) {
  const trimmed = value.trim().toLowerCase();
  if (["ca", "can", "canada"].includes(trimmed)) return "CA";
  if (["mx", "mex", "mexico"].includes(trimmed)) return "MX";
  if (["us", "usa", "united states", "united states of america"].includes(trimmed)) {
    return "US";
  }
  return trimmed.toUpperCase();
}

export function screenUsmcaRelevance(
  input: UsmcaScreeningInput,
): UsmcaScreeningResult {
  const country = normalizeCountry(input.countryOfOrigin || "");
  const usmcaParty = country === "CA" || country === "MX" || country === "US";
  const claimed = Boolean(input.preferentialTreatmentClaimed);
  const hasCert = Boolean(input.hasUsmcaCertificateDocument);

  // Tax certificates must never satisfy USMCA certification.
  if (input.hasTaxCertificateDocument && !hasCert && !usmcaParty && !claimed) {
    return {
      shouldWarn: false,
      fingerprint: "usmca:tax_only_ignored",
      evidenceType: "manual",
      usmcaStatus: "not_applicable",
      explanation:
        "A tax certificate is present but is separate from USMCA Certification of Origin and does not create USMCA eligibility.",
      missingInformation: [],
      sourceReferences: [USMCA_CBP_FAQ_URL],
      details: { taxCertificateSeparate: true },
    };
  }

  if (!usmcaParty && !claimed && !hasCert) {
    return {
      shouldWarn: false,
      fingerprint: "usmca:not_relevant",
      evidenceType: "inferred",
      usmcaStatus: "not_applicable",
      explanation:
        "Country of origin is outside USMCA parties and no preferential USMCA claim or USMCA certificate was indicated.",
      missingInformation: [],
      sourceReferences: [USMCA_CBP_FAQ_URL],
      details: { country },
    };
  }

  if (hasCert) {
    return {
      shouldWarn: true,
      fingerprint: "usmca:cert_uploaded",
      evidenceType: "manual",
      usmcaStatus: "certification_uploaded",
      explanation:
        "A USMCA Certification of Origin document is associated with the shipment. Uploading a certificate does not automatically confirm preferential eligibility — review certification data and rules of origin.",
      missingInformation: [
        "Rules of origin verification",
        "Certification data completeness review",
      ],
      sourceReferences: [USMCA_CBP_FAQ_URL],
      details: {
        country,
        taxCertificateSeparate: Boolean(input.hasTaxCertificateDocument),
      },
    };
  }

  if (claimed) {
    return {
      shouldWarn: true,
      fingerprint: "usmca:preferential_claimed",
      evidenceType: "manual",
      usmcaStatus: "certification_requested",
      explanation:
        "Preferential USMCA treatment appears to be under consideration. A USMCA Certification of Origin (separate from tax certificates and metal worksheets) may be required. Goods do not qualify merely because they ship from Canada or Mexico.",
      missingInformation: [
        "USMCA Certification of Origin",
        "Producer / origin criteria support",
      ],
      sourceReferences: [USMCA_CBP_FAQ_URL],
      details: { country },
    };
  }

  return {
    shouldWarn: true,
    fingerprint: `usmca:origin_${country}`,
    evidenceType: "inferred",
    usmcaStatus: "potentially_relevant",
    explanation:
      "Country of origin involves a USMCA party. Preferential treatment is not assumed. Evaluate whether a USMCA Certification of Origin is needed if preferential duty treatment will be claimed.",
    missingInformation: [
      "Whether preferential treatment will be claimed",
      "USMCA Certification of Origin if claiming preference",
    ],
    sourceReferences: [USMCA_CBP_FAQ_URL],
    details: { country },
  };
}
