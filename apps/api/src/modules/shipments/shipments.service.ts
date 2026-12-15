import { and, count, desc, eq, like, ne, or, sql } from "drizzle-orm";
import type {
  CreateShipmentInput,
  ListShipmentsQuery,
  UpdateShipmentInput,
} from "@clearentry/shared";
import { type Database, db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import { companies, documents, shipments } from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import { getDocumentStorage } from "../../storage";
import type { ObjectStorage } from "../../storage/object-storage";
import { recordAuditEvent } from "../audit/audit.service";
import { getShipmentProductTotals } from "../products/products.totals";
import { mapShipment } from "./shipments.mapper";
import {
  createShipmentPostgres,
  getShipmentByIdPostgres,
  listShipmentsPostgres,
  removeShipmentPostgres,
  updateShipmentPostgres,
} from "./shipments.postgres";

function normalizeOptional(value: string | null | undefined) {
  if (value == null) {
    return null;
  }

  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function isUniqueConstraintError(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }

  const message = error.message.toLowerCase();
  return (
    message.includes("unique constraint failed") ||
    message.includes("shipments_reference_uidx")
  );
}

function isForeignKeyError(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }

  return error.message.toLowerCase().includes("foreign key");
}

export function createShipmentsService(
  database: Database = defaultDb,
  storage: ObjectStorage = getDocumentStorage(),
) {
  async function findCompany(companyId: string) {
    const rows = await database
      .select({
        id: companies.id,
        name: companies.name,
        code: companies.code,
      })
      .from(companies)
      .where(eq(companies.id, companyId))
      .limit(1);

    return rows[0] ?? null;
  }

  async function ensureCompanyExists(companyId: string) {
    const company = await findCompany(companyId);
    if (!company) {
      throw new HttpError(400, "Company does not exist", {
        field: "companyId",
      });
    }
    return company;
  }

  async function ensureReferenceAvailable(
    reference: string,
    excludeId?: string,
  ) {
    const rows = await database
      .select({ id: shipments.id })
      .from(shipments)
      .where(
        excludeId
          ? and(eq(shipments.reference, reference), ne(shipments.id, excludeId))
          : eq(shipments.reference, reference),
      )
      .limit(1);

    if (rows[0]) {
      throw new HttpError(409, "Shipment reference already exists", {
        field: "reference",
      });
    }
  }

  async function getDocumentCount(shipmentId: string) {
    const [documentCountRow] = await database
      .select({ value: count(documents.id) })
      .from(documents)
      .where(eq(documents.shipmentId, shipmentId));

    return Number(documentCountRow?.value) || 0;
  }

  async function getMetrics(shipmentId: string, currency?: string) {
    const productTotals = await getShipmentProductTotals(
      database,
      shipmentId,
      currency,
    );
    const documentCount = await getDocumentCount(shipmentId);

    return {
      productCount: productTotals.productCount,
      documentCount,
      totalQuantity: productTotals.totalQuantity,
      totalDeclaredValue: productTotals.totalDeclaredValue,
    };
  }

  return {
    async list(query: ListShipmentsQuery) {
      if (isPostgresProvider()) {
        return listShipmentsPostgres(query);
      }

      const filters = [];

      if (query.status && query.status !== "all") {
        filters.push(eq(shipments.status, query.status));
      }

      if (query.companyId) {
        filters.push(eq(shipments.companyId, query.companyId));
      }

      if (query.originCountry) {
        filters.push(eq(shipments.originCountry, query.originCountry));
      }

      if (query.search) {
        const term = `%${query.search}%`;
        filters.push(
          or(
            like(shipments.reference, term),
            like(shipments.description, term),
            like(shipments.supplier, term),
            like(shipments.consignee, term),
            like(shipments.originCountry, term),
            like(shipments.destinationCountry, term),
            like(companies.name, term),
            like(companies.code, term),
          ),
        );
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;

      const rows = await database
        .select({
          shipment: shipments,
          companyId: companies.id,
          companyName: companies.name,
          companyCode: companies.code,
          productCount: sql<number>`(
            select count(*) from products
            where products.shipment_id = ${shipments.id}
          )`,
          documentCount: sql<number>`(
            select count(*) from documents
            where documents.shipment_id = ${shipments.id}
          )`,
          totalQuantity: sql<number>`(
            select coalesce(sum(products.quantity), 0) from products
            where products.shipment_id = ${shipments.id}
          )`,
          totalDeclaredValue: sql<number>`(
            select coalesce(sum(cast(round(products.quantity * products.unit_price) as integer)), 0)
            from products
            where products.shipment_id = ${shipments.id}
          )`,
        })
        .from(shipments)
        .innerJoin(companies, eq(companies.id, shipments.companyId))
        .where(whereClause)
        .orderBy(desc(shipments.updatedAt), shipments.reference);

      return rows.map((row) =>
        mapShipment(
          row.shipment,
          {
            id: row.companyId,
            name: row.companyName,
            code: row.companyCode,
          },
          {
            productCount: Number(row.productCount) || 0,
            documentCount: Number(row.documentCount) || 0,
            totalQuantity: Number(row.totalQuantity) || 0,
            totalDeclaredValue: Number(row.totalDeclaredValue) || 0,
          },
        ),
      );
    },

    async getById(id: string) {
      if (isPostgresProvider()) {
        return getShipmentByIdPostgres(id);
      }

      const rows = await database
        .select({
          shipment: shipments,
          companyId: companies.id,
          companyName: companies.name,
          companyCode: companies.code,
        })
        .from(shipments)
        .innerJoin(companies, eq(companies.id, shipments.companyId))
        .where(eq(shipments.id, id))
        .limit(1);

      const row = rows[0];
      if (!row) {
        throw new HttpError(404, "Shipment not found");
      }

      return mapShipment(
        row.shipment,
        {
          id: row.companyId,
          name: row.companyName,
          code: row.companyCode,
        },
        await getMetrics(id, row.shipment.currency),
      );
    },

    async create(input: CreateShipmentInput) {
      if (isPostgresProvider()) {
        return createShipmentPostgres(input);
      }

      await ensureCompanyExists(input.companyId);
      await ensureReferenceAvailable(input.reference);

      const id = createId();

      try {
        await database.insert(shipments).values({
          id,
          companyId: input.companyId,
          reference: input.reference,
          description: normalizeOptional(input.description),
          docketNumber: normalizeOptional(input.docketNumber),
          originCountry: input.originCountry,
          destinationCountry: input.destinationCountry,
          supplier: normalizeOptional(input.supplier),
          consignee: normalizeOptional(input.consignee),
          transportationMode: input.transportationMode,
          billOfLadingNumber: normalizeOptional(input.billOfLadingNumber),
          containerNumber: normalizeOptional(input.containerNumber),
          estimatedDeparture: input.estimatedDeparture,
          estimatedArrival: input.estimatedArrival,
          currency: input.currency,
          status: input.status,
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new HttpError(409, "Shipment reference already exists", {
            field: "reference",
          });
        }

        if (isForeignKeyError(error)) {
          throw new HttpError(400, "Company does not exist", {
            field: "companyId",
          });
        }

        throw error;
      }

      await recordAuditEvent(
        {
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
        },
        database,
      );

      return this.getById(id);
    },

    async update(id: string, input: UpdateShipmentInput) {
      if (isPostgresProvider()) {
        return updateShipmentPostgres(id, input);
      }

      const existingRows = await database
        .select()
        .from(shipments)
        .where(eq(shipments.id, id))
        .limit(1);
      const existing = existingRows[0];

      if (!existing) {
        throw new HttpError(404, "Shipment not found");
      }

      if (input.companyId && input.companyId !== existing.companyId) {
        await ensureCompanyExists(input.companyId);
      }

      if (input.reference && input.reference !== existing.reference) {
        await ensureReferenceAvailable(input.reference, id);
      }

      const patch = {
        ...(input.companyId !== undefined ? { companyId: input.companyId } : {}),
        ...(input.reference !== undefined ? { reference: input.reference } : {}),
        ...(input.description !== undefined
          ? { description: normalizeOptional(input.description) }
          : {}),
        ...(input.docketNumber !== undefined
          ? { docketNumber: normalizeOptional(input.docketNumber) }
          : {}),
        ...(input.originCountry !== undefined
          ? { originCountry: input.originCountry }
          : {}),
        ...(input.destinationCountry !== undefined
          ? { destinationCountry: input.destinationCountry }
          : {}),
        ...(input.supplier !== undefined
          ? { supplier: normalizeOptional(input.supplier) }
          : {}),
        ...(input.consignee !== undefined
          ? { consignee: normalizeOptional(input.consignee) }
          : {}),
        ...(input.transportationMode !== undefined
          ? { transportationMode: input.transportationMode }
          : {}),
        ...(input.billOfLadingNumber !== undefined
          ? {
              billOfLadingNumber: normalizeOptional(input.billOfLadingNumber),
            }
          : {}),
        ...(input.containerNumber !== undefined
          ? { containerNumber: normalizeOptional(input.containerNumber) }
          : {}),
        ...(input.estimatedDeparture !== undefined
          ? { estimatedDeparture: input.estimatedDeparture }
          : {}),
        ...(input.estimatedArrival !== undefined
          ? { estimatedArrival: input.estimatedArrival }
          : {}),
        ...(input.currency !== undefined ? { currency: input.currency } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        updatedAt: new Date(Date.now()),
      };

      try {
        await database.update(shipments).set(patch).where(eq(shipments.id, id));
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new HttpError(409, "Shipment reference already exists", {
            field: "reference",
          });
        }

        if (isForeignKeyError(error)) {
          throw new HttpError(400, "Company does not exist", {
            field: "companyId",
          });
        }

        throw error;
      }

      const statusChanged =
        input.status !== undefined && input.status !== existing.status;
      await recordAuditEvent(
        {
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
        },
        database,
      );

      return this.getById(id);
    },

    async remove(id: string) {
      if (isPostgresProvider()) {
        return removeShipmentPostgres(id, storage);
      }

      const existingRows = await database
        .select()
        .from(shipments)
        .where(eq(shipments.id, id))
        .limit(1);
      const existing = existingRows[0];
      if (!existing) {
        throw new HttpError(404, "Shipment not found");
      }

      const documentRows = await database
        .select({
          id: documents.id,
          storageKey: documents.storageKey,
        })
        .from(documents)
        .where(eq(documents.shipmentId, id));

      for (const document of documentRows) {
        try {
          await storage.deleteObject(document.storageKey);
        } catch {
          // Best-effort file cleanup; DB cascade still removes the document row.
        }
      }

      await database.delete(shipments).where(eq(shipments.id, id));

      await recordAuditEvent(
        {
          entityType: "shipment",
          entityId: id,
          shipmentId: null,
          action: "deleted",
          summary: `Shipment ${existing.reference} deleted`,
          previousValues: {
            reference: existing.reference,
            status: existing.status,
            companyId: existing.companyId,
            documentCount: documentRows.length,
          },
        },
        database,
      );

      return { data: { id, reference: existing.reference } };
    },
  };
}

export const shipmentsService = createShipmentsService();
