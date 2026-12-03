import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  lineTotalMinor,
  toMinorUnits,
  type CompanyResponse,
  type ProductListResponse,
  type ProductResponse,
  type ShipmentResponse,
} from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import { companies, products, shipments } from "../../database/schema";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdProductIds: string[] = [];

afterEach(async () => {
  for (const id of createdProductIds.splice(0)) {
    await db.delete(products).where(eq(products.id, id));
  }
  for (const id of createdShipmentIds.splice(0)) {
    await db.delete(shipments).where(eq(shipments.id, id));
  }
  for (const id of createdCompanyIds.splice(0)) {
    await db.delete(companies).where(eq(companies.id, id));
  }
});

async function seedShipment() {
  const app = createApp();
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Product Test Co",
      code: `P${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      country: "United States",
      status: "active",
    }),
  });
  const companyBody = (await companyResponse.json()) as CompanyResponse;
  expect(companyResponse.status).toBe(201);
  createdCompanyIds.push(companyBody.data.id);

  const shipmentResponse = await app.request("/api/shipments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      reference: `SHP-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
      companyId: companyBody.data.id,
      originCountry: "China",
      destinationCountry: "United States",
      transportationMode: "ocean",
      currency: "USD",
      status: "draft",
    }),
  });
  const shipmentBody = (await shipmentResponse.json()) as ShipmentResponse;
  expect(shipmentResponse.status).toBe(201);
  createdShipmentIds.push(shipmentBody.data.id);

  return { app, shipment: shipmentBody.data };
}

describe("products API", () => {
  it("persists Product Name separately from Description", async () => {
    const { app, shipment } = await seedShipment();

    const create = await app.request(`/api/shipments/${shipment.id}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "ASTRO-1",
        productName: "Astronaut Starter Kit",
        description:
          "Educational space-themed activity kit containing toys and accessories.",
        countryOfOrigin: "China",
        quantity: 2,
        unitOfMeasure: "EA",
        unitPrice: 12.5,
      }),
    });
    expect(create.status).toBe(201);
    const created = (await create.json()) as ProductResponse;
    createdProductIds.push(created.data.id);
    expect(created.data.productName).toBe("Astronaut Starter Kit");
    expect(created.data.description).toMatch(/Educational space/i);

    const listed = await app.request(`/api/shipments/${shipment.id}/products`);
    const listBody = (await listed.json()) as ProductListResponse;
    const row = listBody.data.find((item) => item.id === created.data.id);
    expect(row?.productName).toBe("Astronaut Starter Kit");
    expect(row?.description).toMatch(/Educational space/i);

    const patched = await app.request(`/api/products/${created.data.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productName: "Astronaut Activity Kit",
        description: created.data.description,
      }),
    });
    expect(patched.status).toBe(200);
    const updated = (await patched.json()) as ProductResponse;
    expect(updated.data.productName).toBe("Astronaut Activity Kit");
    expect(updated.data.description).toMatch(/Educational space/i);
  });

  it("creates products and calculates line and shipment totals", async () => {
    const { app, shipment } = await seedShipment();

    const first = await app.request(`/api/shipments/${shipment.id}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "SKU-100",
        description: "Widget A",
        countryOfOrigin: "China",
        quantity: 10,
        unitOfMeasure: "EA",
        unitPrice: 12.5,
      }),
    });
    expect(first.status).toBe(201);
    const firstBody = (await first.json()) as ProductResponse;
    createdProductIds.push(firstBody.data.id);

    expect(firstBody.data.unitPrice).toBe(toMinorUnits(12.5));
    expect(firstBody.data.lineTotal).toBe(lineTotalMinor(10, toMinorUnits(12.5)));
    expect(firstBody.meta).toMatchObject({
      productCount: 1,
      totalQuantity: 10,
      totalDeclaredValue: lineTotalMinor(10, toMinorUnits(12.5)),
      currency: "USD",
    });

    const second = await app.request(`/api/shipments/${shipment.id}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "SKU-200",
        description: "Widget B",
        countryOfOrigin: "Vietnam",
        quantity: 2.5,
        unitOfMeasure: "KG",
        unitPrice: 4,
      }),
    });
    expect(second.status).toBe(201);
    const secondBody = (await second.json()) as ProductResponse;
    createdProductIds.push(secondBody.data.id);

    const expectedTotal =
      lineTotalMinor(10, toMinorUnits(12.5)) +
      lineTotalMinor(2.5, toMinorUnits(4));

    expect(secondBody.meta.totalQuantity).toBe(12.5);
    expect(secondBody.meta.totalDeclaredValue).toBe(expectedTotal);
    expect(secondBody.meta.productCount).toBe(2);

    const detail = await app.request(`/api/shipments/${shipment.id}`);
    const detailBody = (await detail.json()) as ShipmentResponse;
    expect(detailBody.data.totalQuantity).toBe(12.5);
    expect(detailBody.data.totalDeclaredValue).toBe(expectedTotal);
    expect(detailBody.data.productCount).toBe(2);
  });

  it("lists, updates, and deletes products", async () => {
    const { app, shipment } = await seedShipment();

    const created = await app.request(`/api/shipments/${shipment.id}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "SKU-EDIT",
        description: "Editable item",
        countryOfOrigin: "Mexico",
        quantity: 3,
        unitOfMeasure: "EA",
        unitPrice: 9.99,
      }),
    });
    const createdBody = (await created.json()) as ProductResponse;
    createdProductIds.push(createdBody.data.id);

    const list = await app.request(
      `/api/shipments/${shipment.id}/products?search=Editable`,
    );
    expect(list.status).toBe(200);
    const listBody = (await list.json()) as ProductListResponse;
    expect(listBody.data).toHaveLength(1);

    const updated = await app.request(`/api/products/${createdBody.data.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        quantity: 5,
        unitPrice: 10,
        description: "Updated item",
      }),
    });
    expect(updated.status).toBe(200);
    const updatedBody = (await updated.json()) as ProductResponse;
    expect(updatedBody.data).toMatchObject({
      quantity: 5,
      unitPrice: toMinorUnits(10),
      lineTotal: lineTotalMinor(5, toMinorUnits(10)),
      description: "Updated item",
    });
    expect(updatedBody.meta.totalDeclaredValue).toBe(
      lineTotalMinor(5, toMinorUnits(10)),
    );

    const removed = await app.request(`/api/products/${createdBody.data.id}`, {
      method: "DELETE",
    });
    expect(removed.status).toBe(200);
    const removedBody = (await removed.json()) as { meta: { productCount: number } };
    expect(removedBody.meta.productCount).toBe(0);
    createdProductIds.splice(
      createdProductIds.indexOf(createdBody.data.id),
      1,
    );

    const emptyList = await app.request(
      `/api/shipments/${shipment.id}/products`,
    );
    const emptyBody = (await emptyList.json()) as ProductListResponse;
    expect(emptyBody.data).toHaveLength(0);
  });

  it("rejects invalid shipment links and invalid input", async () => {
    const { app, shipment } = await seedShipment();

    const missingShipment = await app.request(
      `/api/shipments/${createId()}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "SKU-X",
          description: "Missing shipment",
          countryOfOrigin: "China",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 1,
        }),
      },
    );
    expect(missingShipment.status).toBe(404);

    const invalid = await app.request(`/api/shipments/${shipment.id}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "",
        description: "",
        countryOfOrigin: "",
        quantity: 0,
        unitOfMeasure: "",
        unitPrice: -1,
      }),
    });
    expect(invalid.status).toBe(400);

    const first = await app.request(`/api/shipments/${shipment.id}/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku: "DUP-SKU",
        description: "First",
        countryOfOrigin: "China",
        quantity: 1,
        unitOfMeasure: "EA",
        unitPrice: 1,
      }),
    });
    const firstBody = (await first.json()) as ProductResponse;
    createdProductIds.push(firstBody.data.id);

    const duplicate = await app.request(
      `/api/shipments/${shipment.id}/products`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: "DUP-SKU",
          description: "Second",
          countryOfOrigin: "China",
          quantity: 1,
          unitOfMeasure: "EA",
          unitPrice: 1,
        }),
      },
    );
    expect(duplicate.status).toBe(409);
  });
});
