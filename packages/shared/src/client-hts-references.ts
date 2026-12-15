import { z } from "zod";

export const CLIENT_HTS_REFERENCE_DISCLAIMER =
  "Client HTS references are historical client/broker codes used as ranking aids only. They are not legally verified classifications and do not certify an entry.";

const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional();

export const clientHtsReferenceSchema = z.object({
  id: z.string().min(1),
  companyId: z.string().min(1),
  productName: z.string().min(1),
  normalizedProductName: z.string().min(1),
  countryOfOrigin: z.string().nullable(),
  normalizedCountryOfOrigin: z.string().nullable(),
  referenceHtsCode: z.string().min(1),
  normalizedReferenceHts: z.string().min(1),
  documentHtsCode: z.string().nullable(),
  modifiedHtsCode: z.string().nullable(),
  declarationsNeeded: z.string().nullable(),
  sourceLabel: z.string().nullable(),
  sourceRowNumber: z.number().int().nullable(),
  hasInternalConflict: z.boolean(),
  legallyVerified: z.boolean(),
  notes: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ClientHtsReference = z.infer<typeof clientHtsReferenceSchema>;

export const importClientHtsReferenceRowSchema = z.object({
  productName: z.string().trim().min(1).max(400),
  countryOfOrigin: optionalText,
  referenceHtsCode: z.string().trim().min(4).max(20),
  documentHtsCode: optionalText,
  modifiedHtsCode: optionalText,
  declarationsNeeded: optionalText,
  sourceLabel: optionalText,
  sourceRowNumber: z.number().int().positive().nullable().optional(),
  notes: optionalText,
});
export type ImportClientHtsReferenceRow = z.infer<
  typeof importClientHtsReferenceRowSchema
>;

export const importClientHtsReferencesSchema = z.object({
  companyId: z.string().trim().min(1),
  sourceLabel: z.string().trim().max(200).optional(),
  rows: z.array(importClientHtsReferenceRowSchema).min(1).max(5000),
});
export type ImportClientHtsReferencesInput = z.infer<
  typeof importClientHtsReferencesSchema
>;

export interface ClientHtsReferenceLookup {
  companyId: string;
  productName: string;
  countryOfOrigin?: string | null;
}

export interface ClientHtsCompanyMappingResult {
  status: "matched" | "ambiguous" | "not_found";
  query: string;
  matchedCompanyId: string | null;
  matchedCompanyName: string | null;
  matchedCompanyCode: string | null;
  candidates: Array<{ id: string; name: string; code: string }>;
  message: string;
}

export function normalizeClientProductName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeClientCountry(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();
  const aliases: Record<string, string> = {
    USA: "US",
    "UNITED STATES": "US",
    "UNITED STATES OF AMERICA": "US",
    ISRAEL: "IL",
    SWEDEN: "SE",
    GERMANY: "DE",
    HUNGARY: "HU",
  };
  if (aliases[upper]) return aliases[upper];
  if (/^[A-Z]{2}$/.test(upper)) return upper;
  return upper;
}

export function normalizeClientHtsDigits(value: string | null | undefined): string | null {
  if (value == null) return null;
  const digits = String(value).replace(/[^\d]/g, "");
  return digits.length > 0 ? digits : null;
}
