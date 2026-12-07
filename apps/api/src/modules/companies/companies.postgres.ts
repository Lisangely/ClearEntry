import type {
  Company,
  CompanyDetails,
  CreateCompanyInput,
  ListCompaniesQuery,
  UpdateCompanyInput,
} from "@clearentry/shared";
import { createId } from "../../database/ids";
import {
  getAppPostgresPool,
  isUniqueViolation,
  requireEpochMs,
} from "../../database/postgres/pool";
import { HttpError } from "../../lib/http-error";
import {
  mapCompany,
  mapCompanyDetails,
  mapShipmentSummary,
} from "./companies.mapper";

type CompanyRow = {
  id: string;
  name: string;
  code: string;
  contact_name: string | null;
  contact_email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  country: string;
  status: string;
  created_at: number | string;
  updated_at: number | string;
  shipment_count?: number | string;
};

function normalizeOptional(value: string | null | undefined) {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function toCompanyShape(row: CompanyRow) {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    contactName: row.contact_name,
    contactEmail: row.contact_email,
    phone: row.phone,
    address: row.address,
    city: row.city,
    state: row.state,
    country: row.country,
    status: row.status,
    createdAt: new Date(requireEpochMs(row.created_at)),
    updatedAt: new Date(requireEpochMs(row.updated_at)),
  };
}

async function findCompanyById(id: string) {
  const pool = getAppPostgresPool();
  const result = await pool.query<CompanyRow>(
    `SELECT * FROM companies WHERE id = $1 LIMIT 1`,
    [id],
  );
  return result.rows[0] ?? null;
}

async function findCompanyByCode(code: string, excludeId?: string) {
  const pool = getAppPostgresPool();
  const result = excludeId
    ? await pool.query<CompanyRow>(
        `SELECT id FROM companies WHERE code = $1 AND id <> $2 LIMIT 1`,
        [code, excludeId],
      )
    : await pool.query<CompanyRow>(
        `SELECT id FROM companies WHERE code = $1 LIMIT 1`,
        [code],
      );
  return result.rows[0] ?? null;
}

async function ensureCodeAvailable(code: string, excludeId?: string) {
  const existing = await findCompanyByCode(code, excludeId);
  if (existing) {
    throw new HttpError(409, "Company code already exists", {
      field: "code",
    });
  }
}

export async function listCompaniesPostgres(
  query: ListCompaniesQuery,
): Promise<Company[]> {
  const pool = getAppPostgresPool();
  const filters: string[] = [];
  const params: unknown[] = [];

  if (query.status && query.status !== "all") {
    params.push(query.status);
    filters.push(`c.status = $${params.length}`);
  }

  if (query.search) {
    params.push(`%${query.search}%`);
    const idx = params.length;
    filters.push(
      `(c.name ILIKE $${idx} OR c.code ILIKE $${idx} OR c.contact_name ILIKE $${idx} OR c.contact_email ILIKE $${idx} OR c.country ILIKE $${idx})`,
    );
  }

  const where = filters.length > 0 ? `WHERE ${filters.join(" AND ")}` : "";
  const result = await pool.query<CompanyRow>(
    `SELECT c.*,
            (SELECT count(*)::int FROM shipments s WHERE s.company_id = c.id) AS shipment_count
     FROM companies c
     ${where}
     ORDER BY c.updated_at DESC, c.name ASC`,
    params,
  );

  return result.rows.map((row) =>
    mapCompany(toCompanyShape(row), Number(row.shipment_count) || 0),
  );
}

export async function getCompanyByIdPostgres(id: string): Promise<CompanyDetails> {
  const company = await findCompanyById(id);
  if (!company) {
    throw new HttpError(404, "Company not found");
  }

  const pool = getAppPostgresPool();
  const countResult = await pool.query<{ value: number }>(
    `SELECT count(*)::int AS value FROM shipments WHERE company_id = $1`,
    [id],
  );
  const recent = await pool.query<{
    id: string;
    reference: string;
    status: string;
    origin_country: string;
    destination_country: string;
    created_at: number | string;
  }>(
    `SELECT id, reference, status, origin_country, destination_country, created_at
     FROM shipments
     WHERE company_id = $1
     ORDER BY created_at DESC
     LIMIT 5`,
    [id],
  );

  return mapCompanyDetails(
    toCompanyShape(company),
    Number(countResult.rows[0]?.value) || 0,
    recent.rows.map((row) =>
      mapShipmentSummary({
        id: row.id,
        reference: row.reference,
        status: row.status,
        originCountry: row.origin_country,
        destinationCountry: row.destination_country,
        createdAt: requireEpochMs(row.created_at),
      }),
    ),
  );
}

export async function createCompanyPostgres(
  input: CreateCompanyInput,
): Promise<CompanyDetails> {
  await ensureCodeAvailable(input.code);
  const id = createId();
  const now = Date.now();
  const pool = getAppPostgresPool();

  try {
    await pool.query(
      `INSERT INTO companies (
         id, name, code, contact_name, contact_email, phone, address, city, state,
         country, status, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12)`,
      [
        id,
        input.name,
        input.code,
        normalizeOptional(input.contactName),
        normalizeOptional(input.contactEmail),
        normalizeOptional(input.phone),
        normalizeOptional(input.address),
        normalizeOptional(input.city),
        normalizeOptional(input.state),
        input.country,
        input.status,
        now,
      ],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, "Company code already exists", {
        field: "code",
      });
    }
    throw error;
  }

  return getCompanyByIdPostgres(id);
}

export async function updateCompanyPostgres(
  id: string,
  input: UpdateCompanyInput,
): Promise<CompanyDetails> {
  const existing = await findCompanyById(id);
  if (!existing) {
    throw new HttpError(404, "Company not found");
  }

  if (input.code && input.code !== existing.code) {
    await ensureCodeAvailable(input.code, id);
  }

  const now = Date.now();
  const pool = getAppPostgresPool();

  try {
    await pool.query(
      `UPDATE companies SET
         name = COALESCE($2, name),
         code = COALESCE($3, code),
         contact_name = CASE WHEN $4::boolean THEN $5 ELSE contact_name END,
         contact_email = CASE WHEN $6::boolean THEN $7 ELSE contact_email END,
         phone = CASE WHEN $8::boolean THEN $9 ELSE phone END,
         address = CASE WHEN $10::boolean THEN $11 ELSE address END,
         city = CASE WHEN $12::boolean THEN $13 ELSE city END,
         state = CASE WHEN $14::boolean THEN $15 ELSE state END,
         country = COALESCE($16, country),
         status = COALESCE($17, status),
         updated_at = $18
       WHERE id = $1`,
      [
        id,
        input.name ?? null,
        input.code ?? null,
        input.contactName !== undefined,
        input.contactName !== undefined
          ? normalizeOptional(input.contactName)
          : null,
        input.contactEmail !== undefined,
        input.contactEmail !== undefined
          ? normalizeOptional(input.contactEmail)
          : null,
        input.phone !== undefined,
        input.phone !== undefined ? normalizeOptional(input.phone) : null,
        input.address !== undefined,
        input.address !== undefined ? normalizeOptional(input.address) : null,
        input.city !== undefined,
        input.city !== undefined ? normalizeOptional(input.city) : null,
        input.state !== undefined,
        input.state !== undefined ? normalizeOptional(input.state) : null,
        input.country ?? null,
        input.status ?? null,
        now,
      ],
    );
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new HttpError(409, "Company code already exists", {
        field: "code",
      });
    }
    throw error;
  }

  return getCompanyByIdPostgres(id);
}
