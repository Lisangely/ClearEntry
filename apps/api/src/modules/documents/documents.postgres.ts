import type {
  CreateDocumentMetaInput,
  ListDocumentsQuery,
  ListShipmentDocumentsQuery,
  ShipmentDocument,
} from "@clearentry/shared";
import { env } from "../../config";
import { createId } from "../../database/ids";
import { getAppPostgresPool, requireEpochMs } from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import { getDocumentStorage } from "../../storage";
import type { ObjectStorage } from "../../storage/object-storage";
import {
  getExtension,
  validateUploadedFile,
} from "../../storage/file-validation";
import { mapDocument } from "./documents.mapper";

type DocumentJoinRow = {
  id: string;
  shipment_id: string;
  document_type: string;
  original_filename: string;
  storage_key: string;
  mime_type: string;
  file_size: number | string;
  notes: string | null;
  uploaded_at: number | string;
  shipment_reference: string;
  company_id: string;
  company_name: string;
  company_code: string;
};

function normalizeOptional(value: string | null | undefined) {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function toDocumentShape(row: DocumentJoinRow) {
  return {
    id: row.id,
    shipmentId: row.shipment_id,
    documentType: row.document_type,
    originalFilename: row.original_filename,
    storageKey: row.storage_key,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size),
    notes: row.notes,
    uploadedAt: new Date(requireEpochMs(row.uploaded_at)),
  };
}

function mapJoined(row: DocumentJoinRow): ShipmentDocument {
  return mapDocument(
    toDocumentShape(row),
    { id: row.shipment_id, reference: row.shipment_reference },
    {
      id: row.company_id,
      name: row.company_name,
      code: row.company_code,
    },
  );
}

async function ensureShipment(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query(
    `SELECT s.id
     FROM shipments s
     INNER JOIN companies c ON c.id = s.company_id
     WHERE s.id = $1
     LIMIT 1`,
    [shipmentId],
  );
  if (!result.rows[0]) {
    throw new HttpError(404, "Shipment not found");
  }
}

async function getDocumentCount(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{ value: number }>(
    `SELECT count(*)::int AS value FROM documents WHERE shipment_id = $1`,
    [shipmentId],
  );
  return Number(result.rows[0]?.value) || 0;
}

async function findDocument(id: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<DocumentJoinRow>(
    `SELECT d.*,
            s.reference AS shipment_reference,
            c.id AS company_id,
            c.name AS company_name,
            c.code AS company_code
     FROM documents d
     INNER JOIN shipments s ON s.id = d.shipment_id
     INNER JOIN companies c ON c.id = s.company_id
     WHERE d.id = $1
     LIMIT 1`,
    [id],
  );
  return result.rows[0] ?? null;
}

export async function listDocumentsForShipmentPostgres(
  shipmentId: string,
  query: ListShipmentDocumentsQuery = { documentType: "all" },
) {
  await ensureShipment(shipmentId);
  const pool = getAppPostgresPool();
  const filters = [`d.shipment_id = $1`];
  const params: unknown[] = [shipmentId];

  if (query.documentType && query.documentType !== "all") {
    params.push(query.documentType);
    filters.push(`d.document_type = $${params.length}`);
  }
  if (query.search) {
    params.push(`%${query.search}%`);
    const idx = params.length;
    filters.push(
      `(d.original_filename ILIKE $${idx} OR d.notes ILIKE $${idx} OR d.document_type ILIKE $${idx})`,
    );
  }

  const result = await pool.query<DocumentJoinRow>(
    `SELECT d.*,
            s.reference AS shipment_reference,
            c.id AS company_id,
            c.name AS company_name,
            c.code AS company_code
     FROM documents d
     INNER JOIN shipments s ON s.id = d.shipment_id
     INNER JOIN companies c ON c.id = s.company_id
     WHERE ${filters.join(" AND ")}
     ORDER BY d.uploaded_at DESC`,
    params,
  );

  return {
    data: result.rows.map(mapJoined),
    meta: {
      documentCount: await getDocumentCount(shipmentId),
    },
  };
}

export async function listAllDocumentsPostgres(query: ListDocumentsQuery) {
  const pool = getAppPostgresPool();
  const filters: string[] = [];
  const params: unknown[] = [];

  if (query.documentType && query.documentType !== "all") {
    params.push(query.documentType);
    filters.push(`d.document_type = $${params.length}`);
  }
  if (query.companyId) {
    params.push(query.companyId);
    filters.push(`c.id = $${params.length}`);
  }
  if (query.shipmentId) {
    params.push(query.shipmentId);
    filters.push(`d.shipment_id = $${params.length}`);
  }
  if (query.search) {
    params.push(`%${query.search}%`);
    const idx = params.length;
    filters.push(
      `(d.original_filename ILIKE $${idx} OR d.notes ILIKE $${idx} OR s.reference ILIKE $${idx} OR c.name ILIKE $${idx} OR c.code ILIKE $${idx})`,
    );
  }

  const where = filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : "";
  const result = await pool.query<DocumentJoinRow>(
    `SELECT d.*,
            s.reference AS shipment_reference,
            c.id AS company_id,
            c.name AS company_name,
            c.code AS company_code
     FROM documents d
     INNER JOIN shipments s ON s.id = d.shipment_id
     INNER JOIN companies c ON c.id = s.company_id
     ${where}
     ORDER BY d.uploaded_at DESC`,
    params,
  );

  return {
    data: result.rows.map(mapJoined),
    meta: {
      documentCount: result.rows.length,
    },
  };
}

export async function uploadDocumentPostgres(
  shipmentId: string,
  meta: CreateDocumentMetaInput,
  file: {
    originalFilename: string;
    mimeType: string;
    buffer: Buffer;
  },
  options?: {
    storage?: ObjectStorage;
    maxUploadBytes?: number;
  },
) {
  await ensureShipment(shipmentId);

  const storage = options?.storage ?? getDocumentStorage();
  const maxUploadBytes = options?.maxUploadBytes ?? env.maxUploadBytes;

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
  const now = Date.now();
  const pool = getAppPostgresPool();

  await storage.putObject(storageKey, file.buffer);

  try {
    await pool.query(
      `INSERT INTO documents (
         id, shipment_id, document_type, original_filename, storage_key,
         mime_type, file_size, notes, uploaded_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        id,
        shipmentId,
        meta.documentType,
        validated.safeOriginalFilename,
        storageKey,
        validated.mimeType,
        file.buffer.length,
        normalizeOptional(meta.notes),
        now,
      ],
    );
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
    data: mapJoined(created),
    meta: {
      documentCount: await getDocumentCount(shipmentId),
    },
  };
}

export async function getDocumentPostgres(id: string) {
  const existing = await findDocument(id);
  if (!existing) {
    return null;
  }
  return {
    row: existing,
    document: mapJoined(existing),
    storageKey: existing.storage_key,
    mimeType: existing.mime_type,
  };
}

export async function downloadDocumentPostgres(id: string) {
  const existing = await getDocumentPostgres(id);
  if (!existing) {
    throw new HttpError(404, "Document not found");
  }
  const storage = getDocumentStorage();
  const buffer = await storage.getObject(existing.storageKey);
  return {
    buffer,
    document: existing.document,
  };
}

export async function removeDocumentPostgres(id: string) {
  const existing = await findDocument(id);
  if (!existing) {
    throw new HttpError(404, "Document not found");
  }

  const pool = getAppPostgresPool();
  const storage = getDocumentStorage();

  // Clear dependent scan rows first so DELETE is not blocked by active jobs /
  // circular extraction_jobs ↔ document_extractions references under load.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `UPDATE extraction_jobs
       SET status = 'cancelled',
           progress_label = 'Cancelled',
           finished_at = $2,
           updated_at = $2
       WHERE document_id = $1
         AND status = ANY($3::text[])`,
      [
        id,
        Date.now(),
        [
          "pending",
          "preparing",
          "extracting_text",
          "ai_processing",
          "validating",
        ],
      ],
    );
    await client.query(
      `UPDATE extraction_jobs SET extraction_id = NULL WHERE document_id = $1`,
      [id],
    );
    await client.query(`DELETE FROM document_ocr_pages WHERE document_id = $1`, [
      id,
    ]);
    await client.query(
      `DELETE FROM document_extractions WHERE document_id = $1`,
      [id],
    );
    await client.query(`DELETE FROM extraction_jobs WHERE document_id = $1`, [
      id,
    ]);
    await client.query(`DELETE FROM documents WHERE id = $1`, [id]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  // Storage blob removal is best-effort: metadata is already gone from Postgres.
  // A Storage blip must not surface as "Delete failed" after a successful DB delete.
  try {
    await storage.deleteObject(existing.storage_key);
  } catch {
    // ignore
  }

  return {
    meta: {
      documentCount: await getDocumentCount(existing.shipment_id),
    },
  };
}

