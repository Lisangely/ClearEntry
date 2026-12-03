import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDatabase } from "./client";
import { migrateSqlite } from "./migrate";
import { companies, documents, products, shipments } from "./schema";
import { createId } from "./ids";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("database migrations", () => {
  it("creates the core tables and enforces relationships", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-db-"));
    tempDirs.push(tempDir);

    const databasePath = path.join(tempDir, "test.sqlite");
    const { sqlite, db, close } = createDatabase(databasePath);

    try {
      migrateSqlite(sqlite);

      const tableNames = sqlite
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`,
        )
        .all() as unknown as Array<{ name: string } | string[]>;

      const names = tableNames.map((row) =>
        Array.isArray(row) ? String(row[0]) : row.name,
      );

      expect(names).toEqual(
        expect.arrayContaining([
          "companies",
          "shipments",
          "products",
          "documents",
          "__drizzle_migrations",
        ]),
      );

      const companyId = createId();
      const shipmentId = createId();

      await db.insert(companies).values({
        id: companyId,
        name: "Acme Imports",
        code: "ACME",
        country: "US",
        status: "active",
      });

      await db.insert(shipments).values({
        id: shipmentId,
        companyId,
        reference: "SHP-001",
        originCountry: "CN",
        destinationCountry: "US",
        transportationMode: "ocean",
        currency: "USD",
        status: "draft",
      });

      await db.insert(products).values({
        id: createId(),
        shipmentId,
        sku: "SKU-1",
        description: "Widget",
        countryOfOrigin: "CN",
        quantity: 10,
        unitOfMeasure: "EA",
        unitPrice: 1250,
      });

      await db.insert(documents).values({
        id: createId(),
        shipmentId,
        documentType: "commercial_invoice",
        originalFilename: "invoice.pdf",
        storageKey: "documents/invoice.pdf",
        mimeType: "application/pdf",
        fileSize: 2048,
      });

      const productRows = await db.select().from(products);
      expect(productRows).toHaveLength(1);

      await expect(
        db.insert(shipments).values({
          id: createId(),
          companyId: createId(),
          reference: "SHP-404",
          originCountry: "CN",
          destinationCountry: "US",
          transportationMode: "ocean",
        }),
      ).rejects.toThrow();
    } finally {
      close();
    }
  });
});
