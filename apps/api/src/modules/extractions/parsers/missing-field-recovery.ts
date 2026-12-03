import type { OcrTextSegment } from "../ocr/types";
import {
  INVOICE_FIELD_LABELS,
  PACKING_FIELD_LABELS,
  TRANSPORT_FIELD_LABELS,
} from "./field-labels";
import {
  looksLikeAirportOrPortValue,
  looksLikeDateValue,
  looksLikePartyName,
  recognizeLabeledField,
  type FieldCandidate,
  type RecognizedField,
} from "./field-recognize";

/** Extra aliases used only during second-pass recovery (not first-pass noise). */
export const RECOVERY_LABEL_ALIASES: Record<string, readonly string[]> = {
  invoiceNumber: [
    ...INVOICE_FIELD_LABELS.invoiceNumber,
    "Commercial Invoice Number",
    "Commercial Invoice No",
    "Invoice Reference",
    "INV No",
    "INV #",
    "Inv\\. Number",
  ],
  invoiceDate: [
    ...INVOICE_FIELD_LABELS.invoiceDate,
    "Date of Issue",
    "Issue Date",
    "Billing Date",
  ],
  supplier: [
    ...INVOICE_FIELD_LABELS.supplier,
    "Sold By",
    "Remit To",
    "Company",
    "Manufacturer",
  ],
  consignee: [
    ...INVOICE_FIELD_LABELS.consignee,
    "Importer",
    "Sold To Party",
    "Account Name",
  ],
  currency: [...INVOICE_FIELD_LABELS.currency, "Curr Code", "CCY"],
  countryOfOrigin: [
    ...INVOICE_FIELD_LABELS.countryOfOrigin,
    "Made In",
    "Origin",
    "Country",
  ],
  invoiceTotal: [
    ...INVOICE_FIELD_LABELS.invoiceTotal,
    "Total Invoice Amount",
    "Amount Payable",
    "Balance Due",
    "Total \\$",
  ],
  purchaseOrderReference: [
    ...INVOICE_FIELD_LABELS.purchaseOrderReference,
    "Your Order",
    "Customer Order",
    "Cust PO",
    "PO #",
  ],
  packingListNumber: [
    ...PACKING_FIELD_LABELS.packingListNumber,
    "Packing Slip",
    "Packing Slip No",
    "Packing Slip #",
    "PS Number",
  ],
  shipmentReference: [
    ...PACKING_FIELD_LABELS.shipmentReference,
    "Job Number",
    "Job #",
    "Order Ref",
  ],
  documentNumber: [
    ...TRANSPORT_FIELD_LABELS.documentNumberBol,
    ...TRANSPORT_FIELD_LABELS.documentNumberAwb,
    "B/L #",
    "Waybill Number",
    "Waybill No",
    "Tracking Number",
  ],
  shipper: [
    ...TRANSPORT_FIELD_LABELS.shipper,
    "Shipper / Exporter",
    "Consignor",
    "COMPANY",
  ],
  notifyParty: [...TRANSPORT_FIELD_LABELS.notifyParty, "Also Notify"],
  carrier: [...TRANSPORT_FIELD_LABELS.carrier, "Forwarding Agent", "Agent"],
  portOfLoading: [
    ...TRANSPORT_FIELD_LABELS.portOfLoading,
    "From Airport",
    "Departure Airport",
    "Origin Airport",
  ],
  portOfDischarge: [
    ...TRANSPORT_FIELD_LABELS.portOfDischarge,
    "To Airport",
    "Destination Airport",
    "Arrival Airport",
  ],
  flightNumber: [
    ...TRANSPORT_FIELD_LABELS.flightNumber,
    "Flight",
    "Requested Flight",
  ],
  vesselName: [...TRANSPORT_FIELD_LABELS.vesselName, "Ocean Vessel"],
  voyageNumber: [...TRANSPORT_FIELD_LABELS.voyageNumber, "Voy\\. No"],
  grossWeight: [
    ...TRANSPORT_FIELD_LABELS.grossWeight,
    "Total Gross Wt",
    "Chargeable Weight",
  ],
  totalPackages: [
    ...TRANSPORT_FIELD_LABELS.totalPackages,
    "No\\. of Pieces",
    "Pieces",
    "Pkgs",
  ],
};

const FIELD_VALIDATORS: Record<string, (value: string) => boolean> = {
  invoiceDate: looksLikeDateValue,
  packingListDate: looksLikeDateValue,
  documentDate: looksLikeDateValue,
  supplier: looksLikePartyName,
  consignee: looksLikePartyName,
  shipper: looksLikePartyName,
  notifyParty: looksLikePartyName,
  carrier: looksLikePartyName,
  portOfLoading: looksLikeAirportOrPortValue,
  portOfDischarge: looksLikeAirportOrPortValue,
  placeOfDelivery: looksLikeAirportOrPortValue,
};

export interface RecoveredField {
  fieldPath: string;
  value: string | null;
  status: RecognizedField["status"];
  source: RecognizedField["source"];
  candidates: FieldCandidate[];
  recoverySource: "alternate_labels" | "none";
  warnings: string[];
}

export interface MissingFieldRecoveryResult {
  recovered: RecoveredField[];
  stillMissing: string[];
}

function labelsForField(fieldPath: string): readonly string[] {
  const key = fieldPath.replace(/^invoice\.|^packing\.|^transport\./, "");
  return (
    RECOVERY_LABEL_ALIASES[key] ??
    RECOVERY_LABEL_ALIASES[fieldPath] ??
    []
  );
}

/**
 * Second-pass targeted recovery for missing/uncertain fields.
 * Does not invent values; only returns candidates supported by OCR text.
 */
export function recoverMissingFields(input: {
  text: string;
  missingFields: string[];
  documentId?: string | null;
  segments?: OcrTextSegment[];
  extractionMethod?: string | null;
}): MissingFieldRecoveryResult {
  const recovered: RecoveredField[] = [];
  const stillMissing: string[] = [];

  for (const fieldPath of input.missingFields) {
    const labels = labelsForField(fieldPath);
    if (labels.length === 0 || !input.text.trim()) {
      stillMissing.push(fieldPath);
      recovered.push({
        fieldPath,
        value: null,
        status: "missing",
        source: null,
        candidates: [],
        recoverySource: "none",
        warnings: ["No recovery aliases configured for this field."],
      });
      continue;
    }

    const key = fieldPath.replace(/^invoice\.|^packing\.|^transport\./, "");
    const result = recognizeLabeledField({
      text: input.text,
      labels,
      documentId: input.documentId,
      segments: input.segments,
      extractionMethod: input.extractionMethod ?? "local_ocr",
      validate: FIELD_VALIDATORS[key],
    });

    if (result.value) {
      recovered.push({
        fieldPath,
        value: result.value,
        status:
          result.status === "extracted" ? "needs_review" : result.status,
        source: result.source,
        candidates: result.candidates,
        recoverySource: "alternate_labels",
        warnings: [
          ...result.warnings,
          "Recovered via second-pass alternate label search.",
        ],
      });
    } else {
      stillMissing.push(fieldPath);
      recovered.push({
        fieldPath,
        value: null,
        status: "missing",
        source: null,
        candidates: result.candidates,
        recoverySource: "alternate_labels",
        warnings: result.warnings,
      });
    }
  }

  return { recovered, stillMissing };
}

/** Apply unambiguous recovered values onto a mutable string-field bag. */
export function applyRecoveredStringFields(
  target: Record<string, string | null>,
  recovered: RecoveredField[],
  fieldKeyMap: Record<string, string>,
): string[] {
  const applied: string[] = [];
  for (const item of recovered) {
    if (!item.value || item.status === "ambiguous") continue;
    const key = fieldKeyMap[item.fieldPath] ?? item.fieldPath;
    if (!(key in target)) continue;
    if (target[key]) continue;
    target[key] = item.value;
    applied.push(item.fieldPath);
  }
  return applied;
}
