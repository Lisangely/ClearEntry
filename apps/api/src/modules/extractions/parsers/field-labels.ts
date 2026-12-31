export const INVOICE_FIELD_LABELS = {
  invoiceNumber: [
    "Invoice Number",
    "Invoice No\\.",
    "Invoice No",
    "Invoice #",
    "Inv\\. No\\.",
    "Inv No",
    "Inv #",
    "Invoice Num",
    "Commercial Invoice Number",
    "Commercial Invoice No",
    "Invoice Reference",
    "Reference Number",
    "Reference Num",
    "Refererence Num",
    "Ref Number",
    "Ref No",
  ],
  invoiceDate: [
    "Invoice Date",
    "Date of Invoice",
    "Issue Date",
    "Date of Issue",
    "Inv Date",
    "Dated",
    "Date",
  ],
  supplier: [
    "Supplier",
    "Seller",
    "Vendor",
    "Sold By",
    "Exporter",
    "Manufacturer",
  ],
  consignee: [
    "Consignee",
    "Cosignee",
    "Buyer",
    "Importer",
    "Bill To",
    "Sold To",
    "Customer",
  ],
  shipTo: ["Ship To", "Deliver To", "Delivery To"],
  currency: ["Currency", "Curr Code", "Curr", "Currency Code", "CCY"],
  countryOfOrigin: [
    "Country of Origin",
    "Origin Country",
    "Made In",
    "C/?O",
    "COO",
    "Country Origin",
  ],
  invoiceTotal: [
    "Invoice Total",
    "Total Invoice Amount",
    "Grand Total",
    "Total Amount",
    "Amount Due",
    "Total Due",
    "Net Total",
    "Amount Payable",
  ],
  incoterms: ["Incoterms", "Incoterm", "Terms of Delivery", "Delivery Terms"],
  purchaseOrderReference: [
    "Purchase Order",
    "PO Number",
    "PO No",
    "PO #",
    "P\\.O\\. Number",
    "Customer PO",
    "Customer Order",
    "Order Number",
  ],
} as const;

export const PACKING_FIELD_LABELS = {
  packingListNumber: [
    "Packing List Number",
    "Packing List No",
    "Packing List #",
    "PL Number",
    "PL No",
  ],
  packingListDate: ["Packing List Date", "PL Date", "Date"],
  shipper: ["Shipper", "Supplier", "Seller", "Exporter", "From"],
  consignee: ["Consignee", "Buyer", "Ship To", "Sold To"],
  shipmentReference: [
    "Shipment Reference",
    "Shipment Ref",
    "Reference",
    "Ref No",
    "Booking Number",
    "Purchase Order",
    "PO Number",
    "PO #",
    "PO",
  ],
  totalPackages: [
    "Total Packages",
    "Total Pkgs",
    "Packages",
    "No of Packages",
    "Number of Packages",
  ],
  totalCartons: ["Total Cartons", "Carton Count", "Cartons", "No of Cartons"],
  totalGrossWeight: [
    "Total Gross Weight",
    "Gross Weight (PO)",
    "Gross Weight",
    "G\\.W\\.",
    "GW",
  ],
  totalNetWeight: [
    "Total Net Weight",
    "Net Weight (PO)",
    "Net Weight",
    "N\\.W\\.",
    "NW",
  ],
} as const;

export const TRANSPORT_FIELD_LABELS = {
  documentNumberBol: [
    "Bill of Lading Number",
    "B/L Number",
    "BL Number",
    "B/L No",
    "BL No",
    "Bill of Lading No",
    "Document Number",
    "Document No",
  ],
  documentNumberAwb: [
    "HAWB Number",
    "HAWB No",
    "HAWB",
    "MAWB Number",
    "MAWB No",
    "Air Waybill Number",
    "AWB Number",
    "AWB No",
    "Air Waybill No",
    "Document Number",
    "Document No",
  ],
  documentDate: [
    "Document Date",
    "Date of Issue",
    "Executed on",
    "BL Date",
    "AWB Date",
    "Date",
  ],
  shipper: ["Shipper's Name and Address", "Shipper Name", "Shipper", "Exporter", "From"],
  consignee: [
    "Consignee's Name and Address",
    "Consignee Name",
    "Consignee",
    "Ship To",
    "Sold To",
  ],
  notifyParty: ["Notify Party", "Notify"],
  carrier: ["Shipping Line", "Airline", "Issuing Carrier", "Carrier Name", "Carrier"],
  vesselName: ["Vessel Name", "Vessel", "Ship Name"],
  voyageNumber: ["Voyage Number", "Voyage No", "Voyage"],
  flightNumber: ["Flight Number", "Flight No", "Flight"],
  portOfLoading: [
    "Airport of Departure",
    "Airport of Origin",
    "Port of Loading",
    "Place of Receipt",
    "POL",
  ],
  portOfDischarge: [
    "Airport of Destination",
    "Port of Discharge",
    "Port of Destination",
    "POD",
  ],
  placeOfDelivery: ["Place of Delivery", "Final Destination"],
  sealNumbers: ["Seal Numbers", "Seal Number", "Seals", "Seal"],
  grossWeight: ["Gross Weight", "Total Gross Weight", "Gross Wt"],
  totalPackages: [
    "Total Packages",
    "Number of Packages",
    "No of Packages",
    "Packages",
  ],
  weightUnit: ["Weight Unit", "Unit"],
  cargoDescription: [
    "Cargo Description",
    "Description of Goods",
    "Goods Description",
  ],
} as const;

export const TABLE_HEADER_ALIASES: Record<string, string[]> = {
  sku: [
    "crate code",
    "crate",
    "sku",
    "item code",
    "item no",
    "item #",
    "part number",
    "part no",
    "part",
    "ref",
    "article",
    "product code",
    "item",
  ],
  commoditySpecification: [
    "specification of commodities",
    "commodity specification",
    "spec of commodities",
    "marks and numbers",
  ],
  description: [
    "product description",
    "description of goods",
    "item description",
    "goods description",
    "description",
    "product",
    "desc",
    "goods",
    "commodity",
    "details",
  ],
  productName: [
    "product name",
    "item name",
    "goods name",
    "trade name",
    "commercial name",
    "name",
  ],
  unitWeight: [
    "unit weight",
    "weight per unit",
    "weight/unit",
    "unit wt",
    "net weight each",
  ],
  documentHtsCode: [
    "hs tariff classification",
    "hs tariff",
    "tariff classification",
    "tariff code",
    "tariff",
    "regular hts code",
    "regular hts",
    "hts code",
    "hts",
    "hs code",
  ],
  chapter98HtsCode: [
    "chapter 98 hts code",
    "chapter 98 hts",
    "chapter 98",
    "returned goods hts",
    "special hts",
    "9801 hts",
  ],
  fdaReference: ["fda#", "fda #", "fda number", "fda no", "fda"],
  sectionLabel: ["section", "period", "month"],
  quantity: [
    "total units shipped",
    "units shipped",
    "total units",
    "rcvd. qty.",
    "rcvd qty",
    "rcvd. qty",
    "received qty",
    "received quantity",
    "qty",
    "quantity",
    "qnty",
    "pcs",
    "pieces",
  ],
  // Prefer "unit of measure" over bare "unit"; avoid matching "unit weight/price".
  unitOfMeasure: ["unit of measure", "uom", "um", "measure"],
  unitPrice: ["unit price", "unit cost", "price", "rate"],
  // Prefer "line total" / "extension" over bare "total" (packing "Total Weight").
  lineTotal: [
    "line total",
    "ext. bid us$$",
    "ext. bid us$",
    "ext bid us$$",
    "ext. bid",
    "ext bid",
    "ext price",
    "extended",
    "extension",
    "extention",
    "amount",
  ],
  countryOfOrigin: ["origin", "coo", "country", "c/o", "country of origin"],
  packages: [
    "total carton count shipped",
    "total carton count",
    "carton count",
    "cartons shipped",
    "cartons",
    "pkgs",
    "packages",
    "ctn",
    "carton",
  ],
  grossWeight: [
    "total weight",
    "product weight per carton",
    "gross weight",
    "g.w",
    "gw",
    "gross wt",
  ],
  netWeight: ["net weight", "n.w", "nw", "net wt"],
  dimensions: ["dimensions", "dim", "size", "measurement"],
  packageReferences: ["package", "pkg ref", "carton no", "marks"],
};

export function normalizeHeaderToken(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9/#.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Split compound packing headers like "QTY. Product" / "RCVD. QTY. Product"
 * so quantity and description map to separate columns.
 */
export function expandCompoundHeaderCell(header: string): string[] {
  const trimmed = header.trim();
  if (!trimmed) return [];
  const qtyProduct = trimmed.match(
    /^(?:RCVD\.?\s*)?(QTY\.?|QUANTITY)\s+(Product(?:\s+Description)?|Description|Goods)$/i,
  );
  if (qtyProduct) {
    return [qtyProduct[1]!, qtyProduct[2]!];
  }
  return [trimmed];
}

export function mapHeaderToColumn(header: string): string | null {
  const normalized = normalizeHeaderToken(header);
  // Packing "Units Per Carton" is not a ClearEntry line column.
  if (/^units?\s+per\s+carton/.test(normalized)) {
    return null;
  }
  // "qty product" / "rcvd qty product" must not resolve to description via "product".
  if (/^(?:rcvd\.?\s*)?qty\.?\s+product/.test(normalized)) {
    return "quantity";
  }
  // Prefer longest exact alias match so "unit price" wins over shorter tokens.
  let best: { column: string; length: number } | null = null;
  for (const [column, aliases] of Object.entries(TABLE_HEADER_ALIASES)) {
    for (const alias of aliases) {
      if (normalized === alias || normalized.includes(alias)) {
        if (!best || alias.length > best.length) {
          best = { column, length: alias.length };
        }
      }
    }
  }
  return best?.column ?? null;
}
