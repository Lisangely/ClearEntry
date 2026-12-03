import { useMemo, useState } from "react";
import type {
  DocumentSelection,
  InvoiceAssignableField,
  LineAssignableCell,
} from "@clearentry/shared";
import {
  INVOICE_ASSIGNABLE_FIELDS,
  PACKING_ASSIGNABLE_FIELDS,
  TRANSPORT_ASSIGNABLE_FIELDS,
} from "@clearentry/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type AssignDocumentKind =
  | "commercial_invoice"
  | "packing_list"
  | "customs_product_list"
  | "bill_of_lading"
  | "air_waybill"
  | "transport_document";

const INVOICE_FIELD_LABELS: Record<InvoiceAssignableField, string> = {
  invoiceNumber: "Invoice Number",
  invoiceDate: "Invoice Date",
  supplier: "Supplier",
  consignee: "Buyer / Consignee",
  currency: "Currency",
  countryOfOrigin: "Country of Origin",
  invoiceTotal: "Invoice Total",
  incoterms: "Incoterms",
  purchaseOrderReference: "Purchase Order Reference",
};

const PACKING_FIELD_LABELS: Record<
  (typeof PACKING_ASSIGNABLE_FIELDS)[number],
  string
> = {
  packingListNumber: "Packing List Number",
  packingListDate: "Packing List Date",
  supplier: "Shipper / Supplier",
  consignee: "Consignee",
  shipmentReference: "Shipment Reference",
  countryOfOrigin: "Country of Origin",
  totalPackages: "Total Packages",
  totalGrossWeight: "Gross Weight",
  totalNetWeight: "Net Weight",
  weightUnit: "Weight Unit",
};

const TRANSPORT_FIELD_LABELS: Record<
  (typeof TRANSPORT_ASSIGNABLE_FIELDS)[number],
  string
> = {
  documentNumber: "Document Number",
  documentDate: "Document Date",
  shipper: "Shipper",
  consignee: "Consignee",
  notifyParty: "Notify Party",
  carrier: "Carrier",
  vesselName: "Vessel",
  voyageNumber: "Voyage Number",
  flightNumber: "Flight Number",
  portOfLoading: "Port of Loading",
  portOfDischarge: "Port of Discharge",
  placeOfDelivery: "Place of Delivery",
  grossWeight: "Gross Weight",
  totalPackages: "Number of Packages",
  cargoDescription: "Cargo Description",
};

const LINE_CELL_LABELS: Record<LineAssignableCell, string> = {
  sku: "SKU",
  description: "Description",
  quantity: "Quantity",
  unitOfMeasure: "Unit of Measure",
  unitPrice: "Unit Price",
  lineTotal: "Line Total",
  countryOfOrigin: "Country of Origin",
  packages: "Packages / Cartons",
  grossWeight: "Gross Weight",
  netWeight: "Net Weight",
};

const INVOICE_LINE_CELLS: LineAssignableCell[] = [
  "sku",
  "description",
  "quantity",
  "unitOfMeasure",
  "unitPrice",
  "lineTotal",
  "countryOfOrigin",
];

const PACKING_LINE_CELLS: LineAssignableCell[] = [
  "sku",
  "description",
  "quantity",
  "unitOfMeasure",
  "packages",
  "grossWeight",
  "netWeight",
  "countryOfOrigin",
];

export interface AssignTargetOption {
  fieldPath: string;
  label: string;
  lineItemId?: string;
}

interface AssignSelectedValuePanelProps {
  selection: DocumentSelection;
  documentKind?: AssignDocumentKind;
  lineOptions?: Array<{ lineKey: string; label: string }>;
  preferredFieldPath?: string | null;
  busy?: boolean;
  onConfirm: (input: {
    fieldPath: string;
    lineItemId?: string;
    correctedValue: string;
  }) => void | Promise<void>;
  onCancel: () => void;
  onReadRegion?: () => void | Promise<void>;
  canReadRegion?: boolean;
}

function headerFieldsForKind(kind: AssignDocumentKind): AssignTargetOption[] {
  if (kind === "packing_list" || kind === "customs_product_list") {
    return PACKING_ASSIGNABLE_FIELDS.map((field) => ({
      fieldPath: field,
      label: PACKING_FIELD_LABELS[field],
    }));
  }
  if (
    kind === "bill_of_lading" ||
    kind === "air_waybill" ||
    kind === "transport_document"
  ) {
    return TRANSPORT_ASSIGNABLE_FIELDS.map((field) => ({
      fieldPath: field,
      label: TRANSPORT_FIELD_LABELS[field],
    }));
  }
  return INVOICE_ASSIGNABLE_FIELDS.map((field) => ({
    fieldPath: field,
    label: INVOICE_FIELD_LABELS[field],
  }));
}

function lineCellsForKind(kind: AssignDocumentKind): LineAssignableCell[] {
  if (kind === "packing_list" || kind === "customs_product_list") {
    return PACKING_LINE_CELLS;
  }
  if (
    kind === "bill_of_lading" ||
    kind === "air_waybill" ||
    kind === "transport_document"
  ) {
    return [];
  }
  return INVOICE_LINE_CELLS;
}

export function AssignSelectedValuePanel({
  selection,
  documentKind = "commercial_invoice",
  lineOptions = [],
  preferredFieldPath = null,
  busy = false,
  onConfirm,
  onCancel,
  onReadRegion,
  canReadRegion = false,
}: AssignSelectedValuePanelProps) {
  const options = useMemo<AssignTargetOption[]>(() => {
    const header = headerFieldsForKind(documentKind);
    const cells = lineCellsForKind(documentKind);
    const lineTargets = lineOptions.flatMap((line) =>
      cells.map((cell) => ({
        fieldPath: `lines.${line.lineKey}.${cell}`,
        label: `${line.label} · ${LINE_CELL_LABELS[cell]}`,
        lineItemId: line.lineKey,
      })),
    );
    return [...header, ...lineTargets];
  }, [documentKind, lineOptions]);

  const initial =
    preferredFieldPath &&
    options.some((option) => option.fieldPath === preferredFieldPath)
      ? preferredFieldPath
      : (options[0]?.fieldPath ?? "invoiceNumber");

  const [fieldPath, setFieldPath] = useState(initial);
  const [value, setValue] = useState(selection.text);

  const selectedOption = options.find((option) => option.fieldPath === fieldPath);

  return (
    <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-foreground">
            Assign Selected Value
          </p>
          <p className="text-xs text-muted-foreground">
            Page {selection.pageNumber} · {selection.method.replaceAll("_", " ")}
          </p>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="selected-text">Selected text</Label>
        <Input
          id="selected-text"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="assign-field">Destination field</Label>
        <select
          id="assign-field"
          className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          value={fieldPath}
          onChange={(event) => setFieldPath(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.fieldPath} value={option.fieldPath}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={busy || !value.trim()}
          onClick={() =>
            void onConfirm({
              fieldPath,
              lineItemId: selectedOption?.lineItemId,
              correctedValue: value.trim(),
            })
          }
        >
          Confirm Assignment
        </Button>
        {canReadRegion && onReadRegion ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void onReadRegion()}
          >
            Read Selected Region
          </Button>
        ) : null}
      </div>
    </div>
  );
}
