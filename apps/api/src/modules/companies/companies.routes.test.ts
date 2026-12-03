import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { CompanyResponse } from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { companies } from "../../database/schema";
import { createId } from "../../database/ids";

const createdIds: string[] = [];

afterEach(async () => {
  for (const id of createdIds.splice(0)) {
    await db.delete(companies).where(eq(companies.id, id));
  }
});

async function createCompany(payload: Record<string, unknown> = {}) {
  const app = createApp();
  const code = `C${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`;

  const response = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Acme Imports",
      code,
      country: "United States",
      contactName: "Alex Rivera",
      contactEmail: "alex@acme.example",
      status: "active",
      ...payload,
    }),
  });

  const body = (await response.json()) as CompanyResponse & { error?: string };
  if (response.status === 201 && body.data?.id) {
    createdIds.push(body.data.id);
  }

  return { response, body, code };
}

describe("companies API", () => {
  it("creates a company", async () => {
    const { response, body, code } = await createCompany();

    expect(response.status).toBe(201);
    expect(body.data).toMatchObject({
      name: "Acme Imports",
      code,
      country: "United States",
      status: "active",
      shipmentCount: 0,
    });
    expect(body.data.id).toBeTruthy();
  });

  it("lists and retrieves companies", async () => {
    const created = await createCompany({ name: "Beacon Logistics" });
    expect(created.response.status).toBe(201);

    const app = createApp();

    const listResponse = await app.request("/api/companies?search=Beacon");
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as {
      data: Array<{ id: string }>;
    };
    expect(
      listBody.data.some((row) => row.id === created.body.data.id),
    ).toBe(true);

    const detailResponse = await app.request(
      `/api/companies/${created.body.data.id}`,
    );
    expect(detailResponse.status).toBe(200);
    const detailBody = (await detailResponse.json()) as CompanyResponse;
    expect(detailBody.data).toMatchObject({
      id: created.body.data.id,
      name: "Beacon Logistics",
      recentShipments: [],
      shipmentCount: 0,
    });
  });

  it("updates a company and toggles status", async () => {
    const created = await createCompany();
    expect(created.response.status).toBe(201);

    const app = createApp();

    const patchResponse = await app.request(
      `/api/companies/${created.body.data.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contactName: "Jordan Lee",
          status: "inactive",
        }),
      },
    );

    expect(patchResponse.status).toBe(200);
    const patchBody = (await patchResponse.json()) as CompanyResponse;
    expect(patchBody.data).toMatchObject({
      contactName: "Jordan Lee",
      status: "inactive",
    });
  });

  it("rejects invalid input and duplicate codes", async () => {
    const app = createApp();

    const invalidResponse = await app.request("/api/companies", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "",
        code: "",
        country: "",
      }),
    });
    expect(invalidResponse.status).toBe(400);

    const uniqueCode = `DUP${createId().replaceAll("-", "").slice(0, 6).toUpperCase()}`;
    const first = await createCompany({ code: uniqueCode });
    expect(first.response.status).toBe(201);

    const duplicate = await createCompany({ code: uniqueCode.toLowerCase() });
    expect(duplicate.response.status).toBe(409);
    expect(duplicate.body.error).toMatch(/already exists/i);
  });
});
