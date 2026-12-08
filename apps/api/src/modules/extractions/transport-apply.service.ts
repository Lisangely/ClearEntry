import type { DatabaseSync } from "node:sqlite";
import { and, desc, eq } from "drizzle-orm";
import type {
  ApplyTransportFieldsInput,
  ExtractedTransportDocument,
  ShipmentTransportApplyField,
  TransportFieldComparison,
} from "@clearentry/shared";
import {
  type Database,
  db as defaultDb,
  sqlite as defaultSqlite,
} from "../../database/client";
import { isPostgresProvider } from "../../database/postgres/pool";
import {
  documentExtractions,
  documents,
  shipments,
} from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import { runSqliteTransactionAsync } from "../../lib/sqlite-transaction";
import { recordAuditEvent } from "../audit/audit.service";
import {
  getShipmentByIdPostgres,
  updateShipmentPostgres,
} from "../shipments/shipments.postgres";
import {
  findDocumentByIdPostgres,
  findDocumentWithShipmentPostgres,
} from "./extraction-jobs.postgres";
import {
  findExtractionRowPostgres,
  findLatestExtractionForDocumentPostgres,
} from "./extractions.postgres";

const FIELD_LABELS: Record<ShipmentTransportApplyField, string> = {
  billOfLadingNumber: "Bill of Lading / AWB Number",
  supplier: "Shipper / Supplier",
  consignee: "Consignee",
  containerNumber: "Container Number(s)",
  transportationMode: "Transportation Mode",
};

function normalize(value: string | null | undefined) {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function valuesEqual(a: string | null, b: string | null) {
  return (a ?? null) === (b ?? null);
}

function mapExtractedToShipment(
  transport: ExtractedTransportDocument,
  documentType: string,
): Record<ShipmentTransportApplyField, string | null> {
  return {
    billOfLadingNumber: normalize(transport.documentNumber),
    supplier: normalize(transport.shipper),
    consignee: normalize(transport.consignee),
    containerNumber:
      transport.containerNumbers.length > 0
        ? transport.containerNumbers.join(", ")
        : null,
    transportationMode:
      transport.mode === "air" || documentType === "air_waybill"
        ? "air"
        : transport.mode === "ocean" || documentType === "bill_of_lading"
          ? "ocean"
          : null,
  };
}

function diffStatus(
  currentValue: string | null,
  extractedValue: string | null,
): TransportFieldComparison["status"] {
  if (!currentValue && !extractedValue) return "both_empty";
  if (!extractedValue) return "missing_extracted";
  if (!currentValue) return "missing_current";
  if (valuesEqual(currentValue, extractedValue)) return "same";
  return "different";
}

export function buildTransportFieldComparisons(input: {
  shipment: {
    billOfLadingNumber: string | null;
    supplier: string | null;
    consignee: string | null;
    containerNumber: string | null;
    transportationMode: string;
  };
  transport: ExtractedTransportDocument;
  documentType: string;
}): TransportFieldComparison[] {
  const extracted = mapExtractedToShipment(input.transport, input.documentType);
  const current: Record<ShipmentTransportApplyField, string | null> = {
    billOfLadingNumber: normalize(input.shipment.billOfLadingNumber),
    supplier: normalize(input.shipment.supplier),
    consignee: normalize(input.shipment.consignee),
    containerNumber: normalize(input.shipment.containerNumber),
    transportationMode: normalize(input.shipment.transportationMode),
  };

  return (Object.keys(FIELD_LABELS) as ShipmentTransportApplyField[]).map(
    (field) => {
      const currentValue = current[field];
      const extractedValue = extracted[field];
      const status = diffStatus(currentValue, extractedValue);
      return {
        field,
        label: FIELD_LABELS[field],
        currentValue,
        extractedValue,
        proposedValue: extractedValue,
        status,
        selectedByDefault:
          status === "missing_current" && extractedValue != null,
      };
    },
  );
}

export function createTransportApplyService(options?: {
  database?: Database;
  sqlite?: DatabaseSync;
}) {
  const database = options?.database ?? defaultDb;
  const sqliteHandle = options?.sqlite ?? defaultSqlite;

  return {
    async getComparison(documentId: string) {
      if (isPostgresProvider()) {
        const existing = await findDocumentWithShipmentPostgres(documentId);
        if (!existing) {
          throw new HttpError(404, "Document not found");
        }
        const latest = await findLatestExtractionForDocumentPostgres(documentId);
        if (!latest) {
          throw new HttpError(404, "Extraction not found");
        }
        const latestExtraction = latest.extraction;
        if (
          latestExtraction.extractionKind !== "bill_of_lading" &&
          latestExtraction.extractionKind !== "air_waybill" &&
          latestExtraction.extractionKind !== "transport_document"
        ) {
          throw new HttpError(
            409,
            "Shipment field comparison is only available for transport documents",
          );
        }
        const transport = latestExtraction.transportJson
          ? (JSON.parse(
              latestExtraction.transportJson,
            ) as ExtractedTransportDocument)
          : null;
        if (!transport) {
          throw new HttpError(
            409,
            "No transportation data is available to compare",
          );
        }
        const shipment = await getShipmentByIdPostgres(
          existing.document.shipmentId,
        );
        return {
          data: {
            documentId: existing.document.id,
            shipmentId: shipment.id,
            extractionId: latestExtraction.id,
            documentType: existing.document.documentType,
            shipmentUpdatedAt: shipment.updatedAt,
            transport,
            comparisons: buildTransportFieldComparisons({
              shipment: {
                billOfLadingNumber: shipment.billOfLadingNumber,
                supplier: shipment.supplier,
                consignee: shipment.consignee,
                containerNumber: shipment.containerNumber,
                transportationMode: shipment.transportationMode,
              },
              transport,
              documentType: existing.document.documentType,
            }),
          },
        };
      }

      const documentRows = await database
        .select({
          document: documents,
          shipment: shipments,
        })
        .from(documents)
        .innerJoin(shipments, eq(shipments.id, documents.shipmentId))
        .where(eq(documents.id, documentId))
        .limit(1);
      const existing = documentRows[0];
      if (!existing) {
        throw new HttpError(404, "Document not found");
      }

      const extractionRows = await database
        .select()
        .from(documentExtractions)
        .where(eq(documentExtractions.documentId, documentId))
        .orderBy(desc(documentExtractions.createdAt))
        .limit(1);
      const latestExtraction = extractionRows[0];
      if (!latestExtraction) {
        throw new HttpError(404, "Extraction not found");
      }

      if (
        latestExtraction.extractionKind !== "bill_of_lading" &&
        latestExtraction.extractionKind !== "air_waybill" &&
        latestExtraction.extractionKind !== "transport_document"
      ) {
        throw new HttpError(
          409,
          "Shipment field comparison is only available for transport documents",
        );
      }

      const transport = latestExtraction.transportJson
        ? (JSON.parse(
            latestExtraction.transportJson,
          ) as ExtractedTransportDocument)
        : null;
      if (!transport) {
        throw new HttpError(
          409,
          "No transportation data is available to compare",
        );
      }

      return {
        data: {
          documentId: existing.document.id,
          shipmentId: existing.shipment.id,
          extractionId: latestExtraction.id,
          documentType: existing.document.documentType,
          shipmentUpdatedAt: existing.shipment.updatedAt.toISOString(),
          transport,
          comparisons: buildTransportFieldComparisons({
            shipment: existing.shipment,
            transport,
            documentType: existing.document.documentType,
          }),
        },
      };
    },

    async applyFields(documentId: string, input: ApplyTransportFieldsInput) {
      if (isPostgresProvider()) {
        const document = await findDocumentByIdPostgres(documentId);
        if (!document) {
          throw new HttpError(404, "Document not found");
        }
        const extractionRow = await findExtractionRowPostgres(
          input.extractionId,
        );
        if (
          !extractionRow ||
          extractionRow.extraction.documentId !== documentId
        ) {
          throw new HttpError(404, "Extraction not found for this document");
        }
        const extraction = extractionRow.extraction;
        if (extraction.shipmentId !== document.shipmentId) {
          throw new HttpError(
            409,
            "Document and extraction do not belong to the same shipment",
          );
        }
        const shipment = await getShipmentByIdPostgres(document.shipmentId);
        if (shipment.updatedAt !== input.expectedShipmentUpdatedAt) {
          throw new HttpError(
            409,
            "Shipment was modified since this review was opened. Reload the comparison and try again.",
          );
        }
        if (!extraction.transportJson) {
          throw new HttpError(
            409,
            "No transportation extraction data to apply",
          );
        }

        const previousValues: Record<string, string | null> = {};
        const newValues: Record<string, string | null> = {};
        const patch: Record<string, string | null> = {};

        for (const item of input.fields) {
          const proposed = normalize(item.value);
          previousValues[item.field] = (() => {
            switch (item.field) {
              case "billOfLadingNumber":
                return shipment.billOfLadingNumber;
              case "supplier":
                return shipment.supplier;
              case "consignee":
                return shipment.consignee;
              case "containerNumber":
                return shipment.containerNumber;
              case "transportationMode":
                return shipment.transportationMode;
              default:
                return null;
            }
          })();
          newValues[item.field] = proposed;
          switch (item.field) {
            case "billOfLadingNumber":
              patch.billOfLadingNumber = proposed;
              break;
            case "supplier":
              patch.supplier = proposed;
              break;
            case "consignee":
              patch.consignee = proposed;
              break;
            case "containerNumber":
              patch.containerNumber = proposed;
              break;
            case "transportationMode":
              if (
                proposed !== "ocean" &&
                proposed !== "air" &&
                proposed !== "truck" &&
                proposed !== "rail" &&
                proposed !== "other"
              ) {
                throw new HttpError(
                  400,
                  `Invalid transportation mode: ${proposed}`,
                );
              }
              patch.transportationMode = proposed;
              break;
          }
        }

        // updateShipmentPostgres records its own audit trail for the shipment patch.
        const updated = await updateShipmentPostgres(shipment.id, patch as never);
        await recordAuditEvent({
          entityType: "shipment",
          entityId: shipment.id,
          shipmentId: shipment.id,
          action: "confirmed",
          summary: `Applied ${input.fields.length} transportation field(s) from document extraction`,
          actorId: null,
          previousValues,
          newValues,
          metadata: {
            sourceDocumentId: document.id,
            extractionId: extraction.id,
            modifiedFields: input.fields.map((field) => field.field),
          },
        });

        return {
          data: {
            shipmentId: shipment.id,
            appliedFields: input.fields.map((field) => field.field),
            previousValues,
            newValues,
            updatedAt: updated.updatedAt,
          },
        };
      }

      const documentRows = await database
        .select()
        .from(documents)
        .where(eq(documents.id, documentId))
        .limit(1);
      const document = documentRows[0];
      if (!document) {
        throw new HttpError(404, "Document not found");
      }

      const extractionRows = await database
        .select()
        .from(documentExtractions)
        .where(
          and(
            eq(documentExtractions.id, input.extractionId),
            eq(documentExtractions.documentId, documentId),
          ),
        )
        .limit(1);
      const extraction = extractionRows[0];
      if (!extraction) {
        throw new HttpError(404, "Extraction not found for this document");
      }

      if (extraction.shipmentId !== document.shipmentId) {
        throw new HttpError(
          409,
          "Document and extraction do not belong to the same shipment",
        );
      }

      const shipmentRows = await database
        .select()
        .from(shipments)
        .where(eq(shipments.id, document.shipmentId))
        .limit(1);
      const shipment = shipmentRows[0];
      if (!shipment) {
        throw new HttpError(404, "Shipment not found");
      }

      if (shipment.updatedAt.toISOString() !== input.expectedShipmentUpdatedAt) {
        throw new HttpError(
          409,
          "Shipment was modified since this review was opened. Reload the comparison and try again.",
        );
      }

      if (!extraction.transportJson) {
        throw new HttpError(409, "No transportation extraction data to apply");
      }

      const previousValues: Record<string, string | null> = {};
      const newValues: Record<string, string | null> = {};
      const patch: Partial<typeof shipments.$inferInsert> = {
        updatedAt: new Date(),
      };

      for (const item of input.fields) {
        const proposed = normalize(item.value);

        previousValues[item.field] = (() => {
          switch (item.field) {
            case "billOfLadingNumber":
              return shipment.billOfLadingNumber;
            case "supplier":
              return shipment.supplier;
            case "consignee":
              return shipment.consignee;
            case "containerNumber":
              return shipment.containerNumber;
            case "transportationMode":
              return shipment.transportationMode;
            default:
              return null;
          }
        })();

        newValues[item.field] = proposed;

        switch (item.field) {
          case "billOfLadingNumber":
            patch.billOfLadingNumber = proposed;
            break;
          case "supplier":
            patch.supplier = proposed;
            break;
          case "consignee":
            patch.consignee = proposed;
            break;
          case "containerNumber":
            patch.containerNumber = proposed;
            break;
          case "transportationMode":
            if (
              proposed !== "ocean" &&
              proposed !== "air" &&
              proposed !== "truck" &&
              proposed !== "rail" &&
              proposed !== "other"
            ) {
              throw new HttpError(
                400,
                `Invalid transportation mode: ${proposed}`,
              );
            }
            patch.transportationMode = proposed;
            break;
        }
      }

      await runSqliteTransactionAsync(sqliteHandle, async () => {
        await database
          .update(shipments)
          .set(patch)
          .where(eq(shipments.id, shipment.id));

        await recordAuditEvent(
          {
            entityType: "shipment",
            entityId: shipment.id,
            shipmentId: shipment.id,
            action: "confirmed",
            summary: `Applied ${input.fields.length} transportation field(s) from document extraction`,
            actorId: null,
            previousValues,
            newValues,
            metadata: {
              sourceDocumentId: document.id,
              extractionId: extraction.id,
              modifiedFields: input.fields.map((field) => field.field),
            },
          },
          database,
        );
      });

      const updatedRows = await database
        .select()
        .from(shipments)
        .where(eq(shipments.id, shipment.id))
        .limit(1);

      return {
        data: {
          shipmentId: shipment.id,
          appliedFields: input.fields.map((field) => field.field),
          previousValues,
          newValues,
          updatedAt: updatedRows[0]!.updatedAt.toISOString(),
        },
      };
    },
  };
}

export const transportApplyService = createTransportApplyService();
