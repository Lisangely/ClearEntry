import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DB_IMPORTS_HISTORICAL_REFERENCE_LABEL,
  clientHtsReferenceMatchLabel,
} from "@clearentry/shared";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import { companies, clientHtsReferences } from "../../database/schema";
import { eq } from "drizzle-orm";
import {
  parseDbImportsCommercialInvoiceWorkbook,
  resolveDbImportsCompanyMapping,
  resolveJtComputersCompanyMapping,
} from "./client-hts-references";
import { createClientHtsReferencesService } from "./client-hts-references.service";
import { evaluateHtsAutoApproval } from "./hts-auto-approval";
import { rankHtsCandidates, type HtsIndexRow } from "./hts-matching";
import { readWorkbookSheets } from "../extractions/parsers/workbook-sheet";

const dirname = path.dirname(fileURLToPath(import.meta.url));
const workbookPath = path.join(
  dirname,
  "fixtures/db-imports-commercial-invoice-cc55981.xlsx",
);
const fixtureMetaPath = path.join(
  dirname,
  "fixtures/db-imports-hts-references.json",
);
const jtFixturePath = path.join(
  dirname,
  "fixtures/jt-computers-hts-references.json",
);

const fixtureMeta = JSON.parse(readFileSync(fixtureMetaPath, "utf8")) as {
  expected: {
    accepted: number;
    excluded: number;
    duplicates: number;
    flagged: number;
    productLineRows: number;
  };
};

const jtFixture = JSON.parse(readFileSync(jtFixturePath, "utf8")) as {
  examples: Array<{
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

describe("DB Imports client HTS references", () => {
  it("parses Sheet1 product lines and excludes totals/skids", () => {
    const buffer = readFileSync(workbookPath);
    const sheets = readWorkbookSheets(buffer);
    const sheet1 = sheets.find((sheet) => sheet.sheetName === "Sheet1");
    expect(sheet1).toBeTruthy();
    const parsed = parseDbImportsCommercialInvoiceWorkbook(sheet1!.rows, {
      sourceLabel: DB_IMPORTS_HISTORICAL_REFERENCE_LABEL,
    });

    expect(parsed.summary.productLineRows).toBe(
      fixtureMeta.expected.productLineRows,
    );
    expect(parsed.summary.accepted).toBe(fixtureMeta.expected.accepted);
    expect(parsed.summary.excluded).toBe(fixtureMeta.expected.excluded);
    expect(parsed.summary.duplicates).toBe(fixtureMeta.expected.duplicates);
    expect(parsed.summary.flagged).toBe(fixtureMeta.expected.flagged);
    expect(parsed.summary.sourceLabel).toBe(DB_IMPORTS_HISTORICAL_REFERENCE_LABEL);
    expect(
      parsed.acceptedRows.every(
        (row) =>
          row.sourceRowNumber != null &&
          row.sourceRowNumber >= 2 &&
          row.sourceRowNumber <= 96,
      ),
    ).toBe(true);
    expect(
      parsed.excluded.every((row) => (row.sourceRowNumber ?? 0) >= 97),
    ).toBe(true);
  });

  it("preserves distinct Nylon Case product codes and kit component HTS", () => {
    const buffer = readFileSync(workbookPath);
    const sheets = readWorkbookSheets(buffer);
    const parsed = parseDbImportsCommercialInvoiceWorkbook(sheets[0]!.rows);

    const nylon = parsed.acceptedRows.filter(
      (row) => row.productName === "Nylon Case",
    );
    expect(nylon.length).toBeGreaterThan(1);
    const nylonCodes = new Set(nylon.map((row) => row.productCode));
    expect(nylonCodes.size).toBe(nylon.length);
    expect(nylon.every((row) => row.referenceHtsCode === "6305.39.0000")).toBe(
      true,
    );

    const nightSchoolKit = parsed.acceptedRows.filter((row) =>
      ["NightSchool", "casecn6nstux", "Lock Parts"].includes(
        String(row.productCode),
      ),
    );
    const byCode = Object.fromEntries(
      nightSchoolKit.map((row) => [row.productCode, row]),
    );
    expect(byCode.NightSchool?.referenceHtsCode).toBe("8205.59.5560");
    expect(byCode.casecn6nstux?.referenceHtsCode).toBe("6305.39.0000");
    expect(byCode.casecn6nstux?.componentContents).toBe("2 of 3");
    expect(byCode.casecn6nstux?.parentProductCode).toBe("NightSchool");
    expect(byCode["Lock Parts"]?.referenceHtsCode).toBe("8301.60.0010");
    expect(byCode["Lock Parts"]?.componentContents).toBe("3 of 3");
    expect(byCode["Lock Parts"]?.parentProductCode).toBe("NightSchool");
  });

  it("imports into an isolated company library with dedup on reimport", async () => {
    const companyId = createId();
    await db.insert(companies).values({
      id: companyId,
      name: "DB Imports Test",
      code: `DB${companyId.replaceAll("-", "").slice(0, 6).toUpperCase()}`,
      country: "US",
      status: "active",
    });

    const service = createClientHtsReferencesService({ database: db });
    const buffer = readFileSync(workbookPath);
    const preview = service.parseDbImportsWorkbook(buffer, {
      sourceLabel: DB_IMPORTS_HISTORICAL_REFERENCE_LABEL,
    });

    const first = await service.importReferences({
      companyId,
      sourceLabel: DB_IMPORTS_HISTORICAL_REFERENCE_LABEL,
      rows: preview.acceptedRows,
    });
    expect(first.imported).toBe(fixtureMeta.expected.accepted);
    expect(first.inserted).toBe(fixtureMeta.expected.accepted);
    expect(first.duplicates).toBe(0);
    expect(first.data.every((row) => row.legallyVerified === false)).toBe(true);
    expect(
      first.data.every(
        (row) => row.sourceLabel === DB_IMPORTS_HISTORICAL_REFERENCE_LABEL,
      ),
    ).toBe(true);

    const nylonCase = await service.findBestMatch({
      companyId,
      productName: "Nylon Case",
      countryOfOrigin: "CN",
      productCode: "casecn11",
    });
    expect(nylonCase?.referenceHtsCode).toBe("6305.39.0000");
    expect(nylonCase?.productCode).toBe("casecn11");

    const lockParts = await service.findBestMatch({
      companyId,
      productName: "Lock Parts",
      countryOfOrigin: "CN",
      productCode: "Lock Parts",
    });
    expect(lockParts?.referenceHtsCode).toBe("8301.60.0010");
    expect(lockParts?.referenceHtsCode).not.toBe("8205.59.5560");

    const second = await service.importReferences({
      companyId,
      sourceLabel: DB_IMPORTS_HISTORICAL_REFERENCE_LABEL,
      rows: preview.acceptedRows,
    });
    expect(second.imported).toBe(fixtureMeta.expected.accepted);
    expect(second.duplicates).toBe(fixtureMeta.expected.accepted);
    expect(second.inserted).toBe(0);

    const stored = await db
      .select()
      .from(clientHtsReferences)
      .where(eq(clientHtsReferences.companyId, companyId));
    expect(stored).toHaveLength(fixtureMeta.expected.accepted);
  });

  it("keeps DB Imports references company-isolated from JT Computers", async () => {
    const dbCompanyId = createId();
    const jtCompanyId = createId();
    await db.insert(companies).values([
      {
        id: dbCompanyId,
        name: "DB Imports Isolation",
        code: `DBI${dbCompanyId.replaceAll("-", "").slice(0, 5).toUpperCase()}`,
        country: "US",
        status: "active",
      },
      {
        id: jtCompanyId,
        name: "JT Computers Isolation",
        code: `JTI${jtCompanyId.replaceAll("-", "").slice(0, 5).toUpperCase()}`,
        country: "US",
        status: "active",
      },
    ]);

    const service = createClientHtsReferencesService({ database: db });
    const buffer = readFileSync(workbookPath);
    const preview = service.parseDbImportsWorkbook(buffer);

    await service.importReferences({
      companyId: dbCompanyId,
      sourceLabel: DB_IMPORTS_HISTORICAL_REFERENCE_LABEL,
      rows: preview.acceptedRows.slice(0, 5),
    });
    await service.importReferences({
      companyId: jtCompanyId,
      sourceLabel: "JT Computers Historical Reference",
      rows: jtFixture.examples.map((example) => ({
        productName: example.productName,
        countryOfOrigin: example.countryOfOrigin,
        referenceHtsCode: example.referenceHtsCode,
        documentHtsCode: example.documentHtsCode,
        modifiedHtsCode: example.modifiedHtsCode,
        sourceRowNumber: example.sourceRowNumber,
      })),
    });

    const cross = await service.findBestMatch({
      companyId: jtCompanyId,
      productName: "Nylon Case",
      countryOfOrigin: "CN",
      productCode: "casecn11",
    });
    expect(cross).toBeNull();

    const conference = await service.findBestMatch({
      companyId: jtCompanyId,
      productName: "Conference Phone",
      countryOfOrigin: "CN",
    });
    expect(conference?.referenceHtsCode).toBe("8517.18.0020");
  });

  it("maps DB Imports only when a single company matches", () => {
    const matched = resolveDbImportsCompanyMapping([
      { id: "db-1", name: "DB Imports", code: "DBIMPORTS" },
      { id: "other", name: "ClearEntry Beta Demo Co", code: "BETADEMO" },
    ]);
    expect(matched.status).toBe("matched");
    expect(matched.matchedCompanyId).toBe("db-1");

    const missing = resolveDbImportsCompanyMapping([
      { id: "demo", name: "ClearEntry Beta Demo Co", code: "BETADEMO" },
    ]);
    expect(missing.status).toBe("not_found");
    expect(missing.matchedCompanyId).toBeNull();

    const ambiguous = resolveDbImportsCompanyMapping([
      { id: "a", name: "DB Imports East", code: "DB1" },
      { id: "b", name: "DB Import Partners", code: "DB2" },
    ]);
    expect(ambiguous.status).toBe("ambiguous");
  });

  it("does not treat USMCA source column as auto-approval evidence", () => {
    const buffer = readFileSync(workbookPath);
    const sheets = readWorkbookSheets(buffer);
    const parsed = parseDbImportsCommercialInvoiceWorkbook(sheets[0]!.rows);
    const usmcaYes = parsed.acceptedRows.find((row) =>
      /USMCA compliant \(source column, not auto-applied\): YES/i.test(
        row.notes ?? "",
      ),
    );
    expect(usmcaYes).toBeTruthy();
    // Source USMCA flag must remain notes-only audit text.
    expect(usmcaYes!.declarationsNeeded).toBeNull();

    const decision = evaluateHtsAutoApproval({
      originalHtsCode: usmcaYes!.referenceHtsCode,
      recommendationCompleted: true,
      candidates: [
        {
          htsCode: usmcaYes!.referenceHtsCode,
          searchRelevanceScore: 40,
          candidateLabel: "requires_more_information",
          missingAttributes: ["material"],
        },
      ],
      editionCodes: [
        {
          normalizedCode: usmcaYes!.referenceHtsCode.replace(/\D/g, ""),
          htsCode: usmcaYes!.referenceHtsCode,
          classificationLevel: "statistical",
        },
      ],
      clientReferenceHtsCode: usmcaYes!.referenceHtsCode,
      clientReferenceHasInternalConflict: false,
    });
    expect(decision.status).toBe("auto_approved");
    expect(decision.evidence).toContain("client_reference_agreement");
    expect(decision.evidence.join(" ")).not.toMatch(/usmca/i);
  });

  it("exposes DB Imports Historical Reference as the ranking match label", () => {
    expect(
      clientHtsReferenceMatchLabel(DB_IMPORTS_HISTORICAL_REFERENCE_LABEL),
    ).toBe("DB Imports Historical Reference");

    const rows = [
      makeIndexRow("6305.39.0000", "Sacks and bags of man-made textile materials"),
      makeIndexRow("8205.59.5560", "Other hand tools"),
    ];
    const byNormalized = new Map(rows.map((row) => [row.normalizedCode, row]));
    const ranked = rankHtsCandidates({
      rows,
      byNormalized,
      queryText: "Nylon Case",
      attributes: { productType: "Nylon Case" },
      limit: 5,
      documentHtsHint: "6305390000",
      clientHtsHint: "6305390000",
    });
    expect(ranked.candidates[0]?.row.htsCode).toBe("6305.39.0000");
    expect(
      ranked.candidates[0]?.matchingAttributes.includes("client_hts_reference"),
    ).toBe(true);
  });
});

describe("JT Computers path remains unchanged", () => {
  it("still maps and imports JT fixture rows without product codes", async () => {
    const mapping = resolveJtComputersCompanyMapping([
      { id: "jt-1", name: "JT Computers", code: "JTCOMP" },
    ]);
    expect(mapping.status).toBe("matched");

    const companyId = createId();
    await db.insert(companies).values({
      id: companyId,
      name: "JT Computers Regression",
      code: `JTR${companyId.replaceAll("-", "").slice(0, 5).toUpperCase()}`,
      country: "US",
      status: "active",
    });
    const service = createClientHtsReferencesService({ database: db });
    const result = await service.importReferences({
      companyId,
      sourceLabel: "JT COMPUTERS HS CODE.xlsx",
      rows: jtFixture.examples.map((example) => ({
        productName: example.productName,
        countryOfOrigin: example.countryOfOrigin,
        referenceHtsCode: example.referenceHtsCode,
        documentHtsCode: example.documentHtsCode,
        modifiedHtsCode: example.modifiedHtsCode,
        sourceRowNumber: example.sourceRowNumber,
      })),
    });
    expect(result.imported).toBe(jtFixture.examples.length);

    const conference = await service.findBestMatch({
      companyId,
      productName: "Conference Phone",
      countryOfOrigin: "CN",
    });
    expect(conference?.referenceHtsCode).toBe("8517.18.0020");
    expect(conference?.normalizedProductCode ?? "").toBe("");
  });
});
