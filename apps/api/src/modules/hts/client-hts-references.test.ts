import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import { companies } from "../../database/schema";
import {
  detectClientReferenceInternalConflict,
  resolveJtComputersCompanyMapping,
  scoreClientHtsHintBoost,
} from "./client-hts-references";
import { createClientHtsReferencesService } from "./client-hts-references.service";
import { evaluateHtsAutoApproval } from "./hts-auto-approval";
import { rankHtsCandidates, type HtsIndexRow } from "./hts-matching";

const fixturePath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/jt-computers-hts-references.json",
);

const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as {
  examples: Array<{
    caseId: string;
    productName: string;
    countryOfOrigin: string;
    documentHtsCode: string;
    modifiedHtsCode: string;
    referenceHtsCode: string;
    expectInternalConflict: boolean;
    sourceRowNumber: number;
  }>;
};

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

describe("JT Computers client HTS references", () => {
  it("detects spreadsheet conflicts for Ethernet Switch variants and LCD Accessory", () => {
    for (const example of fixture.examples) {
      expect(
        detectClientReferenceInternalConflict({
          documentHtsCode: example.documentHtsCode,
          modifiedHtsCode: example.modifiedHtsCode,
          referenceHtsCode: example.referenceHtsCode,
        }),
      ).toBe(example.expectInternalConflict);
    }
  });

  it("imports fixture rows into an isolated company library without legal verification", async () => {
    const companyId = createId();
    await db.insert(companies).values({
      id: companyId,
      name: "JT Computers Test",
      code: `JT${companyId.replaceAll("-", "").slice(0, 6).toUpperCase()}`,
      country: "US",
      status: "active",
    });

    const service = createClientHtsReferencesService({ database: db });
    const result = await service.importReferences({
      companyId,
      sourceLabel: "JT COMPUTERS HS CODE.xlsx",
      rows: fixture.examples.map((example) => ({
        productName: example.productName,
        countryOfOrigin: example.countryOfOrigin,
        referenceHtsCode: example.referenceHtsCode,
        documentHtsCode: example.documentHtsCode,
        modifiedHtsCode: example.modifiedHtsCode,
        sourceRowNumber: example.sourceRowNumber,
      })),
    });

    expect(result.imported).toBe(fixture.examples.length);
    expect(result.conflicts).toBe(
      fixture.examples.filter((row) => row.expectInternalConflict).length,
    );
    expect(result.data.every((row) => row.legallyVerified === false)).toBe(true);

    const conference = await service.findBestMatch({
      companyId,
      productName: "Conference Phone",
      countryOfOrigin: "CN",
    });
    expect(conference?.referenceHtsCode).toBe("8517.18.0020");

    const lcd = await service.findBestMatch({
      companyId,
      productName: "LCD Accessory",
      countryOfOrigin: "KR",
    });
    expect(lcd?.hasInternalConflict).toBe(true);
    expect(lcd?.referenceHtsCode).toBe("8529.90.9760");
  });

  it("maps JT Computers unambiguously when a single company matches", () => {
    const mapping = resolveJtComputersCompanyMapping([
      { id: "jt-1", name: "JT Computers", code: "JTCOMP" },
      { id: "other", name: "Acme Brokers", code: "ACME" },
    ]);
    expect(mapping.status).toBe("matched");
    expect(mapping.matchedCompanyId).toBe("jt-1");
  });

  it("reports ambiguous JT Computers mapping instead of inventing a company", () => {
    const mapping = resolveJtComputersCompanyMapping([
      { id: "a", name: "JT Computers Miami", code: "JT1" },
      { id: "b", name: "JT Computer Services", code: "JT2" },
    ]);
    expect(mapping.status).toBe("ambiguous");
    expect(mapping.matchedCompanyId).toBeNull();
  });

  it("boosts ranking for an agreeing client reference without inventing confidence above 100", () => {
    const rows = [
      makeIndexRow("8517.18.0020", "Telephone sets conference phones"),
      makeIndexRow("8517.62.0010", "Machines for the reception of voice"),
    ];
    const byNormalized = new Map(rows.map((row) => [row.normalizedCode, row]));
    const ranked = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Conference Phone",
      attributes: { productType: "Conference Phone" },
      limit: 5,
      documentHtsHint: "8517180020",
      clientHtsHint: "8517180020",
    });
    expect(ranked.candidates[0]?.row.htsCode).toBe("8517.18.0020");
    expect(
      ranked.candidates[0]?.matchingAttributes.includes("client_hts_reference"),
    ).toBe(true);
    expect(ranked.candidates[0]!.searchRelevanceScore).toBeLessThanOrEqual(100);
    expect(scoreClientHtsHintBoost("8517180020", "8517180020").boost).toBe(18);
  });

  it("auto-approves Conference Phone / Docking Station / Ink / Laptop when original, top, and client reference agree", () => {
    const agreeing = fixture.examples.filter((row) => !row.expectInternalConflict);
    for (const example of agreeing.slice(0, 4)) {
      const decision = evaluateHtsAutoApproval({
        originalHtsCode: example.documentHtsCode,
        recommendationCompleted: true,
        candidates: [
          {
            htsCode: example.referenceHtsCode,
            searchRelevanceScore: 72,
            candidateLabel: "strong_candidate",
          },
        ],
        editionCodes: [
          {
            normalizedCode: example.referenceHtsCode.replace(/\D/g, ""),
            htsCode: example.referenceHtsCode,
            classificationLevel: "statistical",
          },
        ],
        clientReferenceHtsCode: example.referenceHtsCode,
        clientReferenceHasInternalConflict: false,
      });
      expect(decision.status).toBe("auto_approved");
      expect(decision.evidence).toContain("client_reference_agreement");
    }
  });

  it("requires review for Ethernet Switch country conflicts and LCD Accessory discrepancy", () => {
    const conflicts = fixture.examples.filter((row) => row.expectInternalConflict);
    for (const example of conflicts) {
      const decision = evaluateHtsAutoApproval({
        originalHtsCode: example.documentHtsCode,
        recommendationCompleted: true,
        candidates: [
          {
            htsCode: example.documentHtsCode,
            searchRelevanceScore: 70,
            candidateLabel: "strong_candidate",
          },
        ],
        editionCodes: [
          {
            normalizedCode: example.documentHtsCode.replace(/\D/g, ""),
            htsCode: example.documentHtsCode,
            classificationLevel: "statistical",
          },
        ],
        clientReferenceHtsCode: example.referenceHtsCode,
        clientReferenceHasInternalConflict: example.expectInternalConflict,
      });
      expect(decision.status).toBe("needs_review");
      expect(decision.approved).toBe(false);
      expect(
        decision.evidence.some(
          (item) =>
            item === "client_reference_conflict" ||
            item === "client_reference_internal_conflict",
        ),
      ).toBe(true);
    }
  });

  it("preserves manual approvals even when a client reference agrees", () => {
    const decision = evaluateHtsAutoApproval({
      originalHtsCode: "8517.18.0020",
      recommendationCompleted: true,
      candidates: [
        {
          htsCode: "8517.18.0020",
          searchRelevanceScore: 90,
          candidateLabel: "strong_candidate",
        },
      ],
      editionCodes: [
        {
          normalizedCode: "8517180020",
          htsCode: "8517.18.0020",
          classificationLevel: "statistical",
        },
      ],
      hasManualApproval: true,
      clientReferenceHtsCode: "8517.18.0020",
    });
    expect(decision.status).toBe("manual_preserved");
    expect(decision.preserveManual).toBe(true);
  });
});
