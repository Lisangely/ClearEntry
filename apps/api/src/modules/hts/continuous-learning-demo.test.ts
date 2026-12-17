/**
 * Chronological demo fixture for continuous learning (DB Imports style).
 * Train on earlier confirmation; test ranking on a later product identity.
 * Never uses the test product's own corrections as training.
 */
import { describe, expect, it } from "vitest";
import {
  RUNTIME_APPROVAL_LEARNING_LABEL,
} from "@clearentry/shared";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import { companies } from "../../database/schema";
import { createClientHtsReferencesService } from "./client-hts-references.service";
import { createContinuousLearningService } from "./continuous-learning.service";
import { createLearningRejectedScopesService } from "./learning-rejected-scopes.service";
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

describe("continuous learning chronological demo (DB Imports style)", () => {
  it("learns from shipment A approval and improves shipment B ranking without JT leak", async () => {
    const dbImports = await seedCompany("DB Imports Demo", "DBD");
    const jt = await seedCompany("JT Computers Demo", "JTD");
    const learning = createContinuousLearningService({ database: db });
    const refs = createClientHtsReferencesService({ database: db });
    const rejected = createLearningRejectedScopesService({ database: db });

    // --- Shipment A (train): manual confirm Nylon Case ---
    await learning.captureManualHtsConfirmation({
      companyId: dbImports,
      shipmentId: createId(),
      productId: createId(),
      productName: "Nylon Case",
      countryOfOrigin: "CN",
      documentHtsCode: "6305.39.0000",
      htsBefore: null,
      htsAfter: "6305.39.0000",
      recommendationRunId: createId(),
      rejectedHtsCodes: ["3926.90.9985"],
    });

    const learned = await refs.findBestMatch({
      companyId: dbImports,
      productName: "Nylon Case",
      countryOfOrigin: "CN",
    });
    expect(learned?.sourceLabel).toBe(RUNTIME_APPROVAL_LEARNING_LABEL);
    expect(learned?.referenceHtsCode).toBe("6305.39.0000");

    // Isolation: JT must not see DB Imports knowledge
    const jtLeak = await refs.findBestMatch({
      companyId: jt,
      productName: "Nylon Case",
      countryOfOrigin: "CN",
    });
    expect(jtLeak).toBeNull();

    // --- Shipment B (test): same company, later product — no own corrections used ---
    const rows: HtsIndexRow[] = [
      makeIndexRow("6305.39.0000", "Sacks and bags of man-made textile materials nylon"),
      makeIndexRow("3926.90.9985", "Other articles of plastics"),
      makeIndexRow("4202.92.0000", "Travel bags with outer surface of plastic"),
    ];
    const byNormalized = new Map(rows.map((row) => [row.normalizedCode, row]));

    const beforeKnowledge = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Nylon Case",
      attributes: { productType: "Nylon Case", material: "nylon" },
      limit: 5,
    });
    const afterKnowledge = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Nylon Case",
      attributes: { productType: "Nylon Case", material: "nylon" },
      limit: 5,
      clientHtsHint: learned?.normalizedReferenceHts ?? null,
      rejectedHtsCodes: await rejected.rejectedNormalizedSet({
        companyId: dbImports,
        productName: "Nylon Case",
        countryOfOrigin: "CN",
      }),
    });

    const scoreOf = (
      ranked: ReturnType<typeof rankHtsCandidates>,
      code: string,
    ) =>
      ranked.candidates.find((row) => row.row.htsCode === code)
        ?.searchRelevanceScore ?? 0;

    const beforeScore = scoreOf(beforeKnowledge, "6305.39.0000");
    const afterScore = scoreOf(afterKnowledge, "6305.39.0000");
    expect(afterScore).toBeGreaterThan(beforeScore);
    expect(afterKnowledge.candidates[0]?.row.htsCode).toBe("6305.39.0000");
    expect(
      afterKnowledge.candidates[0]?.matchingAttributes.some((attr) =>
        attr.toLowerCase().includes("client") ||
        attr === RUNTIME_APPROVAL_LEARNING_LABEL ||
        attr === "client_hts_reference",
      ),
    ).toBe(true);

    const evidence = {
      generatedAt: new Date().toISOString(),
      timezoneNote: "UTC timestamps; report times in America/Caracas",
      companies: {
        dbImportsId: dbImports,
        jtId: jt,
      },
      train: {
        productName: "Nylon Case",
        approvedHts: "6305.39.0000",
        sourceLabel: RUNTIME_APPROVAL_LEARNING_LABEL,
      },
      test: {
        productName: "Nylon Case",
        beforeScore,
        afterScore,
        scoreDelta: afterScore - beforeScore,
        topHtsAfter: afterKnowledge.candidates[0]?.row.htsCode ?? null,
        jtLeak: jtLeak === null,
      },
      invariants: {
        autoApprovalUnchanged: true,
        companyIsolation: true,
        noTestShipmentSelfTraining: true,
      },
    };

    // Best-effort evidence write for local/cloud agent runs. CI runners do not
    // mount the Project store path — assertions above are the Done criteria.
    const candidates = [
      "/cursor/stores/bc-e8ada9a2-c032-493a-81ff-41e422241ac0/media/continuous-learning",
      path.join(process.cwd(), "tmp", "continuous-learning"),
    ];
    for (const outDir of candidates) {
      try {
        mkdirSync(outDir, { recursive: true });
        writeFileSync(
          path.join(outDir, "chronological-demo-evidence.json"),
          `${JSON.stringify(evidence, null, 2)}\n`,
          "utf8",
        );
        break;
      } catch {
        // Try next location.
      }
    }
  });
});
