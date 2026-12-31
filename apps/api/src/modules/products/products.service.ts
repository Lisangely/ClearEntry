import { and, asc, eq, like, ne, or } from "drizzle-orm";
import type {
  CreateProductInput,
  ListProductsQuery,
  UpdateProductInput,
} from "@clearentry/shared";
import { type Database, db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import { products, shipments } from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import { createProductComplianceScreeningService } from "../product-compliance/product-compliance.service";
import { createProductWebResearchService } from "../hts/product-web-research.service";
import { createHtsAssignedValidationService } from "../hts/hts-assigned-validation.service";
import {
  classificationFieldsChanged,
  scheduleProductClassificationAfterSave,
} from "../hts/hts-import-classification";
import { createContinuousLearningService } from "../hts/continuous-learning.service";
import { mapProduct } from "./products.mapper";
import {
  createProductPostgres,
  listProductsPostgres,
  removeProductPostgres,
  updateProductPostgres,
} from "./products.postgres";
import { getShipmentProductTotals } from "./products.totals";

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
    message.includes("products_shipment_sku_uidx")
  );
}

export function createProductsService(database: Database = defaultDb) {
  const compliance = createProductComplianceScreeningService({ database });
  const webResearch = createProductWebResearchService({ database });
  const assignedHtsValidation = createHtsAssignedValidationService({
    database,
  });

  async function getShipmentCurrency(shipmentId: string) {
    const rows = await database
      .select({
        id: shipments.id,
        currency: shipments.currency,
        companyId: shipments.companyId,
      })
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
      .limit(1);

    const shipment = rows[0];
    if (!shipment) {
      throw new HttpError(404, "Shipment not found");
    }

    return shipment;
  }

  async function captureProductLearning(input: {
    companyId: string;
    shipmentId: string;
    productId: string;
    previous: {
      productName?: string | null;
      description?: string | null;
      htsCode?: string | null;
      countryOfOrigin?: string | null;
      sku?: string | null;
      notes?: string | null;
      documentHtsCode?: string | null;
    };
    next: {
      productName?: string | null;
      description?: string | null;
      htsCode?: string | null;
      countryOfOrigin?: string | null;
      sku?: string | null;
      notes?: string | null;
      documentHtsCode?: string | null;
    };
    patch: UpdateProductInput;
  }) {
    if (!classificationFieldsChanged(input.patch, input.previous)) return;
    const productName =
      input.next.productName ||
      input.next.description ||
      input.next.sku ||
      "product";
    void createContinuousLearningService({ database })
      .captureProductCorrection({
        companyId: input.companyId,
        shipmentId: input.shipmentId,
        productId: input.productId,
        before: {
          productName: input.previous.productName ?? null,
          description: input.previous.description ?? null,
          htsCode: input.previous.htsCode ?? null,
          countryOfOrigin: input.previous.countryOfOrigin ?? null,
          notes: input.previous.notes ?? null,
        },
        after: {
          productName: input.next.productName ?? null,
          description: input.next.description ?? null,
          htsCode: input.next.htsCode ?? null,
          countryOfOrigin: input.next.countryOfOrigin ?? null,
          notes: input.next.notes ?? null,
        },
        htsBefore: input.previous.htsCode ?? null,
        htsAfter: input.next.htsCode ?? null,
        productName,
        countryOfOrigin: input.next.countryOfOrigin,
        productCode: input.next.sku,
        documentHtsCode: input.next.documentHtsCode ?? null,
      })
      .catch(() => undefined);
  }

  async function ensureSkuAvailable(
    shipmentId: string,
    sku: string,
    excludeId?: string,
  ) {
    const rows = await database
      .select({ id: products.id })
      .from(products)
      .where(
        excludeId
          ? and(
              eq(products.shipmentId, shipmentId),
              eq(products.sku, sku),
              ne(products.id, excludeId),
            )
          : and(eq(products.shipmentId, shipmentId), eq(products.sku, sku)),
      )
      .limit(1);

    if (rows[0]) {
      throw new HttpError(409, "SKU already exists on this shipment", {
        field: "sku",
      });
    }
  }

  async function findProduct(id: string) {
    const rows = await database
      .select({
        product: products,
        currency: shipments.currency,
      })
      .from(products)
      .innerJoin(shipments, eq(shipments.id, products.shipmentId))
      .where(eq(products.id, id))
      .limit(1);

    return rows[0] ?? null;
  }

  return {
    async list(shipmentId: string, query: ListProductsQuery = {}) {
      if (isPostgresProvider()) {
        return listProductsPostgres(shipmentId, query);
      }

      const shipment = await getShipmentCurrency(shipmentId);
      const filters = [eq(products.shipmentId, shipmentId)];

      if (query.search) {
        const term = `%${query.search}%`;
        filters.push(
          or(
            like(products.sku, term),
            like(products.productName, term),
            like(products.description, term),
            like(products.htsCode, term),
            like(products.countryOfOrigin, term),
          )!,
        );
      }

      const rows = await database
        .select()
        .from(products)
        .where(and(...filters))
        .orderBy(asc(products.sku));

      const data = rows.map((row) => mapProduct(row, shipment.currency));
      const meta = await getShipmentProductTotals(
        database,
        shipmentId,
        shipment.currency,
      );

      return { data, meta };
    },

    async create(shipmentId: string, input: CreateProductInput) {
      if (isPostgresProvider()) {
        const created = await createProductPostgres(shipmentId, input);
        try {
          await compliance.screenProduct(created.productId);
        } catch {
          // Screening is advisory; product create must still succeed.
        }
        webResearch.scheduleAutomaticResearchBackground(
          created.productId,
          "product_create",
        );
        if (created.htsCode?.trim()) {
          assignedHtsValidation.scheduleValidationBackground(created.productId);
        }
        await scheduleProductClassificationAfterSave(created.productId, database);
        void import("../hts/returned-goods.service")
          .then(({ scheduleReturnedGoodsClassification }) =>
            scheduleReturnedGoodsClassification(created.productId, database),
          )
          .catch(() => undefined);
        return { data: created.data, meta: created.meta };
      }

      const shipment = await getShipmentCurrency(shipmentId);
      await ensureSkuAvailable(shipmentId, input.sku);

      const id = createId();

      try {
        await database.insert(products).values({
          id,
          shipmentId,
          sku: input.sku,
          productName: normalizeOptional(input.productName),
          description: input.description,
          htsCode: normalizeOptional(input.htsCode),
          countryOfOrigin: input.countryOfOrigin,
          quantity: input.quantity,
          unitOfMeasure: input.unitOfMeasure,
          unitPrice: input.unitPrice,
          grossWeight: input.grossWeight ?? null,
          netWeight: input.netWeight ?? null,
          notes: normalizeOptional(input.notes),
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new HttpError(409, "SKU already exists on this shipment", {
            field: "sku",
          });
        }

        throw error;
      }

      const created = await findProduct(id);
      if (!created) {
        throw new HttpError(500, "Product was not created");
      }

      try {
        await compliance.screenProduct(id);
      } catch {
        // Screening is advisory; product create must still succeed.
      }

      // Automatic product web research — never blocks create.
      webResearch.scheduleAutomaticResearchBackground(id, "product_create");

      if (created.product.htsCode?.trim()) {
        assignedHtsValidation.scheduleValidationBackground(id);
      }

      await scheduleProductClassificationAfterSave(id, database);
      void import("../hts/returned-goods.service")
        .then(({ scheduleReturnedGoodsClassification }) =>
          scheduleReturnedGoodsClassification(id, database),
        )
        .catch(() => undefined);

      const meta = await getShipmentProductTotals(
        database,
        shipmentId,
        shipment.currency,
      );

      return {
        data: mapProduct(created.product, created.currency),
        meta,
      };
    },

    async update(id: string, input: UpdateProductInput) {
      if (isPostgresProvider()) {
        const updated = await updateProductPostgres(id, input);
        if (updated.shouldScreen) {
          try {
            await compliance.screenProduct(id);
          } catch {
            // Advisory only.
          }
        }
        if (updated.shouldResearch) {
          webResearch.scheduleAutomaticResearchBackground(id, "product_update");
        }
        if (updated.shouldValidateHts) {
          assignedHtsValidation.scheduleValidationBackground(id);
        }
        if (classificationFieldsChanged(input, updated.previous)) {
          await scheduleProductClassificationAfterSave(id, database, {
            force: true,
          });
        }
        void import("../hts/returned-goods.service")
          .then(({ scheduleReturnedGoodsClassification }) =>
            scheduleReturnedGoodsClassification(id, database),
          )
          .catch(() => undefined);
        const shipment = await getShipmentCurrency(
          updated.product.shipmentId,
        );
        await captureProductLearning({
          companyId: shipment.companyId,
          shipmentId: updated.product.shipmentId,
          productId: id,
          previous: updated.previous,
          next: updated.product,
          patch: input,
        });
        return { data: updated.data, meta: updated.meta };
      }

      const existing = await findProduct(id);
      if (!existing) {
        throw new HttpError(404, "Product not found");
      }

      if (input.sku && input.sku !== existing.product.sku) {
        await ensureSkuAvailable(
          existing.product.shipmentId,
          input.sku,
          id,
        );
      }

      const patch = {
        ...(input.sku !== undefined ? { sku: input.sku } : {}),
        ...(input.productName !== undefined
          ? { productName: normalizeOptional(input.productName) }
          : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.htsCode !== undefined
          ? { htsCode: normalizeOptional(input.htsCode) }
          : {}),
        ...(input.countryOfOrigin !== undefined
          ? { countryOfOrigin: input.countryOfOrigin }
          : {}),
        ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
        ...(input.unitOfMeasure !== undefined
          ? { unitOfMeasure: input.unitOfMeasure }
          : {}),
        ...(input.unitPrice !== undefined ? { unitPrice: input.unitPrice } : {}),
        ...(input.grossWeight !== undefined
          ? { grossWeight: input.grossWeight }
          : {}),
        ...(input.netWeight !== undefined
          ? { netWeight: input.netWeight }
          : {}),
        ...(input.notes !== undefined
          ? { notes: normalizeOptional(input.notes) }
          : {}),
        updatedAt: new Date(Date.now()),
      };

      try {
        await database.update(products).set(patch).where(eq(products.id, id));
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new HttpError(409, "SKU already exists on this shipment", {
            field: "sku",
          });
        }

        throw error;
      }

      const updated = await findProduct(id);
      if (!updated) {
        throw new HttpError(404, "Product not found");
      }

      if (
        input.productName !== undefined ||
        input.description !== undefined ||
        input.htsCode !== undefined ||
        input.countryOfOrigin !== undefined ||
        input.notes !== undefined
      ) {
        try {
          await compliance.screenProduct(id);
        } catch {
          // Advisory only.
        }
      }

      if (
        input.productName !== undefined ||
        input.description !== undefined
      ) {
        webResearch.scheduleAutomaticResearchBackground(id, "product_update");
      }

      if (
        updated.product.htsCode?.trim() &&
        (input.htsCode !== undefined ||
          input.productName !== undefined ||
          input.description !== undefined ||
          input.notes !== undefined)
      ) {
        assignedHtsValidation.scheduleValidationBackground(id);
      }
      if (classificationFieldsChanged(input, existing.product)) {
        await scheduleProductClassificationAfterSave(id, database, {
          force: true,
        });
      }
      void import("../hts/returned-goods.service")
        .then(({ scheduleReturnedGoodsClassification }) =>
          scheduleReturnedGoodsClassification(id, database),
        )
        .catch(() => undefined);

      const shipment = await getShipmentCurrency(updated.product.shipmentId);
      await captureProductLearning({
        companyId: shipment.companyId,
        shipmentId: updated.product.shipmentId,
        productId: id,
        previous: existing.product,
        next: updated.product,
        patch: input,
      });

      const meta = await getShipmentProductTotals(
        database,
        updated.product.shipmentId,
        updated.currency,
      );

      return {
        data: mapProduct(updated.product, updated.currency),
        meta,
      };
    },

    async remove(id: string) {
      if (isPostgresProvider()) {
        return removeProductPostgres(id);
      }

      const existing = await findProduct(id);
      if (!existing) {
        throw new HttpError(404, "Product not found");
      }

      await database.delete(products).where(eq(products.id, id));

      const meta = await getShipmentProductTotals(
        database,
        existing.product.shipmentId,
        existing.currency,
      );

      return { meta };
    },
  };
}

export const productsService = createProductsService();
