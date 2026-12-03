import { describe, expect, it, vi } from "vitest";
import { createId } from "../../database/ids";
import { db } from "../../database/client";
import { companies, products, shipments } from "../../database/schema";
import {
  attributesFromProvisionalProfile,
  classifyAutoRunOutcome,
  localResearchIsInsufficient,
  shouldScheduleAutomaticResearch,
} from "./product-web-research.auto";
import { createProductWebResearchService } from "./product-web-research.service";
import type { ProductEnrichedProfile } from "@clearentry/shared";

async function seedProduct(input: {
  productName: string | null;
  description: string;
  sku: string;
}) {
  const companyId = createId();
  const shipmentId = createId();
  const productId = createId();
  await db.insert(companies).values({
    id: companyId,
    name: `Co ${companyId.slice(0, 6)}`,
    code: `C${companyId.slice(0, 8)}`,
    country: "US",
    status: "active",
  });
  await db.insert(shipments).values({
    id: shipmentId,
    companyId,
    reference: `SH-${productId.slice(0, 8)}`,
    originCountry: "CN",
    destinationCountry: "US",
    transportationMode: "ocean",
    status: "draft",
    currency: "USD",
  });
  await db.insert(products).values({
    id: productId,
    shipmentId,
    sku: input.sku,
    productName: input.productName,
    description: input.description,
    htsCode: null,
    countryOfOrigin: "CN",
    quantity: 1,
    unitOfMeasure: "EA",
    unitPrice: 100,
  });
  return productId;
}

describe("Automatic product web research decisioning", () => {
  it("flags Astronaut Starter Kit as locally insufficient", () => {
    const result = localResearchIsInsufficient({
      productName: "Astronaut Starter Kit",
      description: "Astronaut Starter Kit",
    });
    expect(result.insufficient).toBe(true);
    expect(result.reasons.join(" ").toLowerCase()).toMatch(
      /kit|ambiguous|identity|unknown|type/,
    );
  });

  it("schedules research for imports when local understanding is insufficient", () => {
    const decision = shouldScheduleAutomaticResearch({
      automaticEnabled: true,
      providerConfigured: true,
      trigger: "product_import",
      hasConfirmedProfile: false,
      confirmedSnapshotMatches: false,
      hasActiveRun: false,
      hasFreshCompletedForFingerprint: false,
      localInsufficient: true,
    });
    expect(decision.schedule).toBe(true);
  });

  it("does not schedule when Automatic Product Research is disabled", () => {
    const decision = shouldScheduleAutomaticResearch({
      automaticEnabled: false,
      providerConfigured: true,
      trigger: "product_create",
      hasConfirmedProfile: false,
      confirmedSnapshotMatches: false,
      hasActiveRun: false,
      hasFreshCompletedForFingerprint: false,
      localInsufficient: true,
    });
    expect(decision.schedule).toBe(false);
  });

  it("returns not_configured when Brave is missing", () => {
    const decision = shouldScheduleAutomaticResearch({
      automaticEnabled: true,
      providerConfigured: false,
      trigger: "product_create",
      hasConfirmedProfile: false,
      confirmedSnapshotMatches: false,
      hasActiveRun: false,
      hasFreshCompletedForFingerprint: false,
      localInsufficient: true,
    });
    expect(decision.notConfigured).toBe(true);
    expect(decision.schedule).toBe(false);
  });

  it("skips duplicate research when cache fingerprint is fresh", () => {
    const decision = shouldScheduleAutomaticResearch({
      automaticEnabled: true,
      providerConfigured: true,
      trigger: "hts_ambiguous",
      hasConfirmedProfile: false,
      confirmedSnapshotMatches: false,
      hasActiveRun: false,
      hasFreshCompletedForFingerprint: true,
      localInsufficient: true,
    });
    expect(decision.schedule).toBe(false);
  });

  it("classifies uncertain findings as needs_review", () => {
    expect(
      classifyAutoRunOutcome({
        providerAvailable: true,
        researchStatus: "completed",
        hasExactOrLikelyMatch: false,
        productType: "Unconfirmed kit / set (category unknown)",
      }),
    ).toBe("needs_review");
  });

  it("soft-merges provisional attributes without claiming confirmation", () => {
    const profile: ProductEnrichedProfile = {
      id: "ep",
      productId: "p",
      researchId: "r",
      status: "draft",
      productType: "Protective tablet cover or case",
      primaryFunction: "Protecting or enclosing a tablet",
      intendedUse: "Protective accessory for a tablet device",
      material: "plastic",
      components: null,
      technicalCharacteristics: null,
      productCategory: "protective_cases_and_covers",
      confirmedFacts: [],
      acceptedSourceUrls: ["https://www.bestbuy.com/tablet-cover"],
      caveats: [],
      originalDescriptionSnapshot: "Tablet Cover",
      confirmedAt: null,
      rejectedAt: null,
      rejectionReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const attrs = attributesFromProvisionalProfile(profile, {});
    expect(attrs.productType).toMatch(/protective/i);
    expect(attrs.notes?.toLowerCase()).toMatch(/unverified/);
  });
});

describe("Automatic research background runs (mocked Brave)", () => {
  it("runs automatically for Astronaut Starter Kit without a button click", async () => {
    const productId = await seedProduct({
      productName: "Astronaut Starter Kit",
      description: "Astronaut Starter Kit",
      sku: "ASK-AUTO-1",
    });
    const searchFn = vi.fn(async () => [
      {
        title: "Orbit Labs Astronaut Starter Kit ASK-AUTO-1",
        url: "https://www.amazon.com/astronaut-starter-kit-ask-auto-1",
        description:
          "Educational science kit for kids. Includes: cardboard helmet and activity booklet. STEM toy.",
      },
    ]);
    const service = createProductWebResearchService({
      database: db,
      searchFn,
      processInline: true,
    });

    const scheduled = await service.scheduleAutomaticResearch(
      productId,
      "product_create",
    );
    expect(scheduled.meta.scheduled).toBe(true);

    // Allow microtask / inline process to finish.
    await vi.waitFor(async () => {
      const run = await service.getLatestAutoRun(productId);
      expect(run?.status).toMatch(/completed|needs_review/);
    });

    expect(searchFn).toHaveBeenCalled();
    const provisional = await service.getLatestProvisionalProfile(productId);
    expect(provisional?.productType?.toLowerCase()).toMatch(
      /educational|science|toy/,
    );
    const queryArg = String(searchFn.mock.calls[0]?.[0]?.query ?? "");
    expect(queryArg).toContain("Astronaut Starter Kit");
    expect(queryArg).not.toMatch(/customer|shipment|invoice/i);
  });

  it("uses product name + description for Tablet Cover and caches results", async () => {
    const productId = await seedProduct({
      productName: "Tablet Cover",
      description: "Protective cover for tablets",
      sku: "TC-AUTO-1",
    });
    const searchFn = vi.fn(async () => [
      {
        title: "Tablet Cover — protective case",
        url: "https://www.bestbuy.com/tablet-cover-auto",
        description: "Slim protective tablet cover. Soft-touch plastic shell.",
      },
    ]);
    const service = createProductWebResearchService({
      database: db,
      searchFn,
      processInline: true,
    });

    // Manual/forced path exercises name+description query and cache reuse.
    await service.researchProduct(productId, {
      productName: "Tablet Cover",
      description: "Protective cover for tablets",
      sku: "TC-AUTO-1",
    });
    expect(searchFn).toHaveBeenCalledTimes(1);
    const queryArg = String(searchFn.mock.calls[0]?.[0]?.query ?? "");
    expect(queryArg).toContain("Tablet Cover");
    expect(queryArg).toContain("Protective cover");

    // Automatic schedule should reuse cache (no duplicate provider call).
    const again = await service.scheduleAutomaticResearch(
      productId,
      "hts_weak_candidates",
    );
    expect(again.meta.scheduled).toBe(false);
    expect(searchFn).toHaveBeenCalledTimes(1);
    expect(again.data.status).toMatch(/completed|needs_review|skipped/);
  });

  it("researches Monitor Arm Desk via weak-candidate trigger and keeps findings provisional", async () => {
    const productId = await seedProduct({
      productName: "Monitor Arm Desk",
      description: "Desk mount monitor arm",
      sku: "MA-AUTO-1",
    });
    const searchFn = vi.fn(async () => [
      {
        title: "Monitor Arm Desk Mount — steel",
        url: "https://www.amazon.com/monitor-arm-desk-auto",
        description:
          "Adjustable monitor arm desk mount made of steel for workstation displays.",
      },
    ]);
    const service = createProductWebResearchService({
      database: db,
      searchFn,
      processInline: true,
    });

    // Force path when local understanding may already be enough.
    const forced = await service.scheduleAutomaticResearch(
      productId,
      "manual_retry",
      { force: true },
    );
    expect(forced.meta.scheduled).toBe(true);
    await vi.waitFor(async () => {
      const run = await service.getLatestAutoRun(productId);
      expect(run?.status).toMatch(/completed|needs_review/);
    });
    const provisional = await service.getLatestProvisionalProfile(productId);
    expect(provisional?.productType?.toLowerCase()).toMatch(/monitor arm|mount/);
    expect(provisional?.status).toBe("draft");

    // Not configured path does not throw and keeps local workflow viable.
    const decision = shouldScheduleAutomaticResearch({
      automaticEnabled: true,
      providerConfigured: false,
      trigger: "product_create",
      hasConfirmedProfile: false,
      confirmedSnapshotMatches: false,
      hasActiveRun: false,
      hasFreshCompletedForFingerprint: false,
      localInsufficient: true,
    });
    expect(decision.notConfigured).toBe(true);
  });
});
