import {
  PRODUCT_COMPLIANCE_RULE_VERSION,
  productComplianceWarningTitle,
  type ProductComplianceEvidenceType,
  type ProductComplianceWarningType,
  type ProductMaterialProfile,
  type ProductClassificationAttributes,
} from "@clearentry/shared";
import { detectMetalContent } from "./metal-detection";
import { screenFdaJurisdiction } from "./fda-screening";
import { screenUsmcaRelevance } from "./usmca-screening";

export interface ProductComplianceEvaluationInput {
  productId: string;
  shipmentId: string;
  sku: string;
  description: string;
  /** Short commercial product name when stored separately from description. */
  productName?: string | null;
  htsCode?: string | null;
  countryOfOrigin: string;
  attributes?: ProductClassificationAttributes | null;
  materialProfile?: ProductMaterialProfile | null;
  preferentialTreatmentClaimed?: boolean | null;
  hasUsmcaCertificateDocument?: boolean;
  hasTaxCertificateDocument?: boolean;
}

export interface ComplianceWarningDraft {
  productId: string;
  shipmentId: string;
  warningType: ProductComplianceWarningType;
  fingerprint: string;
  title: string;
  explanation: string;
  evidenceType: ProductComplianceEvidenceType;
  status: "potential" | "requires_information";
  category: string | null;
  metalStatus: string | null;
  fdaCategory: string | null;
  usmcaStatus: string | null;
  missingInformation: string[];
  sourceReferences: string[];
  details: Record<string, unknown>;
  htsCode: string | null;
  ruleVersion: string;
}

export function evaluateProductCompliance(
  input: ProductComplianceEvaluationInput,
): ComplianceWarningDraft[] {
  const drafts: ComplianceWarningDraft[] = [];
  const attrs = input.attributes ?? {};

  const metal = detectMetalContent({
    description: input.description,
    productName: input.productName ?? attrs.productType,
    technicalSpecs: attrs.technicalSpecs,
    materialAttribute: attrs.material,
    materialProfile: input.materialProfile,
    htsCode: input.htsCode,
  });
  if (metal.shouldWarn) {
    drafts.push({
      productId: input.productId,
      shipmentId: input.shipmentId,
      warningType: "metal_worksheet",
      fingerprint: metal.fingerprint,
      title: productComplianceWarningTitle("metal_worksheet"),
      explanation: metal.explanation,
      evidenceType: metal.evidenceType,
      status:
        metal.missingInformation.length > 0
          ? "requires_information"
          : "potential",
      category: metal.category,
      metalStatus: metal.metalStatus,
      fdaCategory: null,
      usmcaStatus: null,
      missingInformation: metal.missingInformation,
      sourceReferences: metal.sourceReferences,
      details: {
        ...metal.details,
        detectedMaterials: metal.detectedMaterials,
        productSku: input.sku,
      },
      htsCode: input.htsCode ?? null,
      ruleVersion: PRODUCT_COMPLIANCE_RULE_VERSION,
    });
  }

  const fda = screenFdaJurisdiction({
    description: input.description,
    productName: attrs.productType,
    technicalSpecs: attrs.technicalSpecs,
    intendedUse: attrs.intendedUse,
    htsCode: input.htsCode,
  });
  if (fda.shouldWarn) {
    drafts.push({
      productId: input.productId,
      shipmentId: input.shipmentId,
      warningType: "fda_review",
      fingerprint: fda.fingerprint,
      title: productComplianceWarningTitle("fda_review"),
      explanation: fda.explanation,
      evidenceType: fda.evidenceType,
      status:
        fda.missingInformation.length > 0
          ? "requires_information"
          : "potential",
      category: fda.fdaCategory,
      metalStatus: null,
      fdaCategory: fda.fdaCategory,
      usmcaStatus: null,
      missingInformation: fda.missingInformation,
      sourceReferences: fda.sourceReferences,
      details: {
        ...fda.details,
        productSku: input.sku,
      },
      htsCode: input.htsCode ?? null,
      ruleVersion: PRODUCT_COMPLIANCE_RULE_VERSION,
    });
  }

  const usmca = screenUsmcaRelevance({
    countryOfOrigin: input.countryOfOrigin,
    preferentialTreatmentClaimed: input.preferentialTreatmentClaimed,
    hasUsmcaCertificateDocument: input.hasUsmcaCertificateDocument,
    hasTaxCertificateDocument: input.hasTaxCertificateDocument,
  });
  if (usmca.shouldWarn) {
    drafts.push({
      productId: input.productId,
      shipmentId: input.shipmentId,
      warningType: "usmca_origin",
      fingerprint: usmca.fingerprint,
      title: productComplianceWarningTitle("usmca_origin"),
      explanation: usmca.explanation,
      evidenceType: usmca.evidenceType,
      status:
        usmca.missingInformation.length > 0
          ? "requires_information"
          : "potential",
      category: "usmca",
      metalStatus: null,
      fdaCategory: null,
      usmcaStatus: usmca.usmcaStatus,
      missingInformation: usmca.missingInformation,
      sourceReferences: usmca.sourceReferences,
      details: {
        ...usmca.details,
        productSku: input.sku,
      },
      htsCode: input.htsCode ?? null,
      ruleVersion: PRODUCT_COMPLIANCE_RULE_VERSION,
    });
  }

  return drafts;
}
