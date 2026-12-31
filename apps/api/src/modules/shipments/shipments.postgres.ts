import type {
  CreateShipmentInput,
  ListShipmentsQuery,
  Shipment,
  UpdateShipmentInput,
} from "@clearentry/shared";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  isForeignKeyViolation,
  isUniqueViolation,
  requireEpochMs,
  toEpochMs,
} from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import { getDocumentStorage } from "../../storage";
import type { ObjectStorage } from "../../storage/object-storage";
import { recordAuditEvent } from "../audit/audit.service";
import { mapShipment } from "./shipments.mapper";

type ShipmentRow = {
  id: string;
  company_id: string;
  reference: string;
  description: string | null;
  docket_number?: string | null;
  origin_country: string;
  destination_country: string;
  supplier: string | null;
  consignee: string | null;
  transportation_mode: string;
  bill_of_lading_number: string | null;
  container_number: string | null;
  estimated_departure: number | string | null;
  estimated_arrival: number | string | null;
  currency: string;
  status: string;
  contains_returned_goods?: number | null;
  created_at: number | string;
  updated_at: number | string;
  company_name?: string;
  company_code?: string;
  product_count?: number | string;
  document_count?: number | string;
  total_quantity?: number | string;
  total_declared_value?: number | string;
};

function normalizeOptional(value: string | null | undefined) {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function toShipmentShape(row: ShipmentRow) {
  return {
    id: row.id,
    companyId: row.company_id,
    reference: row.reference,
    description: row.description,
    docketNumber: row.docket_number ?? null,
    originCountry: row.origin_country,
    destinationCountry: row.destination_country,
    supplier: row.supplier,
    consignee: row.consignee,
    transportationMode: row.transportation_mode,
    billOfLadingNumber: row.bill_of_lading_number,
    containerNumber: row.container_number,
    estimatedDeparture:
      row.estimated_departure == null
        ? null
        : new Date(requireEpochMs(row.estimated_departure)),
    estimatedArrival:
      row.estimated_arrival == null
        ? null
        : new Date(requireEpochMs(row.estimated_arrival)),
    currency: row.currency,
    status: row.status,
    containsReturnedGoods: Boolean(row.contains_returned_goods),
    createdAt: new Date(requireEpochMs(row.created_at)),
    updatedAt: new Date(requireEpochMs(row.updated_at)),
  };
}

async function ensureCompanyExists(companyId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    id: string;
    name: string;
    code: string;
  }>(`SELECT id, name, code FROM companies WHERE id = $1 LIMIT 1`, [companyId]);
  const company = result.rows[0];
  if (!company) {
    throw new HttpError(400, "Company does not exist", {
      field: "companyId",
    });
  }
  return company;
}

async function ensureReferenceAvailable(reference: string, excludeId?: string) {
  const pool = getAppPostgresPool();
  const result = excludeId
    ? await pool.query(
        `SELECT id FROM shipments WHERE reference = $1 AND id <> $2 LIMIT 1`,
        [reference, excludeId],
      )
    : await pool.query(
        `SELECT id FROM shipments WHERE reference = $1 LIMIT 1`,
        [reference],
      );
  if (result.rows[0]) {
    throw new HttpError(409, "Shipment reference already exists", {
      field: "reference",
    });
  }
}

async function getMetrics(shipmentId: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<{
    product_count: number;
    document_count: number;
    total_quantity: number;
    total_declared_value: number;
  }>(
    `SELECT
       (SELECT count(*)::int FROM products WHERE shipment_id = $1) AS product_count,
       (SELECT count(*)::int FROM documents WHERE shipment_id = $1) AS document_count,
       (SELECT coalesce(sum(quantity), 0)::float FROM products WHERE shipment_id = $1) AS total_quantity,
       (SELECT coalesce(sum((round(quantity * unit_price))::bigint), 0)::bigint
          FROM products WHERE shipment_id = $1) AS total_declared_value`,
    [shipmentId],
  );
  const row = result.rows[0];
  return {
    productCount: Number(row?.product_count) || 0,
    documentCount: Number(row?.document_count) || 0,
    totalQuantity: Number(row?.total_quantity) || 0,
    totalDeclaredValue: Number(row?.total_declared_value) || 0,
  };
}

export async function listShipmentsPostgres(
  query: ListShipmentsQuery,
): Promise<Shipment[]> {
  const pool = getAppPostgresPool();
  const filters: string[] = [];
  const params: unknown[] = [];

  if (query.status && query.status !== "all") {
    params.push(query.status);
    filters.push(`s.status = $${params.length}`);
  }
  if (query.companyId) {
    params.push(query.companyId);
    filters.push(`s.company_id = $${params.length}`);
  }
  if (query.originCountry) {
    params.push(query.originCountry);
    filters.push(`s.origin_country = $${params.length}`);
  }
  if (query.search) {
    params.push(`%${query.search}%`);
    const idx = params.length;
    filters.push(
      `(s.reference ILIKE $${idx} OR s.description ILIKE $${idx} OR s.supplier ILIKE $${idx} OR s.consignee ILIKE $${idx} OR s.origin_country ILIKE $${idx} OR s.destination_country ILIKE $${idx} OR c.name ILIKE $${idx} OR c.code ILIKE $${idx})`,
    );
  }

  const where = filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : "";
  const result = await pool.query<ShipmentRow>(
    `SELECT s.*,
            c.name AS company_name,
            c.code AS company_code,
            (SELECT count(*)::int FROM products p WHERE p.shipment_id = s.id) AS product_count,
            (SELECT count(*)::int FROM documents d WHERE d.shipment_id = s.id) AS document_count,
            (SELECT coalesce(sum(p.quantity), 0)::float FROM products p WHERE p.shipment_id = s.id) AS total_quantity,
            (SELECT coalesce(sum((round(p.quantity * p.unit_price))::bigint), 0)::bigint
               FROM products p WHERE p.shipment_id = s.id) AS total_declared_value
     FROM shipments s
     INNER JOIN companies c ON c.id = s.company_id
     ${where}
     ORDER BY s.updated_at DESC, s.reference ASC`,
    params,
  );

  return result.rows.map((row) =>
    mapShipment(
      toShipmentShape(row),
      {
        id: row.company_id,
        name: String(row.company_name ?? ""),
        code: String(row.company_code ?? ""),
      },
      {
        productCount: Number(row.product_count) || 0,
        documentCount: Number(row.document_count) || 0,
        totalQuantity: Number(row.total_quantity) || 0,
        totalDeclaredValue: Number(row.total_declared_value) || 0,
      },
    ),
  );
}

export async function getShipmentByIdPostgres(id: string): Promise<Shipment> {
  const pool = getAppPostgresPool();
  const result = await pool.query<ShipmentRow>(
    `SELECT s.*, c.name AS company_name, c.code AS company_code
     FROM shipments s
     INNER JOIN companies c ON c.id = s.company_id
     WHERE s.id = $1
     LIMIT 1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) {
    throw new HttpError(404, "Shipment not found");
  }

  return mapShipment(
    toShipmentShape(row),
    {
      id: row.company_id,
      name: String(row.company_name ?? ""),
      code: String(row.company_code ?? ""),
    },
    await getMetrics(id),
  );
}

export async function createShipmentPostgres(
  input: CreateShipmentInput,
): Promise<Shipment> {
  await ensureCompanyExists(input.companyId);
  await ensureReferenceAvailable(input.reference);

  const id = createId();
  const now = Date.now();
  const pool = getAppPostgresPool();

  try {
    await pool.query(
      `INSERT INTO shipments (
         id, company_id, reference, description, docket_number, origin_country, destination_country,
         supplier, consignee, transportation_mode, bill_of_lading_number, container_number,
         estimated_departure, estimated_arrival, currency, status, created_at, updated_at
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$17
       )`,
      [
        id,
        input.companyId,
        input.reference,
        normalizeOptional(input.description),
        normalizeOptional(input.docketNumber),
        input.originCountry,
        input.destinationCountry,
        normalizeOptional(input.supplier),
        normalizeOptional(input.consignee),
        input.transportationMode,
        normalizeOptional(input.billOfLadingNumber),
        normalizeOptional(input.containerNumber),
        toEpochMs(input.estimatedDeparture),
        toEpochMs(input.estimatedArrival),
        input.currency,
        input.status,
        now,
      ],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, "Shipment reference already exists", {
        field: "reference",
      });
    }
    if (isForeignKeyViolation(error)) {
      throw new HttpError(400, "Company does not exist", {
        field: "companyId",
      });
    }
    throw error;
  }

  await recordAuditEvent({
    entityType: "shipment",
    entityId: id,
    shipmentId: id,
    action: "created",
    summary: `Shipment ${input.reference} created`,
    newValues: {
      reference: input.reference,
      status: input.status,
      companyId: input.companyId,
    },
  });

  return getShipmentByIdPostgres(id);
}

export async function updateShipmentPostgres(
  id: string,
  input: UpdateShipmentInput,
): Promise<Shipment> {
  const pool = getAppPostgresPool();
  const existingResult = await pool.query<ShipmentRow>(
    `SELECT * FROM shipments WHERE id = $1 LIMIT 1`,
    [id],
  );
  const existing = existingResult.rows[0];
  if (!existing) {
    throw new HttpError(404, "Shipment not found");
  }

  if (input.companyId && input.companyId !== existing.company_id) {
    await ensureCompanyExists(input.companyId);
  }
  if (input.reference && input.reference !== existing.reference) {
    await ensureReferenceAvailable(input.reference, id);
  }

  const now = Date.now();

  try {
    await pool.query(
      `UPDATE shipments SET
         company_id = COALESCE($2, company_id),
         reference = COALESCE($3, reference),
         description = CASE WHEN $4::boolean THEN $5 ELSE description END,
         docket_number = CASE WHEN $6::boolean THEN $7 ELSE docket_number END,
         origin_country = COALESCE($8, origin_country),
         destination_country = COALESCE($9, destination_country),
         supplier = CASE WHEN $10::boolean THEN $11 ELSE supplier END,
         consignee = CASE WHEN $12::boolean THEN $13 ELSE consignee END,
         transportation_mode = COALESCE($14, transportation_mode),
         bill_of_lading_number = CASE WHEN $15::boolean THEN $16 ELSE bill_of_lading_number END,
         container_number = CASE WHEN $17::boolean THEN $18 ELSE container_number END,
         estimated_departure = CASE WHEN $19::boolean THEN $20 ELSE estimated_departure END,
         estimated_arrival = CASE WHEN $21::boolean THEN $22 ELSE estimated_arrival END,
         currency = COALESCE($23, currency),
         status = COALESCE($24, status),
         updated_at = $25
       WHERE id = $1`,
      [
        id,
        input.companyId ?? null,
        input.reference ?? null,
        input.description !== undefined,
        input.description !== undefined
          ? normalizeOptional(input.description)
          : null,
        input.docketNumber !== undefined,
        input.docketNumber !== undefined
          ? normalizeOptional(input.docketNumber)
          : null,
        input.originCountry ?? null,
        input.destinationCountry ?? null,
        input.supplier !== undefined,
        input.supplier !== undefined ? normalizeOptional(input.supplier) : null,
        input.consignee !== undefined,
        input.consignee !== undefined
          ? normalizeOptional(input.consignee)
          : null,
        input.transportationMode ?? null,
        input.billOfLadingNumber !== undefined,
        input.billOfLadingNumber !== undefined
          ? normalizeOptional(input.billOfLadingNumber)
          : null,
        input.containerNumber !== undefined,
        input.containerNumber !== undefined
          ? normalizeOptional(input.containerNumber)
          : null,
        input.estimatedDeparture !== undefined,
        input.estimatedDeparture !== undefined
          ? toEpochMs(input.estimatedDeparture)
          : null,
        input.estimatedArrival !== undefined,
        input.estimatedArrival !== undefined
          ? toEpochMs(input.estimatedArrival)
          : null,
        input.currency ?? null,
        input.status ?? null,
        now,
      ],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, "Shipment reference already exists", {
        field: "reference",
      });
    }
    if (isForeignKeyViolation(error)) {
      throw new HttpError(400, "Company does not exist", {
        field: "companyId",
      });
    }
    throw error;
  }

  const statusChanged =
    input.status !== undefined && input.status !== existing.status;
  await recordAuditEvent({
    entityType: "shipment",
    entityId: id,
    shipmentId: id,
    action: statusChanged ? "status_changed" : "updated",
    summary: statusChanged
      ? `Shipment status changed to ${input.status}`
      : `Shipment ${existing.reference} updated`,
    previousValues: {
      status: existing.status,
      reference: existing.reference,
    },
    newValues: {
      status: input.status ?? existing.status,
      reference: input.reference ?? existing.reference,
    },
  });

  return getShipmentByIdPostgres(id);
}

export async function removeShipmentPostgres(
  id: string,
  storage: ObjectStorage = getDocumentStorage(),
) {
  const pool = getAppPostgresPool();
  const existingResult = await pool.query<ShipmentRow>(
    `SELECT * FROM shipments WHERE id = $1 LIMIT 1`,
    [id],
  );
  const existing = existingResult.rows[0];
  if (!existing) {
    throw new HttpError(404, "Shipment not found");
  }

  const documentRows = await pool.query<{ id: string; storage_key: string }>(
    `SELECT id, storage_key FROM documents WHERE shipment_id = $1`,
    [id],
  );

  for (const document of documentRows.rows) {
    try {
      await storage.deleteObject(document.storage_key);
    } catch {
      // Best-effort file cleanup; DB cascade still removes the document row.
    }
  }

  await pool.query(`DELETE FROM shipments WHERE id = $1`, [id]);

  await recordAuditEvent({
    entityType: "shipment",
    entityId: id,
    shipmentId: null,
    action: "deleted",
    summary: `Shipment ${existing.reference} deleted`,
    previousValues: {
      reference: existing.reference,
      status: existing.status,
      companyId: existing.company_id,
      documentCount: documentRows.rows.length,
    },
  });

  return { data: { id, reference: existing.reference } };
}
