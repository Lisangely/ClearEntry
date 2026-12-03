import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type {
  CompanyResponse,
  DocumentListResponse,
  DocumentResponse,
  ShipmentResponse,
} from "@clearentry/shared";
import { createApp } from "../../app";
import { db } from "../../database/client";
import { createId } from "../../database/ids";
import { companies, documents, shipments } from "../../database/schema";
import { createDocumentsService } from "./documents.service";
import { createLocalObjectStorage } from "../../storage/object-storage";

const createdCompanyIds: string[] = [];
const createdShipmentIds: string[] = [];
const createdDocumentIds: string[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  for (const id of createdDocumentIds.splice(0)) {
    await db.delete(documents).where(eq(documents.id, id));
  }
  for (const id of createdShipmentIds.splice(0)) {
    await db.delete(shipments).where(eq(shipments.id, id));
  }
  for (const id of createdCompanyIds.splice(0)) {
    await db.delete(companies).where(eq(companies.id, id));
  }
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function pdfBuffer(content = "ClearEntry test PDF") {
  return Buffer.from(`%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n1 0 obj\n<<>>\nendobj\n${content}\n%%EOF\n`);
}

function pngBuffer() {
  return Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
    0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
    0x00, 0x00, 0x03, 0x00, 0x01, 0x00, 0x05, 0xfe, 0xd4, 0xef, 0x00, 0x00,
    0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
}

async function seedShipment() {
  const app = createApp();
  const companyResponse = await app.request("/api/companies", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Docs Test Co",
      code: `D${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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
      reference: `DOC-${createId().replaceAll("-", "").slice(0, 8).toUpperCase()}`,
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

  return { shipment: shipmentBody.data, company: companyBody.data };
}

describe("documents service", () => {
  it("uploads, lists, downloads, and deletes documents", async () => {
    const { shipment } = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-docs-"));
    tempDirs.push(tempDir);

    const service = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
      maxUploadBytes: 1024 * 1024,
    });

    const uploaded = await service.upload(
      shipment.id,
      { documentType: "commercial_invoice", notes: "Invoice scan" },
      {
        originalFilename: "invoice.pdf",
        mimeType: "application/pdf",
        buffer: pdfBuffer(),
      },
    );

    createdDocumentIds.push(uploaded.data.id);
    expect(uploaded.data.originalFilename).toBe("invoice.pdf");
    expect(uploaded.data.documentType).toBe("commercial_invoice");
    expect(uploaded.data.previewable).toBe(true);
    expect(uploaded.meta.documentCount).toBe(1);

    const storedFiles = fs.readdirSync(
      path.join(tempDir, "shipments", shipment.id),
    );
    expect(storedFiles.length).toBe(1);

    const listed = await service.listForShipment(shipment.id, {
      documentType: "all",
    });
    expect(listed.data).toHaveLength(1);

    const downloaded = await service.download(uploaded.data.id);
    expect(downloaded.buffer.subarray(0, 4).toString("utf8")).toBe("%PDF");

    const removed = await service.remove(uploaded.data.id);
    expect(removed.meta.documentCount).toBe(0);
    createdDocumentIds.pop();
    expect(fs.existsSync(path.join(tempDir, "shipments", shipment.id, storedFiles[0]!))).toBe(
      false,
    );
  });

  it("rejects invalid files and keeps metadata consistent", async () => {
    const { shipment } = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-docs-"));
    tempDirs.push(tempDir);

    const service = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
      maxUploadBytes: 1024 * 1024,
    });

    await expect(
      service.upload(
        shipment.id,
        { documentType: "packing_list" },
        {
          originalFilename: "malware.exe",
          mimeType: "application/octet-stream",
          buffer: Buffer.from("MZ fake executable"),
        },
      ),
    ).rejects.toThrow(/unsupported file type/i);

    await expect(
      service.upload(
        shipment.id,
        { documentType: "packing_list" },
        {
          originalFilename: "fake.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from("not a pdf"),
        },
      ),
    ).rejects.toThrow(/valid pdf/i);

    await expect(
      service.upload(
        createId(),
        { documentType: "other" },
        {
          originalFilename: "note.csv",
          mimeType: "text/csv",
          buffer: Buffer.from("a,b\n1,2\n"),
        },
      ),
    ).rejects.toThrow(/shipment not found/i);

    const png = await service.upload(
      shipment.id,
      { documentType: "other" },
      {
        originalFilename: "photo.png",
        mimeType: "image/png",
        buffer: pngBuffer(),
      },
    );
    createdDocumentIds.push(png.data.id);
    expect(png.data.mimeType).toBe("image/png");
  });

  it("lists documents across companies through the HTTP API", async () => {
    const { shipment, company } = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-docs-"));
    tempDirs.push(tempDir);

    const service = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });

    const uploaded = await service.upload(
      shipment.id,
      { documentType: "bill_of_lading" },
      {
        originalFilename: "bol.pdf",
        mimeType: "application/pdf",
        buffer: pdfBuffer("bill"),
      },
    );
    createdDocumentIds.push(uploaded.data.id);

    const app = createApp({ db, documentsRoot: tempDir });
    const response = await app.request(
      `/api/documents?companyId=${company.id}&documentType=bill_of_lading`,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as DocumentListResponse;
    expect(body.data.some((row) => row.id === uploaded.data.id)).toBe(true);

    const download = await app.request(`/api/documents/${uploaded.data.id}/download`);
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toContain("application/pdf");

    const imageUpload = await service.upload(
      shipment.id,
      { documentType: "commercial_invoice" },
      {
        originalFilename: "scan.png",
        mimeType: "image/png",
        buffer: pngBuffer(),
      },
    );
    createdDocumentIds.push(imageUpload.data.id);
    const pagePreview = await app.request(
      `/api/documents/${imageUpload.data.id}/pages/1`,
    );
    expect(pagePreview.status).toBe(200);
    expect(pagePreview.headers.get("content-type")).toContain("image/png");
    expect(pagePreview.headers.get("X-Page-Number")).toBe("1");
    expect(pagePreview.headers.get("X-Page-Count")).toBe("1");
  });

  it("uploads, downloads, and deletes through HTTP multipart endpoints", async () => {
    const { shipment } = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-docs-"));
    tempDirs.push(tempDir);
    const app = createApp({ db, documentsRoot: tempDir });

    const form = new FormData();
    form.append(
      "file",
      new File([pdfBuffer("http-upload")], "commercial-invoice.pdf", {
        type: "application/pdf",
      }),
    );
    form.append("documentType", "commercial_invoice");
    form.append("notes", "HTTP upload");

    const uploadResponse = await app.request(
      `/api/shipments/${shipment.id}/documents`,
      { method: "POST", body: form },
    );
    expect(uploadResponse.status).toBe(201);
    const uploaded = (await uploadResponse.json()) as DocumentResponse;
    createdDocumentIds.push(uploaded.data.id);
    expect(uploaded.data.originalFilename).toBe("commercial-invoice.pdf");
    expect(uploaded.data.fileSize).toBeGreaterThan(0);

    const listResponse = await app.request(
      `/api/shipments/${shipment.id}/documents`,
    );
    expect(listResponse.status).toBe(200);
    const listed = (await listResponse.json()) as DocumentListResponse;
    expect(listed.data).toHaveLength(1);

    const downloadResponse = await app.request(
      `/api/documents/${uploaded.data.id}/download`,
    );
    expect(downloadResponse.status).toBe(200);
    const downloaded = Buffer.from(await downloadResponse.arrayBuffer());
    expect(downloaded.subarray(0, 4).toString("utf8")).toBe("%PDF");

    const deleteResponse = await app.request(
      `/api/documents/${uploaded.data.id}`,
      { method: "DELETE" },
    );
    expect(deleteResponse.status).toBe(200);
    createdDocumentIds.pop();

    const missingDownload = await app.request(
      `/api/documents/${uploaded.data.id}/download`,
    );
    expect(missingDownload.status).toBe(404);
  });

  it("rejects invalid uploads over HTTP", async () => {
    const { shipment } = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-docs-"));
    tempDirs.push(tempDir);
    const app = createApp({
      db,
      documentsRoot: tempDir,
    });

    const exeForm = new FormData();
    exeForm.append(
      "file",
      new File([Buffer.from("MZ")], "payload.exe", {
        type: "application/octet-stream",
      }),
    );
    exeForm.append("documentType", "other");
    const exeResponse = await app.request(
      `/api/shipments/${shipment.id}/documents`,
      { method: "POST", body: exeForm },
    );
    expect(exeResponse.status).toBe(400);

    const fakePdfForm = new FormData();
    fakePdfForm.append(
      "file",
      new File([Buffer.from("not-a-pdf")], "fake.pdf", {
        type: "application/pdf",
      }),
    );
    fakePdfForm.append("documentType", "packing_list");
    const fakePdfResponse = await app.request(
      `/api/shipments/${shipment.id}/documents`,
      { method: "POST", body: fakePdfForm },
    );
    expect(fakePdfResponse.status).toBe(400);

    const oversizedService = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
      maxUploadBytes: 16,
    });
    await expect(
      oversizedService.upload(
        shipment.id,
        { documentType: "other" },
        {
          originalFilename: "too-big.csv",
          mimeType: "text/csv",
          buffer: Buffer.from("a,b,c,d,e,f,g,h,i,j,k,l,m,n,o,p,q"),
        },
      ),
    ).rejects.toThrow(/maximum upload size/i);
  });

  it("keeps documents available after recreating the service (restart)", async () => {
    const { shipment } = await seedShipment();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-docs-"));
    tempDirs.push(tempDir);

    const firstService = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });

    const uploaded = await firstService.upload(
      shipment.id,
      { documentType: "certificate_of_origin" },
      {
        originalFilename: "coo.png",
        mimeType: "image/png",
        buffer: pngBuffer(),
      },
    );
    createdDocumentIds.push(uploaded.data.id);

    const restartedService = createDocumentsService({
      database: db,
      storage: createLocalObjectStorage(tempDir),
    });

    const downloaded = await restartedService.download(uploaded.data.id);
    expect(downloaded.buffer.equals(pngBuffer())).toBe(true);

    const listed = await restartedService.listForShipment(shipment.id, {
      documentType: "all",
    });
    expect(listed.data.some((row) => row.id === uploaded.data.id)).toBe(true);
  });
});
