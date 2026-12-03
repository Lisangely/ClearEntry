import type {
  Company,
  CompanyDetails,
  CompanyShipmentSummary,
  CompanyStatus,
} from "@clearentry/shared";
import type { companies } from "../../database/schema";

type CompanyRow = typeof companies.$inferSelect;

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

export function mapCompany(
  row: CompanyRow,
  shipmentCount = 0,
): Company {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    contactName: row.contactName,
    contactEmail: row.contactEmail,
    phone: row.phone,
    address: row.address,
    city: row.city,
    state: row.state,
    country: row.country,
    status: row.status as CompanyStatus,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    shipmentCount,
  };
}

export function mapCompanyDetails(
  row: CompanyRow,
  shipmentCount: number,
  recentShipments: CompanyShipmentSummary[],
): CompanyDetails {
  return {
    ...mapCompany(row, shipmentCount),
    recentShipments,
  };
}

export function mapShipmentSummary(row: {
  id: string;
  reference: string;
  status: string;
  originCountry: string;
  destinationCountry: string;
  createdAt: Date | number | string;
}): CompanyShipmentSummary {
  return {
    id: row.id,
    reference: row.reference,
    status: row.status,
    originCountry: row.originCountry,
    destinationCountry: row.destinationCountry,
    createdAt: toIso(row.createdAt),
  };
}
