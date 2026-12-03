import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type {
  CompanyResponse,
  ProductResponse,
  ShipmentResponse,
} from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import {
  adcvdCases,
  companies,
  productAdcvdReviews,
  productTariffReviews,
  products,
  shipments,
  tariffMeasures,
} from "../../database/schema";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdProductIds: string[] = [];
const createdMeasureIds: string[] = [];
const createdCaseIds: string[] = [];
const createdTariffReviewIds: string[] = [];
const createdAdcvdReviewIds: string[] = [];

afterEach(async () => {
  for (const id of createdAdcvdReviewIds.splice(0)) {
    await db.delete(productAdcvdReviews).where(eq(productAdcvdReviews.id, id));
  }
  for (const id of createdTariffReviewIds.splice(0)) {
    await db
      .delete(productTariffReviews)
      .where(eq(productTariffReviews.id, id));
  }
  for (const id of createdProductIds.splice(0)) {
    await db.delete(products).where(eq(products.id, id));
  }
  for (const id of createdShipmentIds.splice(0)) {
    await db.delete(shipments).where(eq(shipments.id, id));
  }
  for (const id of createdCompanyIds.splice(0)) {
    await db.delete(companies).where(eq(companies.id, id));
  }
  for (const id of createdMeasureIds.splice(0)) {
    await db.delete(tariffMeasures).where(eq(tariffMeasures.id, id));
  }
  for (const id of createdCaseIds.splice(0)) {
    await db.delete(adcvdCases).where(eq(adcvdCases.id, id));
  }
});

async function seedShipment(originCountry = "China") {
  const app = createApp({ db });
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Trade Remedy Co",
      code: `T${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      country: "United States",
      status: "active",
    }),
  });
  const companyBody = (await companyResponse.json()) as CompanyResponse;
  createdCompanyIds.push(companyBody.data.id);

  const shipmentResponse = await app.request("/api/shipments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      reference: `TR-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      companyId: companyBody.data.id,
      originCountry,
      destinationCountry: "United States",
      transportationMode: "ocean",
      currency: "USD",
      status: "draft",
    }),
  });
  const shipmentBody = (await shipmentResponse.json()) as ShipmentResponse;
  createdShipmentIds.push(shipmentBody.data.id);
  return { app, shipment: shipmentBody.data };
}

async function importSyntheticFixtures(app: ReturnType<typeof createApp>) {
  const fixture = JSON.parse(
    fs.readFileSync(
      path.join(
        import.meta.dirname,
        "fixtures/synthetic-trade-remedy-seed.json",
      ),
      "utf8",
    ),
  ) as {
    measures: unknown[];
    adcvdCases: unknown[];
  };

  const measureImport = await app.request("/api/tariff-measures/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      importToken: "local-hts-import",
      measures: fixture.measures,
    }),
  });
  expect(measureImport.status).toBe(201);
  const measureBody = (await measureImport.json()) as {
    data: { ids: string[] };
  };
  createdMeasureIds.push(...measureBody.data.ids);

  const caseImport = await app.request("/api/adcvd-cases/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      importToken: "local-hts-import",
      cases: fixture.adcvdCases,
    }),
  });
  expect(caseImport.status).toBe(201);
  const caseBody = (await caseImport.json()) as { data: { ids: string[] } };
  createdCaseIds.push(...caseBody.data.ids);
}

describe("additional tariffs and AD/CVD review", () => {
  it("flags missing HTS, origin, and entry date", async () => {
    const { app, shipment } = await seedShipment("China");
    await importSyntheticFixtures(app);

    const productResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "MISSING-HTS",
          description: "Vacuum flask",
          countryOfOrigin: "China",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 10,
        }),
      },
    );
    const productBody = (await productResponse.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const review = await app.request(
      `/api/products/${productBody.data.id}/additional-tariffs`,
    );
    expect(review.status).toBe(200);
    const body = (await review.json()) as {
      data: { warnings: string[]; findings: unknown[] };
    };
    expect(
      body.data.warnings.some((warning) =>
        warning.toLowerCase().includes("missing hts"),
      ),
    ).toBe(true);
  });

  it("surfaces potential Section 301 and Chapter 99 findings without inventing rates", async () => {
    const { app, shipment } = await seedShipment("China");
    await importSyntheticFixtures(app);

    const productResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "FLASK-CN",
          description: "Vacuum flask not exceeding 1 liter",
          htsCode: "9617.00.10.00",
          countryOfOrigin: "China",
          quantity: 10,
          unitOfMeasure: "EA",
          unitPrice: 25,
        }),
      },
    );
    const productBody = (await productResponse.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const review = await app.request(
      `/api/products/${productBody.data.id}/additional-tariffs?entryDate=2026-11-12`,
    );
    const body = (await review.json()) as {
      data: {
        findings: Array<{
          measure: {
            measureType: string;
            rawRateExpression: string | null;
            officialIdentifier: string;
          };
          applicabilityStatus: string;
        }>;
        disclaimer: string;
      };
    };

    expect(
      body.data.findings.some(
        (finding) => finding.measure.measureType === "section_301",
      ),
    ).toBe(true);
    expect(
      body.data.findings.some(
        (finding) => finding.measure.measureType === "chapter_99",
      ),
    ).toBe(true);
    expect(
      body.data.findings.every(
        (finding) => finding.applicabilityStatus !== "applicable_verified",
      ),
    ).toBe(true);
    expect(
      body.data.findings.every(
        (finding) => finding.measure.rawRateExpression == null,
      ),
    ).toBe(true);
    expect(body.data.disclaimer).toContain("not proof of legal applicability");
  });

  it("excludes expired and future measures from applicability", async () => {
    const { app, shipment } = await seedShipment("China");
    await importSyntheticFixtures(app);

    const productResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "FLASK-DATE",
          description: "Vacuum flask",
          htsCode: "9617.00.10.00",
          countryOfOrigin: "China",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 10,
        }),
      },
    );
    const productBody = (await productResponse.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const review = await app.request(
      `/api/products/${productBody.data.id}/additional-tariffs?entryDate=2026-11-12`,
    );
    const body = (await review.json()) as {
      data: {
        findings: Array<{
          measure: { officialIdentifier: string };
          applicabilityStatus: string;
          reasons: string[];
        }>;
      };
    };

    const future = body.data.findings.find(
      (finding) =>
        finding.measure.officialIdentifier === "TEST-301-FUTURE-FIXTURE",
    );
    expect(future?.applicabilityStatus).toBe("not_applicable_verified");
    expect(
      future?.reasons.some((reason) =>
        reason.toLowerCase().includes("before the measure effective-from"),
      ),
    ).toBe(true);

    // Expired steel Section 232 fixture is reported as not applicable for this entry date.
    const expired = body.data.findings.find(
      (finding) =>
        finding.measure.officialIdentifier === "TEST-232-STEEL-FIXTURE",
    );
    expect(expired?.applicabilityStatus).toBe("not_applicable_verified");
    expect(
      expired?.reasons.some((reason) =>
        reason.toLowerCase().includes("after the measure effective-to"),
      ),
    ).toBe(true);
  });

  it("requires evidence for verified tariff decisions and preserves history", async () => {
    const { app, shipment } = await seedShipment("China");
    await importSyntheticFixtures(app);

    const productResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "FLASK-REVIEW",
          description: "Vacuum flask",
          htsCode: "9617.00.10.00",
          countryOfOrigin: "China",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 10,
        }),
      },
    );
    const productBody = (await productResponse.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const measures = await app.request("/api/tariff-measures?measureType=section_301");
    const measuresBody = (await measures.json()) as {
      data: Array<{ id: string; officialIdentifier: string }>;
    };
    const measure = measuresBody.data.find(
      (item) => item.officialIdentifier === "TEST-301-LIST-FIXTURE-A",
    );
    expect(measure).toBeTruthy();

    const missingEvidence = await app.request(
      `/api/products/${productBody.data.id}/additional-tariffs/review`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tariffMeasureId: measure!.id,
          applicabilityStatus: "applicable_verified",
        }),
      },
    );
    expect(missingEvidence.status).toBe(400);

    const first = await app.request(
      `/api/products/${productBody.data.id}/additional-tariffs/review`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tariffMeasureId: measure!.id,
          applicabilityStatus: "requires_manual_review",
          notes: "Need CBP instruction review",
          evidenceReference: "https://www.cbp.gov/trade",
          entryDate: "2026-11-12",
        }),
      },
    );
    expect(first.status).toBe(201);
    const firstBody = (await first.json()) as { data: { id: string } };
    createdTariffReviewIds.push(firstBody.data.id);

    const second = await app.request(
      `/api/products/${productBody.data.id}/additional-tariffs/review`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tariffMeasureId: measure!.id,
          applicabilityStatus: "not_applicable_verified",
          evidenceReference:
            "https://www.cbp.gov/trade — synthetic non-applicability note",
          notes: "Confirmed not applicable after source review",
          entryDate: "2026-11-12",
        }),
      },
    );
    expect(second.status).toBe(201);
    const secondBody = (await second.json()) as {
      data: { id: string; reviewVersion: number };
    };
    createdTariffReviewIds.push(secondBody.data.id);
    expect(secondBody.data.reviewVersion).toBe(2);

    const stale = await db
      .select()
      .from(productTariffReviews)
      .where(eq(productTariffReviews.id, firstBody.data.id));
    expect(stale[0]?.isStale).toBe(true);
  });

  it("flags potential AD/CVD exposure without treating HTS match as scope proof", async () => {
    const { app, shipment } = await seedShipment("China");
    await importSyntheticFixtures(app);

    const productResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "FLASK-AD",
          description: "Vacuum flasks for retail sale",
          htsCode: "9617.00.10.00",
          countryOfOrigin: "China",
          quantity: 5,
          unitOfMeasure: "EA",
          unitPrice: 20,
        }),
      },
    );
    const productBody = (await productResponse.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const review = await app.request(
      `/api/products/${productBody.data.id}/adcvd-review`,
    );
    expect(review.status).toBe(200);
    const body = (await review.json()) as {
      data: {
        potentialCases: Array<{
          adcvdCase: { caseNumber: string };
          message: string;
          matchReasons: string[];
        }>;
        missingInformation: string[];
      };
    };
    expect(body.data.potentialCases.length).toBeGreaterThan(0);
    expect(body.data.potentialCases[0]?.adcvdCase.caseNumber).toBe(
      "TEST-A-000-000",
    );
    expect(body.data.potentialCases[0]?.message).toContain(
      "Manual Review Required",
    );
    expect(body.data.missingInformation).toContain("Producer name");
    expect(body.data.missingInformation).toContain("Exporter name");

    const cases = await app.request("/api/adcvd-cases");
    const casesBody = (await cases.json()) as {
      data: Array<{ id: string; caseNumber: string }>;
    };
    const adCase = casesBody.data.find(
      (item) => item.caseNumber === "TEST-A-000-000",
    );

    const confirmed = await app.request(
      `/api/products/${productBody.data.id}/adcvd-review`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          adcvdCaseId: adCase!.id,
          scopeReviewStatus: "out_of_scope_confirmed",
          supportingEvidence: "https://access.trade.gov/adcvd",
          reviewNotes: "Synthetic fixture confirmed out of scope for test",
        }),
      },
    );
    expect(confirmed.status).toBe(201);
    const confirmedBody = (await confirmed.json()) as { data: { id: string } };
    createdAdcvdReviewIds.push(confirmedBody.data.id);
  });

  it("returns shipment trade-remedies summary and keeps duty totals partial", async () => {
    const { app, shipment } = await seedShipment("China");
    await importSyntheticFixtures(app);

    const productResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "FLASK-SUM",
          description: "Vacuum flask",
          htsCode: "9617.00.10.00",
          countryOfOrigin: "China",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 10,
        }),
      },
    );
    const productBody = (await productResponse.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const summary = await app.request(
      `/api/shipments/${shipment.id}/trade-remedies-summary`,
    );
    expect(summary.status).toBe(200);
    const summaryBody = (await summary.json()) as {
      data: {
        totalProducts: number;
        potentialAdcvdCases: number;
        productsRequiringAdditionalTariffReview: number;
      };
    };
    expect(summaryBody.data.totalProducts).toBe(1);
    expect(summaryBody.data.potentialAdcvdCases).toBeGreaterThan(0);

    const dutySummary = await app.request(
      `/api/shipments/${shipment.id}/duty-summary`,
    );
    const dutyBody = (await dutySummary.json()) as {
      data: {
        estimateLabel: string;
        verifiedAdditionalDuties: number | null;
      };
    };
    expect(dutyBody.data.estimateLabel).toContain("Partial Estimate");
    expect(dutyBody.data.verifiedAdditionalDuties).toBeNull();
  });

  it("rejects tariff measure import without local token", async () => {
    const { app } = await seedShipment();
    const response = await app.request("/api/tariff-measures/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        importToken: "wrong",
        measures: [
          {
            measureType: "section_301",
            officialIdentifier: "X",
            description: "Blocked",
            sourceUrl: "https://www.cbp.gov/trade",
          },
        ],
      }),
    });
    expect(response.status).toBe(403);
  });
});
