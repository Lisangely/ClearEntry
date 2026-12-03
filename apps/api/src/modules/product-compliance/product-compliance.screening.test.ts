import { describe, expect, it } from "vitest";
import { detectMetalContent } from "./metal-detection";
import { screenFdaJurisdiction } from "./fda-screening";
import { screenUsmcaRelevance } from "./usmca-screening";
import { evaluateProductCompliance } from "./evaluate-product-compliance";

describe("metal content detection", () => {
  it("detects explicit stainless steel", () => {
    const result = detectMetalContent({
      description: "Stainless Steel Kitchen Rack",
    });
    expect(result.shouldWarn).toBe(true);
    expect(result.evidenceType).toBe("explicit");
    expect(result.metalStatus).toBe("confirmed");
    expect(result.detectedMaterials.join(" ")).toMatch(/stainless steel/i);
  });

  it("detects explicit aluminum", () => {
    const result = detectMetalContent({
      description: "Aluminum Extrusion Profile",
    });
    expect(result.shouldWarn).toBe(true);
    expect(result.detectedMaterials.join(" ")).toMatch(/aluminum/i);
  });

  it("detects explicit copper", () => {
    const result = detectMetalContent({
      description: "Copper Electrical Wire",
    });
    expect(result.shouldWarn).toBe(true);
    expect(result.detectedMaterials.join(" ")).toMatch(/copper/i);
  });

  it("detects generic metal without inventing percentages", () => {
    const result = detectMetalContent({
      description: "Metal Office Chair Base",
    });
    expect(result.shouldWarn).toBe(true);
    expect(result.explanation).not.toMatch(/%/);
    expect(result.missingInformation.length).toBeGreaterThan(0);
  });

  it("infers metal for Monitor Arm Desk", () => {
    const result = detectMetalContent({ description: "Monitor Arm Desk" });
    expect(result.shouldWarn).toBe(true);
    expect(result.evidenceType).toBe("inferred");
    expect(result.metalStatus).toBe("suspected");
    expect(result.explanation).toMatch(/commonly contain metal/i);
  });

  it("infers possible metal for laptop stand", () => {
    const result = detectMetalContent({
      description: "Adjustable Laptop Stand",
    });
    expect(result.shouldWarn).toBe(true);
    expect(result.metalStatus).toBe("suspected");
  });

  it("warns explicitly for Aluminum Laptop Stand", () => {
    const result = detectMetalContent({
      description: "Aluminum Laptop Stand",
    });
    expect(result.shouldWarn).toBe(true);
    expect(result.evidenceType).toBe("explicit");
    expect(result.detectedMaterials.join(" ")).toMatch(/aluminum/i);
  });

  it("warns for Copper Wire", () => {
    const result = detectMetalContent({ description: "Copper Wire" });
    expect(result.shouldWarn).toBe(true);
    expect(result.detectedMaterials.join(" ")).toMatch(/copper/i);
  });

  it("warns for Metal Wall Mount", () => {
    const result = detectMetalContent({ description: "Metal Wall Mount" });
    expect(result.shouldWarn).toBe(true);
    expect(result.evidenceType).toBe("explicit");
  });

  it("infers possible metal for Docking Station without inventing confirmation", () => {
    const result = detectMetalContent({ description: "Docking Station" });
    expect(result.shouldWarn).toBe(true);
    expect(result.evidenceType).toBe("inferred");
    expect(result.metalStatus).toBe("suspected");
    expect(result.explanation).toMatch(/not confirmed/i);
  });

  it("does not warn for plastic storage container alone", () => {
    const result = detectMetalContent({
      description: "Plastic Storage Container",
    });
    expect(result.shouldWarn).toBe(false);
  });

  it("does not warn for Plastic Container alone", () => {
    const result = detectMetalContent({ description: "Plastic Container" });
    expect(result.shouldWarn).toBe(false);
  });

  it("keeps plastic construction as unknown rather than assuming steel", () => {
    const result = detectMetalContent({
      description: "Monitor Arm — Plastic Construction",
    });
    // Explicit plastic override when no metal terms.
    expect(result.shouldWarn).toBe(false);
    expect(result.metalStatus).toMatch(/none_indicated|unknown/);
  });
});

describe("FDA screening", () => {
  it("flags vitamin tablets", () => {
    const result = screenFdaJurisdiction({ description: "Vitamin C Tablets" });
    expect(result.shouldWarn).toBe(true);
    expect(result.fdaCategory).toBe("dietary_supplement");
  });

  it("flags prescription antibiotic", () => {
    const result = screenFdaJurisdiction({
      description: "Prescription Antibiotic",
    });
    expect(result.shouldWarn).toBe(true);
    expect(result.fdaCategory).toBe("drug");
  });

  it("flags vaccines", () => {
    const result = screenFdaJurisdiction({ description: "Influenza Vaccine" });
    expect(result.shouldWarn).toBe(true);
    expect(result.fdaCategory).toBe("biologic_vaccine");
  });

  it("flags medical devices", () => {
    const result = screenFdaJurisdiction({
      description: "Disposable Surgical Gloves",
    });
    expect(result.shouldWarn).toBe(true);
    expect(result.fdaCategory).toBe("medical_device");
  });

  it("flags cosmetics", () => {
    const result = screenFdaJurisdiction({ description: "Face Moisturizer" });
    expect(result.shouldWarn).toBe(true);
    expect(result.fdaCategory).toBe("cosmetic");
  });

  it("flags microwave radiation products", () => {
    const result = screenFdaJurisdiction({ description: "Microwave Oven" });
    expect(result.shouldWarn).toBe(true);
    expect(result.fdaCategory).toBe("radiation_emitting");
  });

  it("flags tobacco", () => {
    const result = screenFdaJurisdiction({ description: "Cigarettes" });
    expect(result.shouldWarn).toBe(true);
    expect(result.fdaCategory).toBe("tobacco");
  });

  it("flags USDA meat for agency review", () => {
    const result = screenFdaJurisdiction({ description: "Frozen Beef" });
    expect(result.shouldWarn).toBe(true);
    expect(result.fdaCategory).toBe("usda_agency_review");
  });

  it("does not flag ordinary computer monitor as medical device", () => {
    const result = screenFdaJurisdiction({ description: "Computer Monitor" });
    expect(result.shouldWarn).toBe(false);
  });

  it("does not flag monitor arm for FDA", () => {
    const result = screenFdaJurisdiction({ description: "Monitor Arm Desk" });
    expect(result.shouldWarn).toBe(false);
  });
});

describe("USMCA screening", () => {
  it("marks Canadian origin as potentially relevant", () => {
    const result = screenUsmcaRelevance({ countryOfOrigin: "CA" });
    expect(result.shouldWarn).toBe(true);
    expect(result.usmcaStatus).toBe("potentially_relevant");
  });

  it("does not warn for unrelated origin without claim", () => {
    const result = screenUsmcaRelevance({ countryOfOrigin: "CN" });
    expect(result.shouldWarn).toBe(false);
    expect(result.usmcaStatus).toBe("not_applicable");
  });

  it("keeps tax certificate separate from USMCA", () => {
    const result = screenUsmcaRelevance({
      countryOfOrigin: "CN",
      hasTaxCertificateDocument: true,
    });
    expect(result.shouldWarn).toBe(false);
    expect(result.details.taxCertificateSeparate).toBe(true);
  });

  it("notes uploaded USMCA certificate without auto-confirming eligibility", () => {
    const result = screenUsmcaRelevance({
      countryOfOrigin: "MX",
      hasUsmcaCertificateDocument: true,
    });
    expect(result.shouldWarn).toBe(true);
    expect(result.usmcaStatus).toBe("certification_uploaded");
    expect(result.explanation).toMatch(/does not automatically confirm/i);
  });
});

describe("combined evaluation", () => {
  it("can emit metal and FDA warnings together", () => {
    const drafts = evaluateProductCompliance({
      productId: "p1",
      shipmentId: "s1",
      sku: "MIX-1",
      description: "Stainless Steel Surgical Forceps",
      countryOfOrigin: "DE",
    });
    const types = drafts.map((draft) => draft.warningType);
    expect(types).toContain("metal_worksheet");
    expect(types).toContain("fda_review");
  });

  it("emits metal warning for Monitor Arm Desk without FDA", () => {
    const drafts = evaluateProductCompliance({
      productId: "p2",
      shipmentId: "s1",
      sku: "ARM-1",
      description: "Monitor Arm Desk",
      countryOfOrigin: "CN",
    });
    expect(drafts.map((draft) => draft.warningType)).toEqual([
      "metal_worksheet",
    ]);
    expect(drafts[0]?.title).toBe("May Need Steel Worksheet");
  });

  it("does not invent metal percentages", () => {
    const drafts = evaluateProductCompliance({
      productId: "p3",
      shipmentId: "s1",
      sku: "SS-1",
      description: "Stainless Steel Kitchen Rack",
      countryOfOrigin: "CN",
    });
    expect(drafts[0]?.explanation).not.toMatch(/\d+\s*%/);
  });
});
