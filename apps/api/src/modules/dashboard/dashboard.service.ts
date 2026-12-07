import { count, desc, eq } from "drizzle-orm";
import {
  SHIPMENT_STATUSES,
  type DashboardActivityItem,
  type DashboardSummary,
  type DocumentType,
  type ShipmentStatus,
} from "@clearentry/shared";
import { type Database, db as defaultDb } from "../../database/client";
import { isPostgresProvider } from "../../database/postgres/pool";
import { companies, documents, shipments } from "../../database/schema";
import { getDashboardSummaryPostgres } from "./dashboard.postgres";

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

export function createDashboardService(database: Database = defaultDb) {
  return {
    async getSummary(): Promise<DashboardSummary> {
      if (isPostgresProvider()) {
        return getDashboardSummaryPostgres();
      }

      const [companyCountRow] = await database
        .select({ value: count(companies.id) })
        .from(companies);

      const [shipmentCountRow] = await database
        .select({ value: count(shipments.id) })
        .from(shipments);

      const [activeCountRow] = await database
        .select({ value: count(shipments.id) })
        .from(shipments)
        .where(eq(shipments.status, "in_progress"));

      const [underReviewCountRow] = await database
        .select({ value: count(shipments.id) })
        .from(shipments)
        .where(eq(shipments.status, "under_review"));

      const [documentCountRow] = await database
        .select({ value: count(documents.id) })
        .from(documents);

      const statusRows = await database
        .select({
          status: shipments.status,
          value: count(shipments.id),
        })
        .from(shipments)
        .groupBy(shipments.status);

      const statusMap = new Map(
        statusRows.map((row) => [row.status, Number(row.value) || 0]),
      );

      const statusDistribution = SHIPMENT_STATUSES.map((status) => ({
        status,
        count: statusMap.get(status) ?? 0,
      }));

      const recentShipmentRows = await database
        .select({
          shipment: {
            id: shipments.id,
            reference: shipments.reference,
            originCountry: shipments.originCountry,
            destinationCountry: shipments.destinationCountry,
            status: shipments.status,
            createdAt: shipments.createdAt,
          },
          company: {
            id: companies.id,
            name: companies.name,
            code: companies.code,
          },
        })
        .from(shipments)
        .innerJoin(companies, eq(companies.id, shipments.companyId))
        .orderBy(desc(shipments.createdAt))
        .limit(RECENT_SHIPMENTS_LIMIT);

      const recentShipments = recentShipmentRows.map((row) => ({
        id: row.shipment.id,
        reference: row.shipment.reference,
        company: {
          id: row.company.id,
          name: row.company.name,
          code: row.company.code,
        },
        originCountry: row.shipment.originCountry,
        destinationCountry: row.shipment.destinationCountry,
        status: row.shipment.status as ShipmentStatus,
        createdAt: toIso(row.shipment.createdAt),
      }));

      const recentCreatedShipments = await database
        .select({
          id: shipments.id,
          reference: shipments.reference,
          status: shipments.status,
          createdAt: shipments.createdAt,
          companyName: companies.name,
        })
        .from(shipments)
        .innerJoin(companies, eq(companies.id, shipments.companyId))
        .orderBy(desc(shipments.createdAt))
        .limit(RECENT_ACTIVITY_LIMIT);

      const recentUploadedDocuments = await database
        .select({
          id: documents.id,
          originalFilename: documents.originalFilename,
          documentType: documents.documentType,
          uploadedAt: documents.uploadedAt,
          shipmentId: shipments.id,
          shipmentReference: shipments.reference,
          companyName: companies.name,
        })
        .from(documents)
        .innerJoin(shipments, eq(shipments.id, documents.shipmentId))
        .innerJoin(companies, eq(companies.id, shipments.companyId))
        .orderBy(desc(documents.uploadedAt))
        .limit(RECENT_ACTIVITY_LIMIT);

      const activity: DashboardActivityItem[] = [
        ...recentCreatedShipments.map((row) => ({
          id: `shipment:${row.id}`,
          kind: "shipment_created" as const,
          shipmentId: row.id,
          reference: row.reference,
          companyName: row.companyName,
          status: row.status as ShipmentStatus,
          occurredAt: toIso(row.createdAt),
        })),
        ...recentUploadedDocuments.map((row) => ({
          id: `document:${row.id}`,
          kind: "document_uploaded" as const,
          documentId: row.id,
          shipmentId: row.shipmentId,
          filename: row.originalFilename,
          documentType: row.documentType as DocumentType,
          shipmentReference: row.shipmentReference,
          companyName: row.companyName,
          occurredAt: toIso(row.uploadedAt),
        })),
      ]
        .sort(
          (left, right) =>
            new Date(right.occurredAt).getTime() -
            new Date(left.occurredAt).getTime(),
        )
        .slice(0, RECENT_ACTIVITY_LIMIT);

      return {
        totals: {
          companies: Number(companyCountRow?.value) || 0,
          shipments: Number(shipmentCountRow?.value) || 0,
          activeShipments: Number(activeCountRow?.value) || 0,
          underReviewShipments: Number(underReviewCountRow?.value) || 0,
          documents: Number(documentCountRow?.value) || 0,
        },
        statusDistribution,
        recentShipments,
        recentActivity: activity,
      };
    },
  };
}

export const dashboardService = createDashboardService();
