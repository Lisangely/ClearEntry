import { describe, expect, it } from "vitest";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import {
  companies,
  htsClassificationReviews,
  products,
  shipments,
} from "../../database/schema";
import { htsAutoApprovals } from "../../database/schema/hts-auto-approval";
import { evaluateHtsAutoApproval } from "./hts-auto-approval";
import { createClientHtsReferencesService } from "./client-hts-references.service";
import { createContinuousLearningService } from "./continuous-learning.service";
import { createLayoutFingerprintService } from "./layout-fingerprint.service";
import { createLearningBackfillService } from "./learning-backfill.service";
import { createLearningRejectedScopesService } from "./learning-rejected-scopes.service";
import {
  applyCompanyLayoutMapping,
  computeLayoutFingerprintHash,
} from "./layout-fingerprint";
import { parseTabularInvoice } from "../extractions/parsers/tabular-invoice";
import { rankHtsCandidates, type HtsIndexRow } from "./hts-matching";

async function seedCompany(name: string, prefix: string) {
  const id = createId();
  await db.insert(companies).values({
    id,
    name,
    code: `${prefix}${id.replaceAll("-", "").slice(0, 6).toUpperCase()}`,
    country: "US",
    status: "active",
  });
  return id;
}

function makeIndexRow(htsCode: string, description: string): HtsIndexRow {
  const normalizedCode = htsCode.replace(/\D/g, "");
  return {
    id: `hts-${normalizedCode}`,
    htsCode,
    normalizedCode,
    parentCode: normalizedCode.slice(0, 8) || null,
    description,
    descriptionLower: description.toLowerCase(),
    classificationLevel: "statistical",
    generalRate: "Free",
    specialRate: null,
    tokens: new Set(
      description
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length > 2),
    ),
  };
}

describe("learning layout fingerprints + rejected scopes + backfill preview", () => {
  it("stores company layout fingerprints and applies them on parse", async () => {
    const companyA = await seedCompany("Layout Co A", "LCA");
    const companyB = await seedCompany("Layout Co B", "LCB");
    const layouts = createLayoutFingerprintService({ database: db });

    const headers = [
      "Product",
      "HS Tariff",
      "Qty",
      "Unit Price",
      "Ext.Bid",
      "COO",
    ];
    const fieldIndexes = {
      description: 0,
      documentHtsCode: 1,
      quantity: 2,
      unitPrice: 3,
      lineTotal: 4,
      countryOfOrigin: 5,
    };
    const saved = await layouts.upsert({
      companyId: companyA,
      documentKind: "commercial_invoice",
      headers,
      fieldIndexes,
      trustCategory: "correction",
    });
    expect(saved?.enabled).toBe(true);
    expect(saved?.fingerprintHash).toBe(computeLayoutFingerprintHash(headers));

    const fromB = await layouts.findEnabled({
      companyId: companyB,
      documentKind: "commercial_invoice",
      fingerprintHash: saved!.fingerprintHash,
    });
    expect(fromB).toBeNull();

    const rows = [
      headers,
      ["Nylon Case", "6305.39.0000", "2", "10", "20", "CN"],
    ];
    const without = parseTabularInvoice(rows);
    expect(without.layoutSnapshot?.usedCompanyFingerprint).toBe(false);

    const withLayout = parseTabularInvoice(rows, {
      companyLayouts: [
        {
          fingerprintHash: saved!.fingerprintHash,
          mapping: saved!.mappingJson,
        },
      ],
    });
    expect(withLayout.layoutSnapshot?.usedCompanyFingerprint).toBe(true);
    expect(withLayout.invoice.lines.length).toBe(1);
    expect(
      withLayout.warnings.some(
        (warning) => warning.code === "company_layout_fingerprint_applied",
      ),
    ).toBe(true);

    const disabled = await layouts.disable(saved!.id, companyA);
    expect(disabled).toBe(true);
    const afterDisable = await layouts.findEnabled({
      companyId: companyA,
      documentKind: "commercial_invoice",
      fingerprintHash: saved!.fingerprintHash,
    });
    expect(afterDisable).toBeNull();
  });

  it("applies company mapping fail-open when headers cannot resolve", () => {
    const applied = applyCompanyLayoutMapping(
      ["Col A", "Col B"],
      { description: "Missing Header", sku: "Also Missing" },
    );
    expect(applied).toBeNull();
  });

  it("records rejected scopes per company fingerprint without cross-company leak", async () => {
    const companyA = await seedCompany("Reject A", "RJA");
    const companyB = await seedCompany("Reject B", "RJB");
    const scopes = createLearningRejectedScopesService({ database: db });

    await scopes.recordRejected({
      companyId: companyA,
      productName: "Lock Parts",
      countryOfOrigin: "CN",
      rejectedHtsCodes: ["3926.90.9985", "7326.90.8688"],
      confirmedHtsCode: "8301.60.0010",
    });

    const fromA = await scopes.listForProduct({
      companyId: companyA,
      productName: "Lock Parts",
      countryOfOrigin: "CN",
    });
    expect(fromA.length).toBe(2);

    const fromB = await scopes.listForProduct({
      companyId: companyB,
      productName: "Lock Parts",
      countryOfOrigin: "CN",
    });
    expect(fromB).toHaveLength(0);

    const rejectedSet = await scopes.rejectedNormalizedSet({
      companyId: companyA,
      productName: "Lock Parts",
      countryOfOrigin: "CN",
    });
    expect(rejectedSet.has("3926909985")).toBe(true);

    const rows: HtsIndexRow[] = [
      makeIndexRow("8301.60.0010", "Locks; parts of locks of base metal"),
      makeIndexRow("3926.90.9985", "Other articles of plastics lock parts"),
    ];
    const byNormalized = new Map(rows.map((row) => [row.normalizedCode, row]));
    const withoutReject = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Lock Parts plastics articles",
      attributes: { productType: "Lock Parts" },
      limit: 5,
      clientHtsHint: "3926909985",
    });
    const withReject = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Lock Parts plastics articles",
      attributes: { productType: "Lock Parts" },
      limit: 5,
      clientHtsHint: "3926909985",
      rejectedHtsCodes: rejectedSet,
    });
    const scoreOf = (
      ranked: ReturnType<typeof rankHtsCandidates>,
      code: string,
    ) =>
      ranked.candidates.find((row) => row.row.htsCode === code)
        ?.searchRelevanceScore ?? 0;
    expect(scoreOf(withReject, "3926.90.9985")).toBeLessThan(
      scoreOf(withoutReject, "3926.90.9985"),
    );
    expect(
      withReject.candidates
        .find((row) => row.row.htsCode === "3926.90.9985")
        ?.matchingAttributes.includes("rejected_suggestion_scope"),
    ).toBe(true);
  });

  it("backfill preview is read-only and apply refuses without confirmApply", async () => {
    const companyId = await seedCompany("Backfill Preview Co", "BFP");
    const backfill = createLearningBackfillService({ database: db });
    const preview = await backfill.preview(companyId);
    expect(preview.dryRun).toBe(true);
    expect(preview.companyId).toBe(companyId);
    expect(preview.message.toLowerCase()).toContain("preview");

    const refused = await backfill.apply(companyId);
    expect(refused.applied).toBe(false);
    if (!refused.applied) {
      expect(refused.reason.toLowerCase()).toContain("confirm");
    }
  });

  it("backfill apply is idempotent, company-scoped, and promotes confirmed HTS", async () => {
    const companyA = await seedCompany("Backfill Apply Co A", "BAA");
    const companyB = await seedCompany("Backfill Apply Co B", "BAB");
    const backfill = createLearningBackfillService({ database: db });
    const learning = createContinuousLearningService({ database: db });
    const refs = createClientHtsReferencesService({ database: db });

    const shipmentId = createId();
    const productId = createId();
    await db.insert(shipments).values({
      id: shipmentId,
      companyId: companyA,
      reference: `BF-${shipmentId.slice(0, 8)}`,
      originCountry: "China",
      destinationCountry: "United States",
      transportationMode: "ocean",
      currency: "USD",
      status: "draft",
    });
    await db.insert(products).values({
      id: productId,
      shipmentId,
      sku: `SKU-${productId.slice(0, 6)}`,
      productName: "Nylon Case",
      description: "Nylon Case",
      htsCode: "6305.39.0000",
      countryOfOrigin: "CN",
      quantity: 1,
      unitOfMeasure: "pcs",
      unitPrice: 1000,
      documentHtsCode: "6305.39.0000",
    });
    await db.insert(htsClassificationReviews).values({
      id: createId(),
      productId,
      shipmentId,
      originalHtsCode: "6305.39.0000",
      selectedHtsCode: "6305.39.0000",
      validationStatus: "valid_reference_code",
      reviewStatus: "confirmed",
      confirmedAt: new Date(),
    });
    await db.insert(htsAutoApprovals).values({
      id: createId(),
      productId,
      shipmentId,
      originalHtsCode: "6305.39.0000",
      recommendedHtsCode: "6305.39.0000",
      validationStatus: "auto_approved",
      explanation: "test auto",
      evidenceJson: "[]",
      ruleVersion: "exact-top-match-soft-signals-v2",
    });

    const preview = await backfill.preview(companyA);
    expect(preview.candidates.confirmedReviews).toBe(1);
    expect(preview.candidates.autoApprovedOutcomes).toBe(1);
    expect(preview.candidates.productsWithWorkingHts).toBe(1);

    const first = await backfill.apply(companyA, { confirmApply: true });
    expect(first.applied).toBe(true);
    if (!first.applied) return;
    expect(first.totals.eventsRecorded).toBeGreaterThanOrEqual(2);
    expect(first.totals.clientRefsPromoted).toBeGreaterThanOrEqual(1);

    const matchA = await refs.findBestMatch({
      companyId: companyA,
      productName: "Nylon Case",
      countryOfOrigin: "CN",
    });
    expect(matchA?.referenceHtsCode).toBe("6305.39.0000");
    expect(matchA?.legallyVerified).toBe(false);

    const leakB = await refs.findBestMatch({
      companyId: companyB,
      productName: "Nylon Case",
      countryOfOrigin: "CN",
    });
    expect(leakB).toBeNull();

    const second = await backfill.apply(companyA, { confirmApply: true });
    expect(second.applied).toBe(true);
    if (!second.applied) return;
    expect(second.totals.eventsRecorded).toBe(0);
    expect(second.totals.eventsSkipped).toBeGreaterThanOrEqual(2);

    const events = await learning.listForCompany(companyA, { limit: 50 });
    expect(
      events.some((row) => row.eventType === "hts_manual_confirmed"),
    ).toBe(true);
    expect(events.some((row) => row.eventType === "hts_auto_approved")).toBe(
      true,
    );
  });

  it("preserves Auto-Approval when rejected scope exists but original matches top", () => {
    const decision = evaluateHtsAutoApproval({
      originalHtsCode: "8301.60.0010",
      recommendationCompleted: true,
      recommendationFailed: false,
      candidates: [
        {
          htsCode: "8301.60.0010",
          searchRelevanceScore: 40,
          candidateLabel: "strong_candidate",
          missingAttributes: [],
          conflictFlags: [],
          classificationLevel: "statistical",
        },
        {
          htsCode: "3926.90.9985",
          searchRelevanceScore: 30,
          candidateLabel: "possible_candidate",
          missingAttributes: [],
          conflictFlags: [],
          classificationLevel: "statistical",
        },
      ],
      editionCodes: [
        {
          normalizedCode: "8301600010",
          htsCode: "8301.60.0010",
          isActive: true,
          classificationLevel: "statistical",
        },
      ],
      retainedEditionCodes: [],
      hardValidationErrors: [],
      classificationConflicts: [],
      criticalMissingAttributes: [],
      hasManualApproval: false,
      editionId: "ed-1",
      editionLabel: "test",
      recommendationRunId: "run-1",
      clientReferenceHtsCode: null,
      clientReferenceHasInternalConflict: false,
    });
    expect(decision.status).toBe("auto_approved");
  });
});
