import { z } from "zod";

export const COMPANY_STATUSES = ["active", "inactive", "archived"] as const;
export const companyStatusSchema = z.enum(COMPANY_STATUSES);
export type CompanyStatus = z.infer<typeof companyStatusSchema>;

const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional();

const optionalEmail = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional()
  .refine(
    (value) => value == null || z.email().safeParse(value).success,
    "Enter a valid email address",
  );

export const createCompanySchema = z.object({
  name: z.string().trim().min(1, "Company name is required").max(200),
  code: z
    .string()
    .trim()
    .min(1, "Company code is required")
    .max(32)
    .regex(
      /^[A-Za-z0-9_-]+$/,
      "Company code may only contain letters, numbers, hyphens, and underscores",
    )
    .transform((value) => value.toUpperCase()),
  contactName: optionalText,
  contactEmail: optionalEmail,
  phone: optionalText,
  address: optionalText,
  city: optionalText,
  state: optionalText,
  country: z.string().trim().min(1, "Country is required").max(100),
  status: companyStatusSchema.default("active"),
});

export const updateCompanySchema = createCompanySchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });

export const listCompaniesQuerySchema = z.object({
  search: z.string().trim().optional(),
  status: companyStatusSchema.or(z.literal("all")).optional().default("all"),
});

export type CreateCompanyInput = z.infer<typeof createCompanySchema>;
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;
export type ListCompaniesQuery = z.infer<typeof listCompaniesQuerySchema>;

export interface CompanyShipmentSummary {
  id: string;
  reference: string;
  status: string;
  originCountry: string;
  destinationCountry: string;
  createdAt: string;
}

export interface Company {
  id: string;
  name: string;
  code: string;
  contactName: string | null;
  contactEmail: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  country: string;
  status: CompanyStatus;
  createdAt: string;
  updatedAt: string;
  shipmentCount: number;
}

export interface CompanyDetails extends Company {
  recentShipments: CompanyShipmentSummary[];
}

export interface CompanyListResponse {
  data: Company[];
}

export interface CompanyResponse {
  data: CompanyDetails;
}
