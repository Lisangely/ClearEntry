import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractInvoiceFromPdfText } from "../parsers/pdf-invoice";
import { extractTransportFromText } from "../parsers/transport-document";
import { scoreFields } from "./score-extraction";

const fixturesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
);

function load(name: string) {
  return {
    ocr: fs.readFileSync(path.join(fixturesDir, `${name}.ocr.txt`), "utf8"),
    golden: JSON.parse(
      fs.readFileSync(path.join(fixturesDir, `${name}.golden.json`), "utf8"),
    ) as { fields: Record<string, string | number | null> },
  };
}

const inv = load("invoice-alt-labels");
const invAfter = extractInvoiceFromPdfText(inv.ocr);
const invActual = {
  invoiceNumber: invAfter.invoice.invoiceNumber,
  invoiceDate: invAfter.invoice.invoiceDate,
  supplier: invAfter.invoice.supplier,
  consignee: invAfter.invoice.consignee,
  currency: invAfter.invoice.currency,
  countryOfOrigin: invAfter.invoice.countryOfOrigin,
  invoiceTotal: invAfter.invoice.invoiceTotal,
  purchaseOrderReference: invAfter.invoice.purchaseOrderReference,
};
const invBefore = scoreFields({
  expected: inv.golden.fields,
  actual: {
    invoiceNumber: /Invoice Number\s*:\s*([^\n]+)/i.exec(inv.ocr)?.[1] ?? null,
    invoiceDate: /Invoice Date\s*:\s*([^\n]+)/i.exec(inv.ocr)?.[1] ?? null,
    supplier: /Supplier\s*:\s*([^\n]+)/i.exec(inv.ocr)?.[1] ?? null,
    consignee: /Consignee\s*:\s*([^\n]+)/i.exec(inv.ocr)?.[1] ?? null,
    currency: /Currency\s*:\s*([^\n]+)/i.exec(inv.ocr)?.[1] ?? null,
    countryOfOrigin:
      /Country of Origin\s*:\s*([^\n]+)/i.exec(inv.ocr)?.[1] ?? null,
    invoiceTotal: /Invoice Total\s*:\s*([^\n]+)/i.exec(inv.ocr)?.[1] ?? null,
    purchaseOrderReference:
      /Purchase Order\s*:\s*([^\n]+)/i.exec(inv.ocr)?.[1] ?? null,
  },
});
const invScore = scoreFields({ expected: inv.golden.fields, actual: invActual });

const awb = load("awb-below-label");
const awbAfter = extractTransportFromText(awb.ocr, "air_waybill");
const awbActual = {
  documentNumber: awbAfter.transport.documentNumber,
  shipper: awbAfter.transport.shipper,
  consignee: awbAfter.transport.consignee,
  portOfLoading: awbAfter.transport.portOfLoading,
  portOfDischarge: awbAfter.transport.portOfDischarge,
  flightNumber: awbAfter.transport.flightNumber,
};
const awbBefore = scoreFields({
  expected: awb.golden.fields,
  actual: {
    documentNumber: /HAWB No\s*:\s*([^\n]+)/i.exec(awb.ocr)?.[1] ?? null,
    shipper: /Shipper\s*:\s*([^\n]+)/i.exec(awb.ocr)?.[1] ?? null,
    consignee: /Consignee\s*:\s*([^\n]+)/i.exec(awb.ocr)?.[1] ?? null,
    portOfLoading:
      /Airport of Departure\s*:\s*([^\n]+)/i.exec(awb.ocr)?.[1] ?? null,
    portOfDischarge:
      /Airport of Destination\s*:\s*([^\n]+)/i.exec(awb.ocr)?.[1] ?? null,
    flightNumber: /Flight Number\s*:\s*([^\n]+)/i.exec(awb.ocr)?.[1] ?? null,
  },
});
const awbScore = scoreFields({ expected: awb.golden.fields, actual: awbActual });

console.log(
  JSON.stringify(
    {
      invoiceAltLabels: {
        before: {
          recall: invBefore.fieldRecall,
          hits: invBefore.hits,
          expected: invBefore.expectedCount,
        },
        after: {
          recall: invScore.fieldRecall,
          hits: invScore.hits,
          expected: invScore.expectedCount,
          fields: invScore.fields,
        },
        lineCount: invAfter.invoice.lines.length,
      },
      awbBelowLabel: {
        before: {
          recall: awbBefore.fieldRecall,
          hits: awbBefore.hits,
          expected: awbBefore.expectedCount,
        },
        after: {
          recall: awbScore.fieldRecall,
          hits: awbScore.hits,
          expected: awbScore.expectedCount,
          fields: awbScore.fields,
        },
      },
    },
    null,
    2,
  ),
);
