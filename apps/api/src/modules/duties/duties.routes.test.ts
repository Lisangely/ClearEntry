import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type {
  CompanyResponse,
  DutyEstimateResponse,
  DutyShipmentSummaryResponse,
  HtsImportResponse,
  ProductResponse,
  ShipmentResponse,
} from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import {
  companies,
  dutyEstimates,
  htsCodes,
  htsEditions,
  products,
  shipments,
} from "../../database/schema";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdProductIds: string[] = [];
const createdEditionIds: string[] = [];
const createdEstimateIds: string[] = [];

afterEach(async () => {
  for (const id of createdEstimateIds.splice(0)) {
    await db.delete(dutyEstimates).where(eq(dutyEstimates.id, id));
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
  for (const id of createdEditionIds.splice(0)) {
    await db.delete(htsCodes).where(eq(htsCodes.editionId, id));
    await db.delete(htsEditions).where(eq(htsEditions.id, id));
  }
});

async function seedShipment() {
  const app = createApp({ db });
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Duty Test Co",
      code: `D${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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
      reference: `DUTY-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      companyId: companyBody.data.id,
      originCountry: "Germany",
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

async function importJsonFixture(app: ReturnType<typeof createApp>) {
  const jsonPath = path.join(
    import.meta.dirname,
    "../hts/fixtures/usitc-hts-2026-revision-23-sample.json",
  );
  const form = new FormData();
  form.set(
    "file",
    new File([fs.readFileSync(jsonPath)], "usitc-2026-rev23.json", {
      type: "application/json",
    }),
  );
  form.set("editionLabel", "2026 HTS Revision 23 Sample");
  form.set("revisionNumber", "23");
  form.set("publicationDate", "2026-11-10");
  form.set("source", "USITC Harmonized Tariff Schedule");
  form.set(
    "sourceUrl",
    "https://www.usitc.gov/harmonized_tariff_information/hts/archive/list",
  );
  form.set("importToken", "local-hts-import");
  const response = await app.request("/api/hts/editions/import", {
    method: "POST",
    body: form,
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as HtsImportResponse;
  createdEditionIds.push(body.data.edition.id);
  return body;
}

describe("duty estimation", () => {
  it("calculates ad valorem base duty for 9617.00.10.00 without inventing totals", async () => {
    const { app, shipment } = await seedShipment();
    await importJsonFixture(app);

    const productResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "FLASK-1L",
          description: "Vacuum flask capacity not exceeding 1 liter",
          htsCode: "9617.00.10.00",
          countryOfOrigin: "Germany",
          quantity: 100,
          unitOfMeasure: "EA",
          unitPrice: 100,
        }),
      },
    );
    const productBody = (await productResponse.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const estimateResponse = await app.request(
      `/api/products/${productBody.data.id}/duty-estimate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originCountry: "Germany",
          customsValueMajor: 10000,
          currency: "USD",
          entryDate: "2026-11-12",
        }),
      },
    );
    expect(estimateResponse.status).toBe(201);
    const estimateBody =
      (await estimateResponse.json()) as DutyEstimateResponse;
    createdEstimateIds.push(estimateBody.data.id);

    expect(estimateBody.data.htsCode).toBe("9617.00.10.00");
    expect(estimateBody.data.generalRateRaw).toBe("7.2%");
    expect(estimateBody.data.rateType).toBe("ad_valorem");
    expect(estimateBody.data.baseDutyAmount).toBe(720);
    expect(estimateBody.data.estimatedTotalDuty).toBeNull();
    expect(estimateBody.data.additionalDutyStatus).not.toBe("complete");
    expect(estimateBody.data.formula).toContain("7.2%");

    const summaryResponse = await app.request(
      `/api/shipments/${shipment.id}/duty-summary`,
    );
    expect(summaryResponse.status).toBe(200);
    const summaryBody =
      (await summaryResponse.json()) as DutyShipmentSummaryResponse;
    expect(summaryBody.data.estimatedBaseDuty).toBe(720);
    expect(summaryBody.data.calculationCompleteness).toBe("partial");
    expect(summaryBody.data.disclaimer).toContain("Additional measures");
  });

  it("flags China-origin additional duty review without inventing Section 301 rates", async () => {
    const { app, shipment } = await seedShipment();
    await importJsonFixture(app);

    const productResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "FLASK-CN",
          description: "Vacuum flask",
          htsCode: "9617.00.10.00",
          countryOfOrigin: "China",
          quantity: 10,
          unitOfMeasure: "EA",
          unitPrice: 50,
        }),
      },
    );
    const productBody = (await productResponse.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const estimateResponse = await app.request(
      `/api/products/${productBody.data.id}/duty-estimate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originCountry: "China",
          customsValueMajor: 10000,
          currency: "USD",
        }),
      },
    );
    const estimateBody =
      (await estimateResponse.json()) as DutyEstimateResponse;
    createdEstimateIds.push(estimateBody.data.id);

    expect(estimateBody.data.baseDutyAmount).toBe(720);
    expect(estimateBody.data.calculationStatus).toBe(
      "requires_additional_duty_review",
    );
    expect(estimateBody.data.estimatedTotalDuty).toBeNull();
    expect(
      estimateBody.data.calculationNotes.some((note) =>
        note.toLowerCase().includes("section 301"),
      ),
    ).toBe(true);
  });

  it("rejects missing customs value and preserves history on recalculation", async () => {
    const { app, shipment } = await seedShipment();
    await importJsonFixture(app);

    const productResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "FLASK-HIST",
          description: "Vacuum flask",
          htsCode: "9617.00.10.00",
          countryOfOrigin: "Germany",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 10,
        }),
      },
    );
    const productBody = (await productResponse.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const invalid = await app.request(
      `/api/products/${productBody.data.id}/duty-estimate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originCountry: "Germany",
          customsValueMajor: 0,
          currency: "USD",
        }),
      },
    );
    expect(invalid.status).toBe(400);

    const first = await app.request(
      `/api/products/${productBody.data.id}/duty-estimate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originCountry: "Germany",
          customsValueMajor: 10000,
          currency: "USD",
        }),
      },
    );
    const firstBody = (await first.json()) as DutyEstimateResponse;
    createdEstimateIds.push(firstBody.data.id);

    const second = await app.request(
      `/api/products/${productBody.data.id}/duty-estimate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originCountry: "Germany",
          customsValueMajor: 20000,
          currency: "USD",
        }),
      },
    );
    const secondBody = (await second.json()) as DutyEstimateResponse;
    createdEstimateIds.push(secondBody.data.id);

    expect(secondBody.data.baseDutyAmount).toBe(1440);
    expect(secondBody.data.id).not.toBe(firstBody.data.id);

    const staleRows = await db
      .select()
      .from(dutyEstimates)
      .where(eq(dutyEstimates.id, firstBody.data.id));
    expect(staleRows[0]?.isStale).toBe(true);
    expect(staleRows[0]?.supersededById).toBe(secondBody.data.id);

    const review = await app.request(
      `/api/duty-estimates/${secondBody.data.id}/review`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          calculationStatus: "reviewed",
          reviewNotes: "Reviewed base duty only",
        }),
      },
    );
    expect(review.status).toBe(200);
  });

  it("marks Free rates as zero base duty", async () => {
    const { app, shipment } = await seedShipment();
    await importJsonFixture(app);

    const productResponse = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "HORSE-1",
          description: "Purebred breeding animals",
          htsCode: "0101.21.00",
          countryOfOrigin: "Canada",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 1000,
        }),
      },
    );
    const productBody = (await productResponse.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const estimateResponse = await app.request(
      `/api/products/${productBody.data.id}/duty-estimate`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originCountry: "Canada",
          customsValueMajor: 5000,
          currency: "USD",
        }),
      },
    );
    const estimateBody =
      (await estimateResponse.json()) as DutyEstimateResponse;
    createdEstimateIds.push(estimateBody.data.id);
    expect(estimateBody.data.rateType).toBe("free");
    expect(estimateBody.data.baseDutyAmount).toBe(0);
  });
});
