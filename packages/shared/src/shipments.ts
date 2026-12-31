import { z } from "zod";

export const SHIPMENT_STATUSES = [
  "draft",
  "in_progress",
  "under_review",
  "completed",
  "cancelled",
] as const;
export const shipmentStatusSchema = z.enum(SHIPMENT_STATUSES);
export type ShipmentStatus = z.infer<typeof shipmentStatusSchema>;

export const TRANSPORTATION_MODES = [
  "ocean",
  "air",
  "truck",
  "rail",
  "other",
] as const;
export const transportationModeSchema = z.enum(TRANSPORTATION_MODES);
export type TransportationMode = z.infer<typeof transportationModeSchema>;

const optionalText = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .nullable()
  .optional();

const optionalDateInput = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value, ctx) => {
    if (value == null) {
      return null;
    }

    const trimmed = value.trim();
    if (trimmed === "") {
      return null;
    }

    const dayMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (dayMatch) {
      const year = Number(dayMatch[1]);
      const month = Number(dayMatch[2]);
      const day = Number(dayMatch[3]);
      return new Date(Date.UTC(year, month - 1, day));
    }

    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      ctx.addIssue({
        code: "custom",
        message: "Enter a valid date",
      });
      return z.NEVER;
    }

    return parsed;
  });

export const createShipmentSchema = z.object({
  reference: z
    .string()
    .trim()
    .min(1, "PO Number is required")
    .max(64)
    .transform((value) => value.toUpperCase()),
  companyId: z.string().trim().min(1, "Company is required"),
  description: optionalText,
  docketNumber: optionalText,
  /** Advanced field — create UI may omit and default to TBD. */
  originCountry: z
    .string()
    .trim()
    .max(100)
    .transform((value) => (value === "" ? "TBD" : value))
    .default("TBD"),
  /** Advanced field — create UI may omit and default to US. */
  destinationCountry: z
    .string()
    .trim()
    .max(100)
    .transform((value) => (value === "" ? "US" : value))
    .default("US"),
  supplier: optionalText,
  consignee: optionalText,
  transportationMode: transportationModeSchema.default("ocean"),
  billOfLadingNumber: optionalText,
  containerNumber: optionalText,
  estimatedDeparture: optionalDateInput,
  estimatedArrival: optionalDateInput,
  currency: z
    .string()
    .trim()
    .length(3, "Currency must be a 3-letter code")
    .transform((value) => value.toUpperCase())
    .default("USD"),
  status: shipmentStatusSchema.default("draft"),
});

export const updateShipmentSchema = createShipmentSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one field is required",
  });

export const listShipmentsQuerySchema = z.object({
  search: z.string().trim().optional(),
  status: shipmentStatusSchema.or(z.literal("all")).optional().default("all"),
  companyId: z.string().trim().optional(),
  originCountry: z.string().trim().optional(),
});

export type CreateShipmentInput = z.infer<typeof createShipmentSchema>;
export type UpdateShipmentInput = z.infer<typeof updateShipmentSchema>;
export type ListShipmentsQuery = z.infer<typeof listShipmentsQuerySchema>;

export interface ShipmentCompanySummary {
  id: string;
  name: string;
  code: string;
}

export interface Shipment {
  id: string;
  reference: string;
  companyId: string;
  company: ShipmentCompanySummary;
  description: string | null;
  docketNumber: string | null;
  originCountry: string;
  destinationCountry: string;
  supplier: string | null;
  consignee: string | null;
  transportationMode: TransportationMode;
  billOfLadingNumber: string | null;
  containerNumber: string | null;
  estimatedDeparture: string | null;
  estimatedArrival: string | null;
  currency: string;
  status: ShipmentStatus;
  createdAt: string;
  updatedAt: string;
  productCount: number;
  documentCount: number;
  /** Sum of product quantities. */
  totalQuantity: number;
  /** Sum of product line totals in integer minor currency units. */
  totalDeclaredValue: number;
  containsReturnedGoods?: boolean;
}

export type ShipmentDetails = Shipment;

export interface ShipmentListResponse {
  data: Shipment[];
}

export interface ShipmentResponse {
  data: ShipmentDetails;
}
