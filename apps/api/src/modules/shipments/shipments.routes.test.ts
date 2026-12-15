import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { CompanyResponse, ShipmentResponse } from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import { companies, shipments } from "../../database/schema";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];

afterEach(async () => {
  for (const id of createdShipmentIds.splice(0)) {
    await db.delete(shipments).where(eq(shipments.id, id));
  }

  for (const id of createdCompanyIds.splice(0)) {
    await db.delete(companies).where(eq(companies.id, id));
  }
});

async function createCompany(name = "Ocean Trade LLC") {
  const app = createApp();
  const code = `S${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
  const response = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      code,
      country: "United States",
      status: "active",
    }),
  });

  const body = (await response.json()) as CompanyResponse;
  expect(response.status).toBe(201);
  createdCompanyIds.push(body.data.id);
  return body.data;
}

async function createShipment(
  companyId: string,
  payload: Record<string, unknown> = {},
) {
  const app = createApp();
  const reference = `SHP-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`;

  const response = await app.request("/api/shipments", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      reference,
      companyId,
      originCountry: "China",
      destinationCountry: "United States",
      transportationMode: "ocean",
      currency: "USD",
      status: "draft",
      ...payload,
    }),
  });

  const body = (await response.json()) as ShipmentResponse & { error?: string };
  if (response.status === 201 && body.data?.id) {
    createdShipmentIds.push(body.data.id);
  }

  return { response, body, reference };
}

describe("shipments API", () => {
  it("creates a shipment from the simplified create payload with USD and defaults", async () => {
    const company = await createCompany();
    const app = createApp();
    const reference = `PO-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`;
    const response = await app.request("/api/shipments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reference,
        companyId: company.id,
        description: "Simplified create",
        docketNumber: "DKT-MIN",
      }),
    });
    const body = (await response.json()) as ShipmentResponse & { error?: string };
    expect(response.status).toBe(201);
    expect(body.data).toMatchObject({
      reference,
      companyId: company.id,
      description: "Simplified create",
      docketNumber: "DKT-MIN",
      currency: "USD",
      originCountry: "TBD",
      destinationCountry: "US",
      transportationMode: "ocean",
      status: "draft",
    });
    if (body.data?.id) {
      createdShipmentIds.push(body.data.id);
    }
  });

  it("creates a shipment for an existing company", async () => {
    const company = await createCompany();
    const { response, body, reference } = await createShipment(company.id, {
      supplier: "Shanghai Exports",
      estimatedArrival: "2026-12-01",
      docketNumber: "DKT-1001",
    });

    expect(response.status).toBe(201);
    expect(body.data).toMatchObject({
      reference,
      companyId: company.id,
      company: {
        id: company.id,
        name: company.name,
        code: company.code,
      },
      docketNumber: "DKT-1001",
      originCountry: "China",
      destinationCountry: "United States",
      transportationMode: "ocean",
      status: "draft",
      productCount: 0,
      documentCount: 0,
      estimatedArrival: "2026-12-01",
    });
  });

  it("lists and filters shipments", async () => {
    const companyA = await createCompany("Alpha Freight");
    const companyB = await createCompany("Beta Freight");

    const shipmentA = await createShipment(companyA.id, {
      originCountry: "Vietnam",
      status: "in_progress",
      reference: `ALPHA-${createId().slice(0, 6).toUpperCase()}`,
    });
    expect(shipmentA.response.status).toBe(201);

    const shipmentB = await createShipment(companyB.id, {
      originCountry: "Mexico",
      status: "draft",
      reference: `BETA-${createId().slice(0, 6).toUpperCase()}`,
    });
    expect(shipmentB.response.status).toBe(201);

    const app = createApp();

    const byCompany = await app.request(
      `/api/shipments?companyId=${companyA.id}`,
    );
    expect(byCompany.status).toBe(200);
    const byCompanyBody = (await byCompany.json()) as {
      data: Array<{ id: string }>;
    };
    expect(byCompanyBody.data.every((row) => row.id === shipmentA.body.data.id || row.id !== shipmentB.body.data.id)).toBe(true);
    expect(
      byCompanyBody.data.some((row) => row.id === shipmentA.body.data.id),
    ).toBe(true);
    expect(
      byCompanyBody.data.some((row) => row.id === shipmentB.body.data.id),
    ).toBe(false);

    const byStatus = await app.request("/api/shipments?status=in_progress");
    const byStatusBody = (await byStatus.json()) as {
      data: Array<{ id: string; status: string }>;
    };
    expect(
      byStatusBody.data.some((row) => row.id === shipmentA.body.data.id),
    ).toBe(true);

    const byOrigin = await app.request("/api/shipments?originCountry=Mexico");
    const byOriginBody = (await byOrigin.json()) as {
      data: Array<{ id: string }>;
    };
    expect(
      byOriginBody.data.some((row) => row.id === shipmentB.body.data.id),
    ).toBe(true);
  });

  it("updates a shipment", async () => {
    const company = await createCompany();
    const created = await createShipment(company.id);
    expect(created.response.status).toBe(201);

    const app = createApp();
    const response = await app.request(`/api/shipments/${created.body.data.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "under_review",
        consignee: "ClearEntry Importer",
        description: "Updated description",
      }),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as ShipmentResponse;
    expect(body.data).toMatchObject({
      status: "under_review",
      consignee: "ClearEntry Importer",
      description: "Updated description",
    });
  });

  it("deletes a shipment and returns 404 afterwards", async () => {
    const company = await createCompany();
    const created = await createShipment(company.id);
    expect(created.response.status).toBe(201);
    const shipmentId = created.body.data.id;

    const app = createApp();
    const deleted = await app.request(`/api/shipments/${shipmentId}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(200);
    const deletedBody = (await deleted.json()) as {
      data: { id: string; reference: string };
    };
    expect(deletedBody.data).toMatchObject({
      id: shipmentId,
      reference: created.reference,
    });

    // Already removed from tracking list so afterEach does not fail.
    const trackedIndex = createdShipmentIds.indexOf(shipmentId);
    if (trackedIndex >= 0) createdShipmentIds.splice(trackedIndex, 1);

    const missing = await app.request(`/api/shipments/${shipmentId}`);
    expect(missing.status).toBe(404);

    const missingDelete = await app.request(`/api/shipments/${shipmentId}`, {
      method: "DELETE",
    });
    expect(missingDelete.status).toBe(404);
  });

  it("rejects invalid company references and invalid input", async () => {
    const app = createApp();

    const missingCompany = await app.request("/api/shipments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reference: `BAD-${createId().slice(0, 6).toUpperCase()}`,
        companyId: createId(),
        originCountry: "China",
        destinationCountry: "United States",
        transportationMode: "ocean",
      }),
    });
    expect(missingCompany.status).toBe(400);
    const missingBody = (await missingCompany.json()) as { error?: string };
    expect(missingBody.error).toMatch(/company/i);

    const invalid = await app.request("/api/shipments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reference: "",
        companyId: "",
        originCountry: "",
        destinationCountry: "",
        transportationMode: "spaceship",
      }),
    });
    expect(invalid.status).toBe(400);
  });
});
