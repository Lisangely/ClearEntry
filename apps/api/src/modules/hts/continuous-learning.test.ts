import { describe, expect, it } from "vitest";
import {
  RUNTIME_APPROVAL_LEARNING_LABEL,
  RUNTIME_CORRECTION_LEARNING_LABEL,
} from "@clearentry/shared";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import { companies } from "../../database/schema";
import {
  scoreClientHtsHintBoost,
} from "./client-hts-references";
import { createClientHtsReferencesService } from "./client-hts-references.service";
import { createContinuousLearningService } from "./continuous-learning.service";
import { evaluateHtsAutoApproval } from "./hts-auto-approval";
import { rankHtsCandidates, type HtsIndexRow } from "./hts-matching";

async function seedCompany(name: string, codePrefix: string) {
  const id = createId();
  await db.insert(companies).values({
    id,
    name,
    code: `${codePrefix}${id.replaceAll("-", "").slice(0, 6).toUpperCase()}`,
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

describe("continuous learning capture + company isolation", () => {
  it("records idempotent learning events and promotes manual confirm to company refs", async () => {
    const companyId = await seedCompany("DB Imports Learn", "DBL");
    const learning = createContinuousLearningService({ database: db });
    const refs = createClientHtsReferencesService({ database: db });

    const first = await learning.captureManualHtsConfirmation({
      companyId,
      shipmentId: createId(),
      productId: createId(),
      productName: "Nylon Case",
      countryOfOrigin: "CN",
      productCode: "casecn11",
      documentHtsCode: "6305.39.0000",
      htsBefore: null,
      htsAfter: "6305.39.0000",
      recommendationRunId: createId(),
      rejectedHtsCodes: ["3926.90.9985"],
    });

    expect(first?.eventType).toBe("hts_manual_confirmed");
    expect(first?.trustCategory).toBe("verified_approval");
    expect(first?.companyId).toBe(companyId);

    const second = await learning.captureManualHtsConfirmation({
      companyId,
      shipmentId: first!.shipmentId!,
      productId: first!.productId!,
      productName: "Nylon Case",
      countryOfOrigin: "CN",
      productCode: "casecn11",
      htsAfter: "6305.39.0000",
      recommendationRunId: first!.recommendationRunId,
      rejectedHtsCodes: ["3926.90.9985"],
    });
    expect(second?.id).toBe(first?.id);

    const match = await refs.findBestMatch({
      companyId,
      productName: "Nylon Case",
      countryOfOrigin: "CN",
    });
    expect(match?.referenceHtsCode).toBe("6305.39.0000");
    expect(match?.sourceLabel).toBe(RUNTIME_APPROVAL_LEARNING_LABEL);
    expect(match?.legallyVerified).toBe(false);
    expect(match?.normalizedProductCode).toBe("");

    const events = await learning.listForCompany(companyId);
    expect(
      events.some((event) => event.eventType === "candidate_rejected_scope"),
    ).toBe(true);
  });

  it("does not leak company A knowledge into company B retrieval", async () => {
    const companyA = await seedCompany("DB Imports Isolation A", "DIA");
    const companyB = await seedCompany("JT Isolation B", "JTB");
    const learning = createContinuousLearningService({ database: db });
    const refs = createClientHtsReferencesService({ database: db });

    await learning.captureManualHtsConfirmation({
      companyId: companyA,
      shipmentId: createId(),
      productId: createId(),
      productName: "Ethernet Switch 24 Port",
      countryOfOrigin: "CN",
      productCode: "sw24",
      htsAfter: "8517.62.0090",
      recommendationRunId: createId(),
    });

    const fromA = await refs.findBestMatch({
      companyId: companyA,
      productName: "Ethernet Switch 24 Port",
      countryOfOrigin: "CN",
    });
    expect(fromA?.normalizedReferenceHts).toBe("8517620090");

    const fromB = await refs.findBestMatch({
      companyId: companyB,
      productName: "Ethernet Switch 24 Port",
      countryOfOrigin: "CN",
    });
    expect(fromB).toBeNull();

    const bEvents = await learning.listForCompany(companyB);
    expect(bEvents).toHaveLength(0);
  });

  it("chronological train/test: earlier approval boosts later ranking for same company only", async () => {
    const company = await seedCompany("Chrono DB Imports", "CDB");
    const other = await seedCompany("Chrono Other Co", "COT");
    const learning = createContinuousLearningService({ database: db });

    // Train on earlier shipment knowledge (do not use test shipment corrections).
    await learning.captureManualHtsConfirmation({
      companyId: company,
      shipmentId: createId(),
      productId: createId(),
      productName: "Lock Parts",
      countryOfOrigin: "CN",
      productCode: "lockcn1",
      htsAfter: "8301.60.0010",
      recommendationRunId: createId(),
    });

    const rows: HtsIndexRow[] = [
      makeIndexRow("8301.60.0010", "Locks; parts of locks of base metal"),
      makeIndexRow("3926.90.9985", "Other articles of plastics and lock parts"),
      makeIndexRow("7326.90.8688", "Other articles of iron or steel lock parts"),
    ];
    const byNormalized = new Map(rows.map((row) => [row.normalizedCode, row]));

    const withoutLearning = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Lock Parts",
      attributes: { productType: "Lock Parts" },
      limit: 5,
    });

    const withLearning = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Lock Parts",
      attributes: { productType: "Lock Parts" },
      limit: 5,
      clientHtsHint: "8301600010",
    });

    const scoreOf = (
      ranked: ReturnType<typeof rankHtsCandidates>,
      code: string,
    ) =>
      ranked.candidates.find((row) => row.row.htsCode === code)
        ?.searchRelevanceScore ?? 0;

    const withoutScore = scoreOf(withoutLearning, "8301.60.0010");
    const withScore = scoreOf(withLearning, "8301.60.0010");
    expect(withScore).toBeGreaterThan(withoutScore);
    expect(withLearning.candidates[0]?.row.htsCode).toBe("8301.60.0010");
    expect(
      withLearning.candidates[0]?.matchingAttributes.includes(
        "client_hts_reference",
      ),
    ).toBe(true);

    const boost = scoreClientHtsHintBoost("8301600010", "8301600010");
    expect(boost.boost).toBe(18);

    // Other company must not receive the hint from company knowledge.
    const otherRefs = createClientHtsReferencesService({ database: db });
    const leaked = await otherRefs.findBestMatch({
      companyId: other,
      productName: "Lock Parts",
      countryOfOrigin: "CN",
      productCode: "lockcn1",
    });
    expect(leaked).toBeNull();
  });

  it("product correction with HTS promotes runtime correction label", async () => {
    const companyId = await seedCompany("Correction Co", "CRC");
    const learning = createContinuousLearningService({ database: db });
    const refs = createClientHtsReferencesService({ database: db });

    await learning.captureProductCorrection({
      companyId,
      shipmentId: createId(),
      productId: createId(),
      before: { htsCode: null, productName: "Widget" },
      after: { htsCode: "8471.60.8000", productName: "Widget" },
      htsBefore: null,
      htsAfter: "8471.60.8000",
      productName: "Widget",
      countryOfOrigin: "TW",
      productCode: "wdg-1",
    });

    const match = await refs.findBestMatch({
      companyId,
      productName: "Widget",
      countryOfOrigin: "TW",
    });
    expect(match?.sourceLabel).toBe(RUNTIME_CORRECTION_LEARNING_LABEL);
    expect(match?.legallyVerified).toBe(false);
  });

  it("records auto-approved outcomes without promoting into client refs", async () => {
    const companyId = await seedCompany("Auto Only Co", "AOC");
    const learning = createContinuousLearningService({ database: db });
    const refs = createClientHtsReferencesService({ database: db });

    const event = await learning.captureAutoApproved({
      companyId,
      shipmentId: createId(),
      productId: createId(),
      productName: "Scanner Unit",
      countryOfOrigin: "JP",
      productCode: "scan-1",
      originalHtsCode: "8471.60.8000",
      recommendedHtsCode: "8471.60.8000",
      recommendationRunId: createId(),
      ruleVersion: "exact-top-match-soft-signals-v2",
    });
    expect(event?.eventType).toBe("hts_auto_approved");

    const match = await refs.findBestMatch({
      companyId,
      productName: "Scanner Unit",
      countryOfOrigin: "JP",
    });
    expect(match).toBeNull();
  });

  it("preserves Auto-Approval exact-top-match semantics (learning does not approve alone)", () => {
    const decision = evaluateHtsAutoApproval({
      originalHtsCode: "8471.60.8000",
      recommendationCompleted: true,
      recommendationFailed: false,
      candidates: [
        {
          htsCode: "8471.60.8000",
          searchRelevanceScore: 35,
          candidateLabel: "strong_candidate",
          missingAttributes: [],
          conflictFlags: [],
          classificationLevel: "statistical",
        },
      ],
      editionCodes: [
        {
          normalizedCode: "8471608000",
          htsCode: "8471.60.8000",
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
      clientReferenceHtsCode: "8471.60.8000",
      clientReferenceHasInternalConflict: false,
    });
    expect(decision.status).toBe("auto_approved");

    const noOriginal = evaluateHtsAutoApproval({
      originalHtsCode: null,
      recommendationCompleted: true,
      recommendationFailed: false,
      candidates: [
        {
          htsCode: "8471.60.8000",
          searchRelevanceScore: 95,
          candidateLabel: "strong_candidate",
          missingAttributes: [],
          conflictFlags: [],
          classificationLevel: "statistical",
        },
      ],
      editionCodes: [
        {
          normalizedCode: "8471608000",
          htsCode: "8471.60.8000",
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
      clientReferenceHtsCode: "8471.60.8000",
      clientReferenceHasInternalConflict: false,
    });
    expect(noOriginal.status).toBe("missing_original_hts");
  });
});
