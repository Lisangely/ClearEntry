import {
  SHIPMENT_STATUSES,
  type DashboardActivityItem,
  type DashboardSummary,
  type DocumentType,
  type ShipmentStatus,
} from "@clearentry/shared";
import {
  getAppPostgresPool,
  requireEpochMs,
} from "../../database/postgres/pool";

const RECENT_SHIPMENTS_LIMIT = 8;
const RECENT_ACTIVITY_LIMIT = 10;

function toIso(value: Date | number | string | null | undefined) {
  if (value == null) {
    return new Date(0).toISOString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "number") {
    return new Date(value).toISOString();
  }
  return new Date(value).toISOString();
}

export async function getDashboardSummaryPostgres(): Promise<DashboardSummary> {
  const pool = getAppPostgresPool();

  const totals = await pool.query<{
    companies: number;
    shipments: number;
    active_shipments: number;
    under_review_shipments: number;
    documents: number;
  }>(
    `SELECT
       (SELECT count(*)::int FROM companies) AS companies,
       (SELECT count(*)::int FROM shipments) AS shipments,
       (SELECT count(*)::int FROM shipments WHERE status = 'in_progress') AS active_shipments,
       (SELECT count(*)::int FROM shipments WHERE status = 'under_review') AS under_review_shipments,
       (SELECT count(*)::int FROM documents) AS documents`,
  );

  const statusRows = await pool.query<{ status: string; value: number }>(
    `SELECT status, count(*)::int AS value FROM shipments GROUP BY status`,
  );
  const statusMap = new Map(
    statusRows.rows.map((row) => [row.status, Number(row.value) || 0]),
  );
  const statusDistribution = SHIPMENT_STATUSES.map((status) => ({
    status,
    count: statusMap.get(status) ?? 0,
  }));

  const recentShipmentRows = await pool.query<{
    id: string;
    reference: string;
    origin_country: string;
    destination_country: string;
    status: string;
    created_at: number | string;
    company_id: string;
    company_name: string;
    company_code: string;
  }>(
    `SELECT s.id, s.reference, s.origin_country, s.destination_country, s.status, s.created_at,
            c.id AS company_id, c.name AS company_name, c.code AS company_code
     FROM shipments s
     INNER JOIN companies c ON c.id = s.company_id
     ORDER BY s.created_at DESC
     LIMIT $1`,
    [RECENT_SHIPMENTS_LIMIT],
  );

  const recentShipments = recentShipmentRows.rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    company: {
      id: row.company_id,
      name: row.company_name,
      code: row.company_code,
    },
    originCountry: row.origin_country,
    destinationCountry: row.destination_country,
    status: row.status as ShipmentStatus,
    createdAt: toIso(requireEpochMs(row.created_at)),
  }));

  const recentCreatedShipments = await pool.query<{
    id: string;
    reference: string;
    status: string;
    created_at: number | string;
    company_name: string;
  }>(
    `SELECT s.id, s.reference, s.status, s.created_at, c.name AS company_name
     FROM shipments s
     INNER JOIN companies c ON c.id = s.company_id
     ORDER BY s.created_at DESC
     LIMIT $1`,
    [RECENT_ACTIVITY_LIMIT],
  );

  const recentUploadedDocuments = await pool.query<{
    id: string;
    original_filename: string;
    document_type: string;
    uploaded_at: number | string;
    shipment_id: string;
    shipment_reference: string;
    company_name: string;
  }>(
    `SELECT d.id, d.original_filename, d.document_type, d.uploaded_at,
            s.id AS shipment_id, s.reference AS shipment_reference, c.name AS company_name
     FROM documents d
     INNER JOIN shipments s ON s.id = d.shipment_id
     INNER JOIN companies c ON c.id = s.company_id
     ORDER BY d.uploaded_at DESC
     LIMIT $1`,
    [RECENT_ACTIVITY_LIMIT],
  );

  const activity: DashboardActivityItem[] = [
    ...recentCreatedShipments.rows.map((row) => ({
      id: `shipment:${row.id}`,
      kind: "shipment_created" as const,
      shipmentId: row.id,
      reference: row.reference,
      companyName: row.company_name,
      status: row.status as ShipmentStatus,
      occurredAt: toIso(requireEpochMs(row.created_at)),
    })),
    ...recentUploadedDocuments.rows.map((row) => ({
      id: `document:${row.id}`,
      kind: "document_uploaded" as const,
      documentId: row.id,
      shipmentId: row.shipment_id,
      filename: row.original_filename,
      documentType: row.document_type as DocumentType,
      shipmentReference: row.shipment_reference,
      companyName: row.company_name,
      occurredAt: toIso(requireEpochMs(row.uploaded_at)),
    })),
  ]
    .sort(
      (left, right) =>
        new Date(right.occurredAt).getTime() -
        new Date(left.occurredAt).getTime(),
    )
    .slice(0, RECENT_ACTIVITY_LIMIT);

  const row = totals.rows[0];
  return {
    totals: {
      companies: Number(row?.companies) || 0,
      shipments: Number(row?.shipments) || 0,
      activeShipments: Number(row?.active_shipments) || 0,
      underReviewShipments: Number(row?.under_review_shipments) || 0,
      documents: Number(row?.documents) || 0,
    },
    statusDistribution,
    recentShipments,
    recentActivity: activity,
  };
}
