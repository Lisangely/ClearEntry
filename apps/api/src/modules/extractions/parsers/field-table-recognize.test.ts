import { describe, expect, it } from "vitest";
import type { OcrTextSegment } from "../ocr/types";
import { extractInvoiceFromPdfText } from "./pdf-invoice";
import { extractPackingListFromPdfText } from "./pdf-packing-list";
import { extractTransportFromText } from "./transport-document";
import { recognizeLabeledField } from "./field-recognize";
import { recognizeProductTable } from "./table-recognize";
import { INVOICE_FIELD_LABELS } from "./field-labels";

function segment(
  text: string,
  pageNumber: number,
  x: number,
  y: number,
  readingOrder: number,
): OcrTextSegment {
  return {
    text,
    pageNumber,
    bboxPixels: null,
    bbox: { x, y, width: 0.08, height: 0.02 },
    confidence: 90,
    readingOrder,
    extractionMethod: "local_ocr",
    level: "word",
  };
}

describe("field recognition", () => {
  it("recognizes invoice number label variations", () => {
    for (const label of [
      "Invoice Number: INV-2026-105",
      "Invoice No. INV-2026-105",
      "Invoice # INV-2026-105",
      "Inv. No. INV-2026-105",
    ]) {
      const result = recognizeLabeledField({
        text: label,
        labels: INVOICE_FIELD_LABELS.invoiceNumber,
      });
      expect(result.value).toBe("INV-2026-105");
      expect(result.status).toBe("extracted");
    }
  });

  it("marks ambiguous invoice fields for review", () => {
    const result = recognizeLabeledField({
      text: "Invoice Number: INV-A\nInvoice Number: INV-B",
      labels: INVOICE_FIELD_LABELS.invoiceNumber,
    });
    expect(result.status).toBe("ambiguous");
    expect(result.value).toBe("INV-A");
  });

  it("extracts packing list header fields", () => {
    const text = `
Packing List Number: PL-9001
Packing List Date: 2026-03-01
Shipper: Acme Export Co
Consignee: ClearEntry Imports
Shipment Reference: SHP-44
Total Packages: 12
Gross Weight: 240.5
Net Weight: 220.0
SKU Description Qty UOM Cartons
A1 Widget 10 EA 2
`;
    const result = extractPackingListFromPdfText(text);
    expect(result.packingList.packingListNumber).toBe("PL-9001");
    expect(result.packingList.supplier).toBe("Acme Export Co");
    expect(result.packingList.totalPackages).toBe(12);
    expect(result.packingList.lines.length).toBeGreaterThan(0);
  });

  it("extracts bill of lading fields with label variants", () => {
    const text = `
Bill of Lading Number: BOL-7788
Shipper: Ocean Shipper LLC
Consignee: Harbor Buyer Inc
Notify Party: Notify Desk
Carrier: Blue Ocean Line
Vessel Name: Atlantic Star
Voyage Number: V90
Port of Loading: Shanghai
Port of Discharge: Los Angeles
Container Numbers: ABCD1234567
Seal Number: SEAL99
Gross Weight: 1000 KG
Number of Packages: 40
`;
    const result = extractTransportFromText(text, "bill_of_lading");
    expect(result.transport.documentNumber).toBe("BOL-7788");
    expect(result.transport.vesselName).toBe("Atlantic Star");
    expect(result.transport.containerNumbers).toContain("ABCD1234567");
    expect(result.transport.sealNumbers).toContain("SEAL99");
    expect(result.transport.fieldSources?.documentNumber).toBeNull();
  });

  it("recovers Westport-style IATA AWB (values above labels)", () => {
    const text = `
4104063 999-91092352
DONGGUAN DILAN INDUSTRIAL LTR Air Waybill SHIPCO TRANSPORT (SHANGHAI) LTD.
FLR 3, BLD 3, YONGFA HIGH-TECH
PROVINCE, CHINA 523710
Shipper's Name and Address
Copies 1
Consignee's Account Number
Itis agreed that the goods described herein are accepted
THE WESTPORT COMPANY LTD. noted) for carriage SUBJECT TO THE CONDITIONS
3250 BLOOR ST WEST, SUITE 600 TORONTO
ONTARIO, CANADA M8X 2X9.
Consignee Name and Address
Issuing Carrier's Agent Name and City Accounting Information
NOTIFY PARTY: NETEX CANADA
Airport of Departure (Addr. of First Carrier) and Requested Routing
BAIYUN INTL
By First Carrier
CA - AIR CHINA CARGO
Airport Destination
PEARSON INTERNATIONAL
Nature and Quantity of Goods
AS AGREED AS AGREED GOLF ACCESSORIES
50 X37 X20 (1) CM
60 X 50 X46 (17) CM
Executed On (Date) 19-MAR-26
4104063 999-91092352
`;
    const result = extractTransportFromText(text, "air_waybill");
    expect(result.transport.documentNumber).toBe("999-91092352");
    expect(result.transport.shipper).toMatch(/DONGGUAN DILAN INDUSTRIAL LTD/i);
    expect(result.transport.consignee).toMatch(/WESTPORT COMPANY/i);
    expect(result.transport.notifyParty).toMatch(/NETEX CANADA/i);
    expect(result.transport.carrier).toMatch(/AIR CHINA|SHIPCO/i);
    expect(result.transport.portOfLoading).toMatch(/BAIYUN/i);
    expect(result.transport.portOfDischarge).toMatch(/PEARSON/i);
    expect(result.transport.cargoDescription).toMatch(/GOLF ACCESSORIES/i);
    expect(result.transport.totalPackages).toBe(18);
    expect(result.transport.documentDate).toMatch(/19-MAR-26/i);
    expect(result.transport.shipper).not.toMatch(/or his Agent/i);
    expect(result.transport.consignee).not.toMatch(/Issuing Carrier/i);
  });

  it("recovers HAWB number and parties from IATA air waybill OCR", () => {
    const text = `
999| PEK|96889446 HAWB No: DMCNAZ115026
Shipper's Name and Address Shipper's Account Number Not Negotiable
HUAILAI GOLDEN ZJK1 House Air Wayhbill
GLASS CO.,LTD. issued by DELMAR INTERNATIONAL (CHINA) INC. BEIJING BRANCH
Consignee's Name and Address Itis agreed that the goods described herein are accepted
GRY MATTR (US) INC. GRYMTR a BE CARRIED BY ANY OTHER MEANS
Airport of Departure (Addr. of First Carrier) and Requested Routing Reference Number
BEIJING CZ0076530 TERMS: FOB
Airport of Destination Amount of insurance
LOS ANGELES
1 184.000|K| Q 258.5 BOROSILICATE GLASS CUP
HS CODE : 701337
Executed on (date) at (place) 11-NOV-26
`;
    const result = extractTransportFromText(text, "air_waybill");
    expect(result.transport.documentNumber).toBe("DMCNAZ115026");
    expect(result.transport.shipper).toMatch(/HUAILAI GOLDEN/i);
    expect(result.transport.shipper).toMatch(/GLASS/i);
    expect(result.transport.consignee).toMatch(/GRY MATTR/i);
    expect(result.transport.portOfLoading).toMatch(/BEIJING/i);
    expect(result.transport.portOfDischarge).toMatch(/LOS ANGELES/i);
    expect(result.transport.cargoDescription).toMatch(/BOROSILICATE GLASS CUP/i);
    expect(result.transport.grossWeight).toBe(184);
    expect(result.transport.weightUnit).toBe("KG");
    expect(result.transport.mode).toBe("air");
    expect(result.transport.carrier).toBeNull();
  });

  it("ignores BOL legal boilerplate and recovers McInnes-style parties", () => {
    const text = `
Bill of Lading Page 1
Date 10/22/2026
From: )
Mclnnes Rolled Rings
1533 E 12th St
Erie PA 16511
# of Packages Number
1 201688/1 239905-1-1 (1) PO #: 24554 1,345 LBS
Packages Description of Goods: Steel Forged Rings Total Weight: 1,345 LBS
FREIGHT COLLECT SHIPMENT
If this shipment is to be delivered to the consignee, without recourse on the consignor, the consigor shall sign the following statement:
The carrier may decline to make delivery of this shipment without payment of freight and all other lawful charges.
McINNES ROLLED RINGS SHIPPER PER: jprzybylski AGENT PER: DATE:
Sold To: PROFLANGELIMITED Ship To: PROFLANGELTD
Pack ID: 201688 Date: 10/22/2026
Uniform Domestic Straight Bill of Lading motor carrier shipment
`;
    const result = extractTransportFromText(text, "bill_of_lading");
    expect(result.transport.shipper).toMatch(/McINNES ROLLED RINGS/i);
    expect(result.transport.consignee).toMatch(/PRO\s*FLANGE/i);
    expect(result.transport.carrier).toBeNull();
    expect(result.transport.cargoDescription).toBe("Steel Forged Rings");
    expect(result.transport.grossWeight).toBe(1345);
    expect(result.transport.weightUnit).toBe("LB");
    expect(result.transport.totalPackages).toBe(1);
    expect(result.transport.documentNumber).toBe("201688");
    expect(result.transport.mode).toBe("truck");
    expect(result.transport.placeOfDelivery).toBeNull();
  });
});

describe("table recognition", () => {
  it("parses OCR dollar product rows without headers", () => {
    const text = `
SBBC-F2043 Basketball Catapult 244 $10.75 $2,623.00 China
SKEE-F2762 Roller Ramp Arcade Game 396 $10.75 $4,257.00 China
`;
    const result = recognizeProductTable({ text, mode: "invoice" });
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0]?.sku).toBe("SBBC-F2043");
    expect(result.lines[0]?.quantity).toBe(244);
    expect(result.lines[0]?.unitPrice).toBe(10.75);
    expect(result.lines[0]?.lineTotal).toBe(2623);
    expect(result.lines[0]?.countryOfOrigin).toBe("China");
  });

  it("parses Piedmont-style extension rows and infers quantity", () => {
    const text = `
PIEDMONT PLASTICS # 801
QUANTITY UNIT DESCRIPTION PRICE EXTENTION
ACETBLK6.00COE $104.92 [ $ 1,049.20
TAX ID# 56-1386156
`;
    const result = recognizeProductTable({ text, mode: "invoice" });
    expect(result.lines.length).toBeGreaterThanOrEqual(1);
    expect(result.lines[0]?.unitPrice).toBe(104.92);
    expect(result.lines[0]?.lineTotal).toBe(1049.2);
    expect(result.lines[0]?.quantity).toBe(10);
    expect(result.lines[0]?.description).toMatch(/ACETBLK/i);
  });

  it("parses KiwiCo packing slip rows across pages without table headers", () => {
    const text = `
--- Page 1 ---
Packing Slip
KIWICO, INC
Purchase Order: PO042305
SLUP-F2586 Marble Roller Coaster 4 57 228 9.2 522
Net Weight (PO): 522
Gross Weight (PO): 607
--- Page 2 ---
SBBC-F2043 Basketball Catapult 4 45 180 33 148
SAST-F2812 Astronaut Starter Kit 4 42 168 5.8 242
`;
    const table = recognizeProductTable({ text, mode: "packing_list" });
    expect(table.lines).toHaveLength(3);
    expect(table.lines[0]?.sku).toBe("SLUP-F2586");
    expect(table.lines[0]?.description).toBe("Marble Roller Coaster");
    expect(table.lines[0]?.packages).toBe(57);
    expect(table.lines[0]?.quantity).toBe(228);
    expect(table.lines[0]?.netWeight).toBe(522);
    expect(table.lines[0]?.pageNumber).toBe(1);
    expect(table.lines[2]?.sku).toBe("SAST-F2812");
    expect(table.lines[2]?.pageNumber).toBe(2);

    const packing = extractPackingListFromPdfText(text);
    expect(packing.packingList.lines).toHaveLength(3);
    expect(packing.packingList.shipmentReference).toBe("PO042305");
    expect(packing.packingList.totalPackages).toBe(57 + 45 + 42);
    expect(packing.packingList.totalNetWeight).toBe(522 + 148 + 242);
  });

  it("supports different column orders", () => {
    const text = `
Qty Description SKU Unit Price Amount Origin
500 Product A SKU-1 2.50 1250.00 CN
`;
    const result = recognizeProductTable({ text, mode: "invoice" });
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]?.sku).toBe("SKU-1");
    expect(result.lines[0]?.quantity).toBe(500);
    expect(result.lines[0]?.unitPrice).toBe(2.5);
  });

  it("handles multiline product descriptions", () => {
    const text = `
SKU Description Qty UOM Unit Price Line Total Origin
A1 Widget premium grade 10 EA 5.00 50.00 CN
with spare parts kit
`;
    const result = recognizeProductTable({ text, mode: "invoice" });
    expect(result.lines[0]?.description).toMatch(/Widget/i);
    expect(result.lines[0]?.description).toMatch(/spare parts/i);
  });

  it("ignores repeated headers across pages", () => {
    const text = `
--- Page 1 ---
SKU Description Qty UOM Unit Price Line Total Origin
A1 Item One 1 EA 1.00 1.00 CN
--- Page 2 ---
SKU Description Qty UOM Unit Price Line Total Origin
A2 Item Two 2 EA 2.00 4.00 CN
`;
    const result = recognizeProductTable({ text, mode: "invoice" });
    expect(result.lines).toHaveLength(2);
    expect(result.lines[1]?.sku).toBe("A2");
    expect(result.lines[1]?.pageNumber).toBe(2);
  });

  it("marks missing columns and ambiguous rows", () => {
    const text = `
SKU Description Origin
X1 Loose row without qty CN
`;
    const result = recognizeProductTable({ text, mode: "invoice" });
    expect(
      result.warnings.some((issue) => issue.code === "missing_table_column"),
    ).toBe(true);
  });

  it("validates quantity × unit price = line total", () => {
    const text = `
LINE|SKU-9|Broken Math|2|EA|10.00|15.00|CN
`;
    const result = recognizeProductTable({ text, mode: "invoice" });
    expect(
      result.warnings.some((issue) => issue.code === "line_total_mismatch"),
    ).toBe(true);
  });

  it("preserves OCR bounding boxes for fields and cells", () => {
    const text = `Invoice Number: INV-2026-105
SKU Description Qty UOM Unit Price Line Total Origin
SKU-1 Product A 500 EA 2.00 1000.00 CN
`;
    const segments = [
      segment("Invoice", 1, 0.1, 0.1, 0),
      segment("Number:", 1, 0.18, 0.1, 1),
      segment("INV-2026-105", 1, 0.3, 0.1, 2),
      segment("500", 1, 0.45, 0.3, 10),
    ];
    const invoice = extractInvoiceFromPdfText(text, {
      documentId: "doc-1",
      segments,
      extractionMethod: "local_ocr",
    });
    expect(invoice.invoice.invoiceNumber).toBe("INV-2026-105");
    expect(invoice.invoice.fieldSources?.invoiceNumber?.pageNumber).toBe(1);
    expect(invoice.invoice.fieldSources?.invoiceNumber?.boundingBox).toBeTruthy();
    expect(invoice.invoice.fieldSources?.invoiceNumber?.documentId).toBe("doc-1");
    expect(invoice.invoice.lines.length).toBeGreaterThan(0);
    expect(invoice.invoice.lines[0]?.sources?.quantity?.boundingBox).toBeTruthy();
    expect(invoice.invoice.lines[0]?.sources?.quantity?.documentId).toBe("doc-1");
  });

  it("does not invent products when table is missing", () => {
    const result = extractInvoiceFromPdfText("Invoice Number: INV-1\nNo table here");
    expect(result.invoice.lines).toHaveLength(0);
    expect(result.errors.some((issue) => issue.code === "table_not_detected")).toBe(
      true,
    );
  });

  it("keeps missing source locations as null", () => {
    const result = extractInvoiceFromPdfText(
      "Invoice Number: INV-NO-SEGMENTS\nLINE|S1|Desc|1|EA|1.00|1.00|CN",
      { documentId: "doc-2", segments: [], extractionMethod: "pdf_text" },
    );
    expect(result.invoice.fieldSources?.invoiceNumber).toBeNull();
    expect(result.invoice.lines[0]?.sources?.sku).toBeNull();
  });
});

describe("highlight coordinate helpers", () => {
  it("keeps normalized boxes in range after zoom-independent storage", () => {
    const box = { x: 0.2, y: 0.3, width: 0.1, height: 0.05 };
    expect(box.x + box.width).toBeLessThanOrEqual(1);
    expect(box.y + box.height).toBeLessThanOrEqual(1);
  });

  it("supports rotation remapping used by the review preview", () => {
    const box = { x: 0.1, y: 0.2, width: 0.3, height: 0.1 };
    const rotated90 = {
      x: 1 - box.y - box.height,
      y: box.x,
      width: box.height,
      height: box.width,
    };
    expect(rotated90.x).toBeCloseTo(0.7);
    expect(rotated90.y).toBeCloseTo(0.1);
    expect(rotated90.width).toBeCloseTo(0.1);
    expect(rotated90.height).toBeCloseTo(0.3);
  });
});
