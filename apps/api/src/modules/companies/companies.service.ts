import { and, count, desc, eq, like, ne, or } from "drizzle-orm";
import type {
  CreateCompanyInput,
  ListCompaniesQuery,
  UpdateCompanyInput,
} from "@clearentry/shared";
import { type Database, db as defaultDb } from "../../database/client";
import { createId } from "../../database/ids";
import { isPostgresProvider } from "../../database/postgres/pool";
import { companies, shipments } from "../../database/schema";
import { HttpError } from "../../lib/http-error";
import {
  createCompanyPostgres,
  getCompanyByIdPostgres,
  listCompaniesPostgres,
  updateCompanyPostgres,
} from "./companies.postgres";
import {
  mapCompany,
  mapCompanyDetails,
  mapShipmentSummary,
} from "./companies.mapper";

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
    message.includes("companies_code_uidx")
  );
}

export function createCompaniesService(database: Database = defaultDb) {
  async function findCompanyById(id: string) {
    const rows = await database
      .select()
      .from(companies)
      .where(eq(companies.id, id))
      .limit(1);
    return rows[0] ?? null;
  }

  async function findCompanyByCode(code: string, excludeId?: string) {
    const rows = await database
      .select()
      .from(companies)
      .where(
        excludeId
          ? and(eq(companies.code, code), ne(companies.id, excludeId))
          : eq(companies.code, code),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async function ensureCodeAvailable(code: string, excludeId?: string) {
    const existing = await findCompanyByCode(code, excludeId);
    if (existing) {
      throw new HttpError(409, "Company code already exists", {
        field: "code",
      });
    }
  }

  return {
    async list(query: ListCompaniesQuery) {
      if (isPostgresProvider()) {
        return listCompaniesPostgres(query);
      }

      const filters = [];

      if (query.status && query.status !== "all") {
        filters.push(eq(companies.status, query.status));
      }

      if (query.search) {
        const term = `%${query.search}%`;
        filters.push(
          or(
            like(companies.name, term),
            like(companies.code, term),
            like(companies.contactName, term),
            like(companies.contactEmail, term),
            like(companies.country, term),
          ),
        );
      }

      const whereClause = filters.length > 0 ? and(...filters) : undefined;

      const rows = await database
        .select({
          company: companies,
          shipmentCount: count(shipments.id),
        })
        .from(companies)
        .leftJoin(shipments, eq(shipments.companyId, companies.id))
        .where(whereClause)
        .groupBy(companies.id)
        .orderBy(desc(companies.updatedAt), companies.name);

      return rows.map((row) =>
        mapCompany(row.company, Number(row.shipmentCount) || 0),
      );
    },

    async getById(id: string) {
      if (isPostgresProvider()) {
        return getCompanyByIdPostgres(id);
      }

      const company = await findCompanyById(id);

      if (!company) {
        throw new HttpError(404, "Company not found");
      }

      const [shipmentCountRow] = await database
        .select({ value: count(shipments.id) })
        .from(shipments)
        .where(eq(shipments.companyId, id));

      const recentShipmentRows = await database
        .select({
          id: shipments.id,
          reference: shipments.reference,
          status: shipments.status,
          originCountry: shipments.originCountry,
          destinationCountry: shipments.destinationCountry,
          createdAt: shipments.createdAt,
        })
        .from(shipments)
        .where(eq(shipments.companyId, id))
        .orderBy(desc(shipments.createdAt))
        .limit(5);

      return mapCompanyDetails(
        company,
        Number(shipmentCountRow?.value) || 0,
        recentShipmentRows.map(mapShipmentSummary),
      );
    },

    async create(input: CreateCompanyInput) {
      if (isPostgresProvider()) {
        return createCompanyPostgres(input);
      }

      await ensureCodeAvailable(input.code);

      const id = createId();

      try {
        await database.insert(companies).values({
          id,
          name: input.name,
          code: input.code,
          contactName: normalizeOptional(input.contactName),
          contactEmail: normalizeOptional(input.contactEmail),
          phone: normalizeOptional(input.phone),
          address: normalizeOptional(input.address),
          city: normalizeOptional(input.city),
          state: normalizeOptional(input.state),
          country: input.country,
          status: input.status,
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new HttpError(409, "Company code already exists", {
            field: "code",
          });
        }

        throw error;
      }

      return this.getById(id);
    },

    async update(id: string, input: UpdateCompanyInput) {
      if (isPostgresProvider()) {
        return updateCompanyPostgres(id, input);
      }

      const existing = await findCompanyById(id);

      if (!existing) {
        throw new HttpError(404, "Company not found");
      }

      if (input.code && input.code !== existing.code) {
        await ensureCodeAvailable(input.code, id);
      }

      const patch = {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.code !== undefined ? { code: input.code } : {}),
        ...(input.contactName !== undefined
          ? { contactName: normalizeOptional(input.contactName) }
          : {}),
        ...(input.contactEmail !== undefined
          ? { contactEmail: normalizeOptional(input.contactEmail) }
          : {}),
        ...(input.phone !== undefined
          ? { phone: normalizeOptional(input.phone) }
          : {}),
        ...(input.address !== undefined
          ? { address: normalizeOptional(input.address) }
          : {}),
        ...(input.city !== undefined
          ? { city: normalizeOptional(input.city) }
          : {}),
        ...(input.state !== undefined
          ? { state: normalizeOptional(input.state) }
          : {}),
        ...(input.country !== undefined ? { country: input.country } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        updatedAt: new Date(Date.now()),
      };

      try {
        await database
          .update(companies)
          .set(patch)
          .where(eq(companies.id, id));
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw new HttpError(409, "Company code already exists", {
            field: "code",
          });
        }

        throw error;
      }

      return this.getById(id);
    },
  };
}

export const companiesService = createCompaniesService();
