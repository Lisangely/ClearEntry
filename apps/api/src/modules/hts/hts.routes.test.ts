import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type {
  CompanyResponse,
  HtsImportResponse,
  HtsProductReviewResponse,
  HtsSearchResponse,
  HtsShipmentSummaryResponse,
  ProductResponse,
  ShipmentResponse,
} from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import {
  companies,
  htsClassificationReviews,
  htsCodes,
  htsEditions,
  products,
  shipments,
} from "../../database/schema";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdProductIds: string[] = [];
const createdEditionIds: string[] = [];
const createdReviewIds: string[] = [];

afterEach(async () => {
  for (const id of createdReviewIds.splice(0)) {
    await db
      .delete(htsClassificationReviews)
      .where(eq(htsClassificationReviews.id, id));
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

function fixturePath() {
  return path.join(
    import.meta.dirname,
    "fixtures",
    "usitc-hts-2025-basic-sample.csv",
  );
}

async function seedShipment() {
  const app = createApp({ db });
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "HTS Test Co",
      code: `H${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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
      reference: `HTS-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      companyId: companyBody.data.id,
      originCountry: "China",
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

async function importFixture(app: ReturnType<typeof createApp>) {
  const form = new FormData();
  form.set(
    "file",
    new File([fs.readFileSync(fixturePath())], "usitc-sample.csv", {
      type: "text/csv",
    }),
  );
  form.set("editionLabel", "2025 HTSA Basic Edition Sample");
  form.set("source", "USITC Harmonized Tariff Schedule");
  form.set(
    "sourceUrl",
    "https://www.usitc.gov/2025_htsa_basic_edition",
  );
  form.set("effectiveFrom", "2025-01-01");
  form.set("importToken", "local-hts-import");

  const response = await app.request("/api/hts/import", {
    method: "POST",
    body: form,
  });
  expect(response.status).toBe(201);
  const body = (await response.json()) as HtsImportResponse;
  createdEditionIds.push(body.data.edition.id);
  return body;
}

describe("HTS reference import and search", () => {
  it("imports official sample CSV and searches by code/description", async () => {
    const { app } = await seedShipment();
    const imported = await importFixture(app);
    expect(imported.data.importedCount).toBeGreaterThan(10);
    expect(imported.data.edition.editionLabel).toContain("2025");
    expect(imported.data.summary.fileChecksum).toMatch(/^[a-f0-9]{64}$/);
    expect(imported.data.summary.alreadyImported).toBe(false);
    expect(imported.data.edition.isActive).toBe(true);

    const byCode = await app.request("/api/hts/search?code=6109.10.00");
    expect(byCode.status).toBe(200);
    const codeBody = (await byCode.json()) as HtsSearchResponse;
    expect(codeBody.meta.referenceDataAvailable).toBe(true);
    expect(
      codeBody.data.some((row) => row.normalizedCode.startsWith("61091000")),
    ).toBe(true);

    const byDescription = await app.request(
      "/api/hts/search?description=keyboards",
    );
    expect(byDescription.status).toBe(200);
    const descriptionBody = (await byDescription.json()) as HtsSearchResponse;
    expect(
      descriptionBody.data.some((row) =>
        row.description.toLowerCase().includes("keyboard"),
      ),
    ).toBe(true);
  });

  it("imports official 2026 JSON sample and verifies 9617.00.10.00", async () => {
    const { app } = await seedShipment();
    const jsonPath = path.join(
      import.meta.dirname,
      "fixtures",
      "usitc-hts-2026-revision-23-sample.json",
    );
    const form = new FormData();
    form.set(
      "file",
      new File([fs.readFileSync(jsonPath)], "usitc-hts-2026-revision-23-sample.json", {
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
    expect(body.data.edition.fileFormat).toBe("json");
    expect(body.data.summary.totalEntriesImported).toBeGreaterThan(20);

    const lookup = await app.request("/api/hts/9617.00.10.00");
    expect(lookup.status).toBe(200);
    const lookupBody = (await lookup.json()) as {
      data: {
        htsCode: string;
        description: string;
        unitOfQuantity: string | null;
        generalRate: string | null;
        editionLabel: string;
      } | null;
      meta: { validation: { existsInReference: boolean } };
    };
    expect(lookupBody.meta.validation.existsInReference).toBe(true);
    expect(lookupBody.data?.description).toBe(
      "Having a capacity not exceeding 1 liter",
    );
    expect(lookupBody.data?.unitOfQuantity).toBe("No.");
    expect(lookupBody.data?.generalRate).toBe("7.2%");
    expect(lookupBody.data?.editionLabel).toContain("2026");
  });

  it("is idempotent for duplicate edition file checksums", async () => {
    const { app } = await seedShipment();
    const first = await importFixture(app);
    const second = await importFixture(app);
    expect(second.data.summary.alreadyImported).toBe(true);
    expect(second.data.edition.id).toBe(first.data.edition.id);
    expect(second.data.summary.fileChecksum).toBe(
      first.data.summary.fileChecksum,
    );
  });

  it("rejects incorrect dataset format", async () => {
    const { app } = await seedShipment();
    const form = new FormData();
    form.set(
      "file",
      new File(["not-a-valid-hts-dataset"], "bad.json", {
        type: "application/json",
      }),
    );
    form.set("editionLabel", "Bad File");
    form.set("importToken", "local-hts-import");
    const response = await app.request("/api/hts/import", {
      method: "POST",
      body: form,
    });
    expect(response.status).toBe(400);
  });

  it("rejects import without the local import token", async () => {
    const { app } = await seedShipment();
    const form = new FormData();
    form.set(
      "file",
      new File([fs.readFileSync(fixturePath())], "usitc-sample.csv", {
        type: "text/csv",
      }),
    );
    form.set("editionLabel", "Blocked Import");
    form.set("importToken", "wrong-token");
    const response = await app.request("/api/hts/import", {
      method: "POST",
      body: form,
    });
    expect(response.status).toBe(403);
  });
});

describe("HTS validation and product review", () => {
  it("reports missing, invalid, not found, and valid reference statuses", async () => {
    const { app, shipment } = await seedShipment();
    await importFixture(app);

    const missingProduct = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "NO-HTS",
          description: "Monitor without code",
          countryOfOrigin: "China",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 10,
        }),
      },
    );
    const missingBody = (await missingProduct.json()) as ProductResponse;
    createdProductIds.push(missingBody.data.id);
    const missingReview = await app.request(
      `/api/products/${missingBody.data.id}/hts-review`,
    );
    const missingReviewBody =
      (await missingReview.json()) as HtsProductReviewResponse;
    expect(missingReviewBody.data.validation.status).toBe("missing_hts_code");

    const invalidProduct = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "BAD-HTS",
          description: "Invalid format product",
          htsCode: "ABC",
          countryOfOrigin: "China",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 10,
        }),
      },
    );
    const invalidBody = (await invalidProduct.json()) as ProductResponse;
    createdProductIds.push(invalidBody.data.id);
    const invalidReview = await app.request(
      `/api/products/${invalidBody.data.id}/hts-review`,
    );
    const invalidReviewBody =
      (await invalidReview.json()) as HtsProductReviewResponse;
    expect(invalidReviewBody.data.validation.status).toBe("invalid_format");

    const notFoundProduct = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "NF-HTS",
          description: "Unknown code product",
          htsCode: "9999.99.99",
          countryOfOrigin: "China",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 10,
        }),
      },
    );
    const notFoundBody = (await notFoundProduct.json()) as ProductResponse;
    createdProductIds.push(notFoundBody.data.id);
    const notFoundReview = await app.request(
      `/api/products/${notFoundBody.data.id}/hts-review`,
    );
    const notFoundReviewBody =
      (await notFoundReview.json()) as HtsProductReviewResponse;
    expect(notFoundReviewBody.data.validation.status).toBe("code_not_found");

    const validProduct = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "OK-HTS",
          description: "Cotton t-shirt",
          htsCode: "6109.10.00",
          countryOfOrigin: "China",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 10,
        }),
      },
    );
    const validBody = (await validProduct.json()) as ProductResponse;
    createdProductIds.push(validBody.data.id);
    const validReview = await app.request(
      `/api/products/${validBody.data.id}/hts-review`,
    );
    const validReviewBody =
      (await validReview.json()) as HtsProductReviewResponse;
    expect(validReviewBody.data.validation.existsInReference).toBe(true);
    expect(
      ["valid_reference_code", "needs_classification_review"].includes(
        validReviewBody.data.validation.status,
      ),
    ).toBe(true);
    expect(validReviewBody.data.disclaimer).toContain(
      "does not prove that the product is correctly classified",
    );
  });

  it("persists classification review history and confirmation", async () => {
    const { app, shipment } = await seedShipment();
    await importFixture(app);

    const created = await app.request(`/api/shipments/${shipment.id}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "REVIEW-1",
        description: "Keyboard",
        htsCode: "8471.60.20.00",
        countryOfOrigin: "China",
        quantity: 2,
        unitOfMeasure: "EA",
        unitPrice: 15,
      }),
    });
    const productBody = (await created.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const draft = await app.request(
      `/api/products/${productBody.data.id}/hts-review`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selectedHtsCode: "8471.60.20.00",
          reviewNotes: "Checking keyboard classification",
          reviewStatus: "draft",
        }),
      },
    );
    expect(draft.status).toBe(201);
    const draftBody = (await draft.json()) as { data: { id: string } };
    createdReviewIds.push(draftBody.data.id);

    const confirmed = await app.request(
      `/api/hts-reviews/${draftBody.data.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reviewStatus: "confirmed",
          reviewNotes: "Confirmed against USITC description for keyboards",
          applySelectedCodeToProduct: true,
        }),
      },
    );
    expect(confirmed.status).toBe(200);

    const review = await app.request(
      `/api/products/${productBody.data.id}/hts-review`,
    );
    const reviewBody = (await review.json()) as HtsProductReviewResponse;
    expect(reviewBody.data.latestReview?.reviewStatus).toBe("confirmed");
    expect(reviewBody.data.reviewHistory.length).toBeGreaterThanOrEqual(1);
    expect(reviewBody.data.product.htsCode).toBe("8471.60.20.00");
  });

  it("returns shipment HTS summary and flags ambiguous descriptions", async () => {
    const { app, shipment } = await seedShipment();
    await importFixture(app);

    const created = await app.request(`/api/shipments/${shipment.id}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "AMBIG-1",
        description: "Fresh red apples for retail sale",
        htsCode: "8471.60.20.00",
        countryOfOrigin: "China",
        quantity: 1,
        unitOfMeasure: "EA",
        unitPrice: 5,
      }),
    });
    const productBody = (await created.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const summary = await app.request(
      `/api/shipments/${shipment.id}/hts-summary`,
    );
    expect(summary.status).toBe(200);
    const summaryBody = (await summary.json()) as HtsShipmentSummaryResponse;
    expect(summaryBody.data.totalProducts).toBe(1);
    expect(summaryBody.data.referenceDataAvailable).toBe(true);
    expect(summaryBody.data.products[0]?.validationStatus).toBeTruthy();

    const review = await app.request(
      `/api/products/${productBody.data.id}/hts-review`,
    );
    const reviewBody = (await review.json()) as HtsProductReviewResponse;
    expect(reviewBody.data.validation.existsInReference).toBe(true);
    expect(reviewBody.data.validation.status).toBe(
      "needs_classification_review",
    );
    expect(
      reviewBody.data.validation.consistencyNotes.some((note) =>
        note.toLowerCase().includes("additional review"),
      ),
    ).toBe(true);
  });

  it("reports reference data unavailable before import", async () => {
    await db.delete(htsCodes);
    await db.delete(htsEditions);

    const { app, shipment } = await seedShipment();
    const created = await app.request(`/api/shipments/${shipment.id}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "PRE-IMPORT",
        description: "Widget",
        htsCode: "8471.60.20.00",
        countryOfOrigin: "China",
        quantity: 1,
        unitOfMeasure: "EA",
        unitPrice: 5,
      }),
    });
    const productBody = (await created.json()) as ProductResponse;
    createdProductIds.push(productBody.data.id);

    const review = await app.request(
      `/api/products/${productBody.data.id}/hts-review`,
    );
    expect(review.status).toBe(200);
    const reviewBody = (await review.json()) as HtsProductReviewResponse;
    expect(reviewBody.data.validation.status).toBe(
      "reference_data_unavailable",
    );
  });
});

