import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, count, desc, eq, like, or } from "drizzle-orm";
import type {
  CreateDocumentMetaInput,
  ListDocumentsQuery,
  ListShipmentDocumentsQuery,
} from "@clearentry/shared";
import { type Database, db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import { companies, documents, shipments } from "../../database/schema";
import { env } from "../../config";
import { HttpError } from "../../lib/http-error";
import {
  createDocumentStorage,
  getDocumentStorage,
} from "../../storage";
import type { ObjectStorage } from "../../storage/object-storage";
import {
  getExtension,
  validateUploadedFile,
} from "../../storage/file-validation";
import {
  cleanupTempFiles,
  PdfRenderError,
  renderPdfPages,
} from "../extractions/ocr/pdf-page-renderer";
import { mapDocument } from "./documents.mapper";
import {
  downloadDocumentPostgres,
  getDocumentPostgres,
  listAllDocumentsPostgres,
  listDocumentsForShipmentPostgres,
  removeDocumentPostgres,
  uploadDocumentPostgres,
} from "./documents.postgres";

function normalizeOptional(value: string | null | undefined) {
  if (value == null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function createDocumentsService(options?: {
  database?: Database;
  storage?: ObjectStorage;
  maxUploadBytes?: number;
}) {
  const database = options?.database ?? defaultDb;
  const storage = options?.storage ?? getDocumentStorage();
  const maxUploadBytes = options?.maxUploadBytes ?? env.maxUploadBytes;

  async function ensureShipment(shipmentId: string) {
    const rows = await database
      .select({
        shipment: shipments,
        company: {
          id: companies.id,
          name: companies.name,
          code: companies.code,
        },
      })
      .from(shipments)
      .innerJoin(companies, eq(companies.id, shipments.companyId))
      .where(eq(shipments.id, shipmentId))
      .limit(1);

    const row = rows[0];
    if (!row) {
      throw new HttpError(404, "Shipment not found");
    }
    return row;
  }

  async function getDocumentCount(shipmentId: string) {
    const [row] = await database
      .select({ value: count(documents.id) })
      .from(documents)
      .where(eq(documents.shipmentId, shipmentId));
    return Number(row?.value) || 0;
  }

  async function findDocument(id: string) {
    const rows = await database
      .select({
        document: documents,
        shipment: {
          id: shipments.id,
          reference: shipments.reference,
        },
        company: {
          id: companies.id,
          name: companies.name,
          code: companies.code,
        },
      })
      .from(documents)
      .innerJoin(shipments, eq(shipments.id, documents.shipmentId))
      .innerJoin(companies, eq(companies.id, shipments.companyId))
      .where(eq(documents.id, id))
      .limit(1);

    return rows[0] ?? null;
  }

  return {
    async listForShipment(
      shipmentId: string,
      query: ListShipmentDocumentsQuery = { documentType: "all" },
    ) {
      if (isPostgresProvider()) {
        return listDocumentsForShipmentPostgres(shipmentId, query);
      }

      await ensureShipment(shipmentId);

      const filters = [eq(documents.shipmentId, shipmentId)];

      if (query.documentType && query.documentType !== "all") {
        filters.push(eq(documents.documentType, query.documentType));
      }

      if (query.search) {
        const term = `%${query.search}%`;
        filters.push(
          or(
            like(documents.originalFilename, term),
            like(documents.notes, term),
            like(documents.documentType, term),
          )!,
        );
      }

      const rows = await database
        .select({
          document: documents,
          shipment: {
            id: shipments.id,
            reference: shipments.reference,
          },
          company: {
            id: companies.id,
            name: companies.name,
            code: companies.code,
          },
        })
        .from(documents)
        .innerJoin(shipments, eq(shipments.id, documents.shipmentId))
        .innerJoin(companies, eq(companies.id, shipments.companyId))
        .where(and(...filters))
        .orderBy(desc(documents.uploadedAt));

      return {
        data: rows.map((row) =>
          mapDocument(row.document, row.shipment, row.company),
        ),
        meta: {
          documentCount: await getDocumentCount(shipmentId),
        },
      };
    },

    async listAll(query: ListDocumentsQuery) {
      if (isPostgresProvider()) {
        return listAllDocumentsPostgres(query);
      }

      const filters = [];

      if (query.documentType && query.documentType !== "all") {
        filters.push(eq(documents.documentType, query.documentType));
      }
      if (query.companyId) {
        filters.push(eq(companies.id, query.companyId));
      }
      if (query.shipmentId) {
        filters.push(eq(documents.shipmentId, query.shipmentId));
      }
      if (query.search) {
        const term = `%${query.search}%`;
        filters.push(
          or(
            like(documents.originalFilename, term),
            like(documents.notes, term),
            like(shipments.reference, term),
            like(companies.name, term),
            like(companies.code, term),
          )!,
        );
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;

      const rows = await database
        .select({
          document: documents,
          shipment: {
            id: shipments.id,
            reference: shipments.reference,
          },
          company: {
            id: companies.id,
            name: companies.name,
            code: companies.code,
          },
        })
        .from(documents)
        .innerJoin(shipments, eq(shipments.id, documents.shipmentId))
        .innerJoin(companies, eq(companies.id, shipments.companyId))
        .where(whereClause)
        .orderBy(desc(documents.uploadedAt));

      return {
        data: rows.map((row) =>
          mapDocument(row.document, row.shipment, row.company),
        ),
        meta: {
          documentCount: rows.length,
        },
      };
    },

    async upload(
      shipmentId: string,
      meta: CreateDocumentMetaInput,
      file: {
        originalFilename: string;
        mimeType: string;
        buffer: Buffer;
      },
    ) {
      if (isPostgresProvider()) {
        return uploadDocumentPostgres(shipmentId, meta, file, {
          storage,
          maxUploadBytes,
        });
      }

      await ensureShipment(shipmentId);

      const validated = validateUploadedFile({
        originalFilename: file.originalFilename,
        mimeType: file.mimeType,
        size: file.buffer.length,
        buffer: file.buffer,
        maxBytes: maxUploadBytes,
      });

      const extension =
        getExtension(validated.safeOriginalFilename) ?? validated.extension;
      const id = createId();
      const storageKey = `shipments/${shipmentId}/${id}.${extension}`;

      await storage.putObject(storageKey, file.buffer);

      try {
        await database.insert(documents).values({
          id,
          shipmentId,
          documentType: meta.documentType,
          originalFilename: validated.safeOriginalFilename,
          storageKey,
          mimeType: validated.mimeType,
          fileSize: file.buffer.length,
          notes: normalizeOptional(meta.notes),
        });
      } catch (error) {
        await storage.deleteObject(storageKey);
        throw error;
      }

      const created = await findDocument(id);
      if (!created) {
        await storage.deleteObject(storageKey);
        throw new HttpError(500, "Document metadata was not saved");
      }

      return {
        data: mapDocument(
          created.document,
          created.shipment,
          created.company,
        ),
        meta: {
          documentCount: await getDocumentCount(shipmentId),
        },
      };
    },

    async download(id: string) {
      if (isPostgresProvider()) {
        return downloadDocumentPostgres(id);
      }

      const existing = await findDocument(id);
      if (!existing) {
        throw new HttpError(404, "Document not found");
      }

      const buffer = await storage.getObject(existing.document.storageKey);

      return {
        buffer,
        document: mapDocument(
          existing.document,
          existing.shipment,
          existing.company,
        ),
      };
    },

    /**
     * Render a single PDF page (or return an image document) for review highlighting.
     * Does not expose filesystem paths. Coordinates remain normalized client-side.
     */
    async previewPage(id: string, pageNumber: number) {
      if (!Number.isInteger(pageNumber) || pageNumber < 1) {
        throw new HttpError(400, "pageNumber must be a positive integer");
      }

      let mimeType: string;
      let buffer: Buffer;
      let document: ReturnType<typeof mapDocument>;

      if (isPostgresProvider()) {
        const existing = await getDocumentPostgres(id);
        if (!existing) {
          throw new HttpError(404, "Document not found");
        }
        mimeType = existing.mimeType;
        buffer = await storage.getObject(existing.storageKey);
        document = existing.document;
      } else {
        const existing = await findDocument(id);
        if (!existing) {
          throw new HttpError(404, "Document not found");
        }
        mimeType = existing.document.mimeType;
        buffer = await storage.getObject(existing.document.storageKey);
        document = mapDocument(
          existing.document,
          existing.shipment,
          existing.company,
        );
      }

      if (mimeType === "image/jpeg" || mimeType === "image/png") {
        if (pageNumber !== 1) {
          throw new HttpError(404, "Image documents only have page 1");
        }
        return {
          buffer,
          mimeType,
          pageNumber: 1,
          pageCount: 1,
          document,
        };
      }

      if (mimeType !== "application/pdf") {
        throw new HttpError(
          415,
          "Page preview is only available for PDF and image documents",
        );
      }

      const tempDir = await fs.mkdtemp(
        path.join(os.tmpdir(), "clearentry-preview-"),
      );
      try {
        const rendered = await renderPdfPages(
          buffer,
          {
            dpi: Math.min(env.ocrDpi, 144),
            maxPages: 1,
            tempDir,
          },
          [pageNumber],
        );
        const page = rendered.pages[0];
        if (!page) {
          throw new HttpError(404, `Page ${pageNumber} was not found`);
        }
        return {
          buffer: page.png,
          mimeType: "image/png",
          pageNumber: page.pageNumber,
          pageCount: rendered.pageCount,
          width: page.width,
          height: page.height,
          document,
        };
      } catch (error) {
        if (error instanceof HttpError) throw error;
        if (error instanceof PdfRenderError) {
          throw new HttpError(
            error.code === "password_protected" ? 422 : 400,
            error.message,
          );
        }
        throw new HttpError(500, "Unable to render document page preview");
      } finally {
        await cleanupTempFiles(
          (
            await fs.readdir(tempDir).catch(() => [])
          ).map((name) => path.join(tempDir, name)),
        );
        await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
      }
    },

    async remove(id: string) {
      if (isPostgresProvider()) {
        return removeDocumentPostgres(id);
      }

      const existing = await findDocument(id);
      if (!existing) {
        throw new HttpError(404, "Document not found");
      }

      await database.delete(documents).where(eq(documents.id, id));
      try {
        await storage.deleteObject(existing.document.storageKey);
      } catch {
        // Best-effort blob cleanup — metadata already removed.
      }

      return {
        meta: {
          documentCount: await getDocumentCount(existing.document.shipmentId),
        },
      };
    },
  };
}

export const documentsService = createDocumentsService();

export function createDocumentsServiceWithRoots(options: {
  database: Database;
  documentsRoot: string;
  maxUploadBytes?: number;
}) {
  return createDocumentsService({
    database: options.database,
    storage: createDocumentStorage(options.documentsRoot),
    maxUploadBytes: options.maxUploadBytes,
  });
}
