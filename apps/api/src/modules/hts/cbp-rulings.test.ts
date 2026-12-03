import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { cbpRulingRelationships, cbpRulings } from "../../database/schema";
import { compareProductToRuling } from "./cbp-ruling-matching";
import { getCrossAutomationStatus } from "./cbp-cross-client";
import { understandProduct } from "./product-understanding";

const createdRulingIds: string[] = [];

afterEach(async () => {
  for (const id of createdRulingIds.splice(0)) {
    await db
      .delete(cbpRulingRelationships)
      .where(eq(cbpRulingRelationships.rulingId, id));
    await db.delete(cbpRulings).where(eq(cbpRulings.id, id));
  }
});

describe("CBP CROSS research foundation", () => {
  it("reports automated CROSS retrieval as disabled", () => {
    const status = getCrossAutomationStatus();
    expect(status.automatedRetrievalEnabled).toBe(false);
    expect(status.mode).toBe("manual_research_required");
  });

  it("imports a manual verified ruling via API and updates by ruling number", async () => {
    const app = createApp({ db });
    const created = await app.request("/api/cbp-rulings/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rulingNumber: "N123456",
        rulingDate: "2020-01-15",
        officialUrl: "https://rulings.cbp.gov/ruling/N123456",
        productDescription:
          "Plastic protective cover designed to fit a tablet computer",
        productType: "Protective cover",
        materials: "plastic",
        intendedUse: "Protect tablet during use",
        htsCode: "3926.90.99",
        reasoning:
          "Classified as other article of plastics based on facts presented.",
        status: "historical_requires_verification",
        importToken: "local-hts-import",
        relatedRulings: [
          {
            relatedRulingNumber: "N999001",
            relationshipType: "related",
            sourceReference: "user research note",
          },
        ],
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      data: { id: string; rulingNumber: string; relationships: unknown[] };
    };
    createdRulingIds.push(createdBody.data.id);
    expect(createdBody.data.rulingNumber).toBe("N123456");
    expect(createdBody.data.relationships).toHaveLength(1);

    const updated = await app.request("/api/cbp-rulings/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rulingNumber: "n123456",
        productDescription:
          "Plastic protective cover designed to fit a tablet computer — updated notes",
        materials: "plastic",
        htsCode: "3926.90.9985",
        status: "unknown_status",
        importToken: "local-hts-import",
      }),
    });
    expect(updated.status).toBe(201);
    const updatedBody = (await updated.json()) as {
      data: { id: string; htsCode: string | null };
    };
    expect(updatedBody.data.id).toBe(createdBody.data.id);
    expect(updatedBody.data.htsCode).toBe("3926.90.9985");

    const byId = await app.request(
      `/api/cbp-rulings/${createdBody.data.id}`,
    );
    expect(byId.status).toBe(200);

    const searchAll = await app.request("/api/cbp-rulings/search");
    expect(searchAll.status).toBe(200);
    const searchAllBody = (await searchAll.json()) as {
      data: Array<{ rulingNumber: string }>;
      meta: { automatedRetrievalEnabled: boolean };
    };
    expect(
      searchAllBody.data.some((row) => row.rulingNumber === "N123456"),
    ).toBe(true);

    const search = await app.request("/api/cbp-rulings/search?q=tablet");
    expect(search.status).toBe(200);
    const searchBody = (await search.json()) as {
      data: Array<{ rulingNumber: string }>;
      meta: { automatedRetrievalEnabled: boolean };
    };
    expect(
      searchBody.data.some((row) => row.rulingNumber === "N123456"),
    ).toBe(true);
    expect(searchBody.meta.automatedRetrievalEnabled).toBe(false);

    const forbidden = await app.request("/api/cbp-rulings/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rulingNumber: "N222",
        productDescription: "x",
        importToken: "wrong",
      }),
    });
    expect(forbidden.status).toBe(403);
  });

  it("compares tablet cover facts without treating a tablet computer ruling as strong", () => {
    const understanding = understandProduct({
      description: "Tablet Cover",
      attributes: { material: "plastic" },
    });

    const coverMatch = compareProductToRuling({
      understanding,
      attributes: { material: "plastic", intendedUse: "protect tablet" },
      ruling: {
        rulingNumber: "N111",
        productDescription: "Plastic protective cover for a tablet computer",
        productType: "Protective cover",
        materials: "plastic",
        intendedUse: "protect tablet while in use",
        status: "historical_requires_verification",
      },
    });
    expect(coverMatch.similarityLabel).toMatch(
      /highly_comparable_facts|potentially_comparable/,
    );

    const deviceMatch = compareProductToRuling({
      understanding,
      attributes: { material: "plastic" },
      ruling: {
        rulingNumber: "N222",
        productDescription: "Portable tablet computer with touchscreen display",
        productType: "Tablet computer",
        materials: "plastic and metal",
        intendedUse: "computing",
        status: "unknown_status",
      },
    });
    expect(deviceMatch.similarityLabel).not.toBe("highly_comparable_facts");
    expect(
      deviceMatch.factualDifferences.some((item) =>
        /target object/i.test(item),
      ),
    ).toBe(true);
  });

  it("interprets car seat cover and motor cover as accessories, not the target goods", () => {
    const seat = understandProduct({
      description: "Car Seat Cover",
      attributes: {},
    });
    expect(seat.mainProductType.toLowerCase()).toMatch(/cover|seat cover/);
    expect(seat.targetObject?.toLowerCase()).toMatch(/seat|car|vehicle/);

    const motorCover = understandProduct({
      description: "Electric Motor Cover",
      attributes: {},
    });
    expect(motorCover.mainProductType.toLowerCase()).toMatch(/cover|housing/);
    expect(motorCover.categories).not.toContain("industrial_equipment");
  });
});
