import { afterEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type {
  CompanyResponse,
  ProductResponse,
  ShipmentResponse,
} from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import {
  chapter98ClassificationHistory,
  chapter98CompanyReferences,
  companies,
  htsCodes,
  htsEditions,
  products,
  shipments,
} from "../../database/schema";
import { scheduleReturnedGoodsClassification } from "./returned-goods.service";
import * as XLSX from "xlsx";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdProductIds: string[] = [];
const createdEditionIds: string[] = [];

afterEach(async () => {
  for (const id of createdProductIds.splice(0)) {
    await db
      .delete(chapter98ClassificationHistory)
      .where(eq(chapter98ClassificationHistory.productId, id));
    await db.delete(products).where(eq(products.id, id));
  }
  for (const id of createdShipmentIds.splice(0)) {
    await db.delete(shipments).where(eq(shipments.id, id));
  }
  for (const id of createdCompanyIds.splice(0)) {
    await db
      .delete(chapter98CompanyReferences)
      .where(eq(chapter98CompanyReferences.companyId, id));
    await db.delete(companies).where(eq(companies.id, id));
  }
  for (const id of createdEditionIds.splice(0)) {
    await db.delete(htsCodes).where(eq(htsCodes.editionId, id));
    await db.delete(htsEditions).where(eq(htsEditions.id, id));
  }
});

async function seedReturnedShipment() {
  const app = createApp();
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Returned Goods Co",
      code: `R${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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
      reference: `RET-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      companyId: companyBody.data.id,
      originCountry: "United States",
      destinationCountry: "United States",
      transportationMode: "air",
      currency: "USD",
      status: "draft",
    }),
  });
  const shipmentBody = (await shipmentResponse.json()) as ShipmentResponse;
  createdShipmentIds.push(shipmentBody.data.id);

  await db.update(htsEditions).set({ isActive: false });
  const editionId = createId();
  createdEditionIds.push(editionId);
  await db.insert(htsEditions).values({
    id: editionId,
    editionLabel: "2026 HTS Revision Test",
    source: "USITC",
    importStatus: "completed",
    isActive: true,
    importedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const catalog = [
    ["9801.00.10", "98010010", "Returned goods provision", "tariff_line", 0, null],
    [
      "9801.00.10.43",
      "9801001043",
      "Articles provided for in headings 8470, 8471, 8472 or 8473",
      "statistical",
      3,
      "43",
    ],
    ["9801.00.10.45", "9801001045", "Other", "statistical", 3, "45"],
    ["9801.00.10.98", "9801001098", "Other", "statistical", 2, "98"],
    [
      "8471.30.0100",
      "8471300100",
      "Portable automatic data processing machines",
      "statistical",
      3,
      "00",
    ],
  ] as const;
  for (const [htsCode, normalized, description, level, indent, suffix] of catalog) {
    await db.insert(htsCodes).values({
      id: createId(),
      editionId,
      htsCode,
      normalizedCode: normalized,
      description,
      classificationLevel: level,
      indent,
      statisticalSuffix: suffix,
      createdAt: new Date(),
    });
  }

  const productResponse = await app.request(
    `/api/shipments/${shipmentBody.data.id}/products`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "LAPTOP-RET",
        productName: "Returned Laptop",
        description: "Portable computer returned after export",
        htsCode: "8471.30.0100",
        countryOfOrigin: "US",
        quantity: 1,
        unitOfMeasure: "EA",
        unitPrice: 900,
      }),
    },
  );
  const productBody = (await productResponse.json()) as ProductResponse;
  createdProductIds.push(productBody.data.id);
  return { app, shipment: shipmentBody.data, product: productBody.data };
}

describe("Returned goods dual HTS workflow", () => {
  it("keeps ordinary products unchanged when returned goods is off", async () => {
    const { app, product } = await seedReturnedShipment();
    const listed = await app.request(
      `/api/products/${product.id}/returned-goods`,
    );
    expect(listed.status).toBe(200);
    const body = (await listed.json()) as {
      data: { regularHtsCode: string | null; chapter98EligibilityStatus: string };
    };
    expect(body.data.regularHtsCode).toBe("8471.30.0100");
    expect(body.data.chapter98EligibilityStatus).toBe("not_applicable");
  });

  it("maps official Chapter 98 suffix without replacing regular HTS", async () => {
    const { app, shipment, product } = await seedReturnedShipment();
    await app.request(`/api/shipments/${shipment.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ containsReturnedGoods: true }),
    });
    const updated = await app.request(`/api/products/${product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        isReturnedGoods: true,
        returnReason: "Returned after export",
        originalExportDate: "2025-06-01",
        returnDate: "2026-01-15",
        countryOfExport: "MX",
        evidence: ["prior export invoice"],
      }),
    });
    expect(updated.status).toBe(200);
    const body = (await updated.json()) as {
      data: {
        regularHtsCode: string | null;
        chapter98HtsCode: string | null;
        chapter98ValidationStatus: string;
        chapter98EligibilityStatus: string;
      };
    };
    expect(body.data.regularHtsCode).toBe("8471.30.0100");
    expect(body.data.chapter98HtsCode).toBe("9801.00.10.43");
    expect(body.data.chapter98ValidationStatus).toBe("valid");
    expect(body.data.chapter98EligibilityStatus).not.toBe("eligible_approved");

    const stored = await db
      .select()
      .from(products)
      .where(eq(products.id, product.id));
    expect(stored[0]?.htsCode).toBe("8471.30.0100");
    expect(stored[0]?.chapter98HtsCode).toBe("9801.00.10.43");
  });

  it("approves eligibility only after explicit user action and exports both codes", async () => {
    const { app, shipment, product } = await seedReturnedShipment();
    await app.request(`/api/products/${product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        isReturnedGoods: true,
        originalExportDate: "2025-06-01",
        returnDate: "2026-01-15",
        countryOfExport: "MX",
        evidence: ["prior export invoice"],
      }),
    });
    const approved = await app.request(
      `/api/products/${product.id}/returned-goods/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "Reviewed export docs" }),
      },
    );
    expect(approved.status).toBe(200);
    const approvedBody = (await approved.json()) as {
      data: { chapter98EligibilityStatus: string; chapter98HtsCode: string | null };
    };
    expect(approvedBody.data.chapter98EligibilityStatus).toBe("eligible_approved");

    await app.request(`/api/shipments/${shipment.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ containsReturnedGoods: true }),
    });
    const excel = await app.request(
      `/api/shipments/${shipment.id}/commercial-invoice.xlsx`,
    );
    expect(excel.status).toBe(200);
    expect(excel.headers.get("X-ClearEntry-Review-Warnings")).toBe("0");
    const buffer = Buffer.from(await excel.arrayBuffer());
    const workbook = XLSX.read(buffer, { type: "buffer" });
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      workbook.Sheets["Commercial Invoice"]!,
    );
    expect(rows[0]?.["Regular HTS"]).toBe("8471.30.0100");
    expect(rows[0]?.["Chapter 98 HTS"]).toBe("9801.00.10.43");
  });

  it("rejects a Chapter 98 proposal with a required reason", async () => {
    const { app, product } = await seedReturnedShipment();
    await app.request(`/api/products/${product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isReturnedGoods: true }),
    });
    const missing = await app.request(
      `/api/products/${product.id}/returned-goods/reject`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    expect(missing.status).toBe(400);
    const rejected = await app.request(
      `/api/products/${product.id}/returned-goods/reject`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "Goods were improved abroad" }),
      },
    );
    expect(rejected.status).toBe(200);
    const body = (await rejected.json()) as {
      data: { chapter98EligibilityStatus: string };
    };
    expect(body.data.chapter98EligibilityStatus).toBe("not_eligible");
  });

  it("does not mark every product returned when only the shipment flag is on", async () => {
    const { app, shipment, product } = await seedReturnedShipment();
    const second = await app.request(`/api/shipments/${shipment.id}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "REGULAR-1",
        productName: "Regular goods",
        description: "Ordinary merchandise",
        htsCode: "8471.30.0100",
        countryOfOrigin: "CN",
        quantity: 1,
        unitOfMeasure: "EA",
        unitPrice: 10,
      }),
    });
    const secondBody = (await second.json()) as ProductResponse;
    createdProductIds.push(secondBody.data.id);

    await app.request(`/api/shipments/${shipment.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ containsReturnedGoods: true }),
    });
    await app.request(`/api/products/${product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isReturnedGoods: true }),
    });

    const returned = (await (
      await app.request(`/api/products/${product.id}/returned-goods`)
    ).json()) as { data: { chapter98EligibilityStatus: string } };
    const ordinary = (await (
      await app.request(`/api/products/${secondBody.data.id}/returned-goods`)
    ).json()) as { data: { chapter98EligibilityStatus: string } };
    expect(returned.data.chapter98EligibilityStatus).not.toBe("not_applicable");
    expect(ordinary.data.chapter98EligibilityStatus).toBe("not_applicable");
  });

  it("rejects an invented Chapter 98 suffix that is not in the active edition", async () => {
    const { app, product } = await seedReturnedShipment();
    const updated = await app.request(`/api/products/${product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        isReturnedGoods: true,
        documentChapter98HtsCode: "9801.00.10.00",
      }),
    });
    const body = (await updated.json()) as {
      data: { chapter98ValidationStatus: string; regularHtsCode: string | null };
    };
    expect(body.data.regularHtsCode).toBe("8471.30.0100");
    expect(body.data.chapter98ValidationStatus).toBe("invalid");
  });

  it("keeps Chapter 98 pending when regular HTS is missing", async () => {
    const { app, shipment } = await seedReturnedShipment();
    const created = await app.request(`/api/shipments/${shipment.id}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "NO-HTS",
        description: "Returned item without HTS",
        countryOfOrigin: "US",
        quantity: 1,
        unitOfMeasure: "EA",
        unitPrice: 5,
      }),
    });
    const createdBody = (await created.json()) as ProductResponse;
    createdProductIds.push(createdBody.data.id);
    const updated = await app.request(
      `/api/products/${createdBody.data.id}/returned-goods`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isReturnedGoods: true }),
      },
    );
    const body = (await updated.json()) as {
      data: { chapter98ValidationStatus: string; chapter98HtsCode: string | null };
    };
    expect(body.data.chapter98ValidationStatus).toBe("regular_hts_uncertain");
    expect(body.data.chapter98HtsCode).toBeNull();
  });

  it("exports a pending Chapter 98 state in PDF without fabricating a completed code", async () => {
    const { app, shipment, product } = await seedReturnedShipment();
    await app.request(`/api/shipments/${shipment.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ containsReturnedGoods: true }),
    });
    await app.request(`/api/products/${product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isReturnedGoods: true }),
    });
    const pdf = await app.request(
      `/api/shipments/${shipment.id}/commercial-invoice.pdf`,
    );
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("X-ClearEntry-Review-Warnings")).not.toBe("0");
    const buffer = Buffer.from(await pdf.arrayBuffer());
    expect(buffer.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("persists dual HTS after a new app instance, matching a process restart", async () => {
    const { app, product } = await seedReturnedShipment();
    await app.request(`/api/products/${product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        isReturnedGoods: true,
        originalExportDate: "2025-06-01",
        returnDate: "2026-01-15",
        countryOfExport: "MX",
        evidence: ["prior export invoice"],
      }),
    });
    const restarted = createApp();
    const listed = await restarted.request(
      `/api/products/${product.id}/returned-goods`,
    );
    const body = (await listed.json()) as {
      data: { regularHtsCode: string | null; chapter98HtsCode: string | null };
    };
    expect(body.data.regularHtsCode).toBe("8471.30.0100");
    expect(body.data.chapter98HtsCode).toBe("9801.00.10.43");
  });

  it("does not treat foreign origin as automatically ineligible within 3 years", async () => {
    const { app, product } = await seedReturnedShipment();
    await db
      .update(products)
      .set({ countryOfOrigin: "CN" })
      .where(eq(products.id, product.id));
    const updated = await app.request(`/api/products/${product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        isReturnedGoods: true,
        originalExportDate: "2025-06-01",
        returnDate: "2026-01-15",
        countryOfExport: "CN",
        evidence: ["prior export invoice"],
      }),
    });
    const body = (await updated.json()) as {
      data: { chapter98EligibilityStatus: string; regularHtsCode: string | null };
    };
    expect(body.data.regularHtsCode).toBe("8471.30.0100");
    expect(body.data.chapter98EligibilityStatus).not.toBe("not_eligible");
    expect(body.data.chapter98EligibilityStatus).not.toBe("eligible_approved");
  });

  it("marks improved or altered goods as not eligible for 9801.00.10", async () => {
    const { app, product } = await seedReturnedShipment();
    const updated = await app.request(`/api/products/${product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        isReturnedGoods: true,
        returnReason: "Goods improved in condition after repair abroad",
        originalExportDate: "2025-06-01",
        returnDate: "2026-01-15",
        countryOfExport: "MX",
        evidence: ["prior export invoice"],
      }),
    });
    const body = (await updated.json()) as {
      data: { chapter98EligibilityStatus: string; chapter98HtsCode: string | null };
    };
    expect(body.data.chapter98EligibilityStatus).toBe("not_eligible");
    expect(body.data.chapter98HtsCode).toBe("9801.00.10.43");
  });

  it("does not finalize Chapter 98 when the regular HTS is invalid", async () => {
    const { app, product } = await seedReturnedShipment();
    await db
      .update(products)
      .set({ htsCode: "9999.99.9999" })
      .where(eq(products.id, product.id));
    const updated = await app.request(`/api/products/${product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isReturnedGoods: true }),
    });
    const body = (await updated.json()) as {
      data: { chapter98ValidationStatus: string; chapter98HtsCode: string | null };
    };
    expect(body.data.chapter98ValidationStatus).toBe("regular_hts_uncertain");
    expect(body.data.chapter98HtsCode).toBeNull();
  });

  it("rechecks an approved Chapter 98 code after a tariff edition change", async () => {
    const { app, product } = await seedReturnedShipment();
    await app.request(`/api/products/${product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        isReturnedGoods: true,
        originalExportDate: "2025-06-01",
        returnDate: "2026-01-15",
        countryOfExport: "MX",
        evidence: ["prior export invoice"],
      }),
    });
    await app.request(`/api/products/${product.id}/returned-goods/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes: "Reviewed" }),
    });
    const editionId = createdEditionIds[createdEditionIds.length - 1]!;
    await db
      .delete(htsCodes)
      .where(
        and(
          eq(htsCodes.editionId, editionId),
          eq(htsCodes.normalizedCode, "9801001043"),
        ),
      );
    const revalidated = await app.request(
      `/api/products/${product.id}/returned-goods/revalidate`,
      { method: "POST" },
    );
    const body = (await revalidated.json()) as {
      data: { chapter98ValidationStatus: string; chapter98HtsCode: string | null };
    };
    expect(editionId).toBeTruthy();
    expect(body.data.chapter98HtsCode).toBe("9801.00.10.43");
    expect(body.data.chapter98ValidationStatus).toBe("not_in_edition");
  });

  it("does not reuse another company's approved Chapter 98 decision", async () => {
    const first = await seedReturnedShipment();
    await first.app.request(`/api/products/${first.product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        isReturnedGoods: true,
        originalExportDate: "2025-06-01",
        returnDate: "2026-01-15",
        countryOfExport: "MX",
        evidence: ["importer declaration"],
      }),
    });
    await first.app.request(
      `/api/products/${first.product.id}/returned-goods/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "Company A review" }),
      },
    );

    const second = await seedReturnedShipment();
    const updated = await second.app.request(
      `/api/products/${second.product.id}/returned-goods`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isReturnedGoods: true }),
      },
    );
    const body = (await updated.json()) as {
      data: { chapter98EligibilityStatus: string };
    };
    expect(body.data.chapter98EligibilityStatus).not.toBe("eligible_approved");
  });

  it("does not schedule duplicate returned-goods classification jobs", async () => {
    const { product } = await seedReturnedShipment();
    await new Promise((resolve) => setTimeout(resolve, 40));
    await db
      .update(products)
      .set({
        isReturnedGoods: true,
        chapter98ValidationStatus: "pending",
      })
      .where(eq(products.id, product.id));
    const before = await db
      .select()
      .from(chapter98ClassificationHistory)
      .where(eq(chapter98ClassificationHistory.productId, product.id));
    scheduleReturnedGoodsClassification(product.id);
    scheduleReturnedGoodsClassification(product.id);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const after = await db
      .select()
      .from(chapter98ClassificationHistory)
      .where(eq(chapter98ClassificationHistory.productId, product.id));
    expect(after.length - before.length).toBe(1);
  });

  it("revalidates Chapter 98 after the regular HTS changes", async () => {
    const { app, product } = await seedReturnedShipment();
    await app.request(`/api/products/${product.id}/returned-goods`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        isReturnedGoods: true,
        originalExportDate: "2025-06-01",
        returnDate: "2026-01-15",
        countryOfExport: "MX",
        evidence: ["prior export invoice"],
      }),
    });
    const editionId = createdEditionIds[createdEditionIds.length - 1]!;
    await db.insert(htsCodes).values({
      id: createId(),
      editionId,
      htsCode: "8517.62.0090",
      normalizedCode: "8517620090",
      description: "Machines for the reception, conversion and transmission",
      classificationLevel: "statistical",
      indent: 3,
      statisticalSuffix: "90",
      createdAt: new Date(),
    });
    await db.insert(htsCodes).values({
      id: createId(),
      editionId,
      htsCode: "9801.00.10.53",
      normalizedCode: "9801001053",
      description:
        "Articles provided for in headings 8517, 8519, 8525, 8527 or 8529",
      classificationLevel: "statistical",
      indent: 3,
      statisticalSuffix: "53",
      createdAt: new Date(),
    });
    await app.request(`/api/products/${product.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ htsCode: "8517.62.0090" }),
    });
    const revalidated = await app.request(
      `/api/products/${product.id}/returned-goods/revalidate`,
      { method: "POST" },
    );
    const body = (await revalidated.json()) as {
      data: { regularHtsCode: string | null; chapter98HtsCode: string | null };
    };
    expect(body.data.regularHtsCode).toBe("8517.62.0090");
    expect(body.data.chapter98HtsCode).toBe("9801.00.10.53");
  });
});

