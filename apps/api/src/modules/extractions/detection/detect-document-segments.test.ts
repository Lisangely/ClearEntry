import { describe, expect, it } from "vitest";
import {
  detectDocumentSegments,
  segmentFilename,
} from "./detect-document-segments";

describe("detectDocumentSegments", () => {
  it("splits contiguous invoice + BOL pages", () => {
    const plan = detectDocumentSegments([
      {
        pageNumber: 1,
        text: "COMMERCIAL INVOICE Invoice Number INV-1 Unit Price Line Total",
      },
      {
        pageNumber: 2,
        text: "Invoice Total USD 1000 continuation of commercial invoice items",
      },
      {
        pageNumber: 3,
        text: "BILL OF LADING Port of Loading Shanghai Port of Discharge LA B/L",
      },
      {
        pageNumber: 4,
        text: "Shipper Per Agent Freight Collect Bill of Lading terms",
      },
    ]);

    expect(plan.shouldSplit).toBe(true);
    expect(plan.segments).toHaveLength(2);
    expect(plan.segments[0]).toMatchObject({
      documentType: "commercial_invoice",
      startPage: 1,
      endPage: 2,
    });
    expect(plan.segments[1]).toMatchObject({
      documentType: "bill_of_lading",
      startPage: 3,
      endPage: 4,
    });
  });

  it("does not split a single-type multi-page BOL", () => {
    const plan = detectDocumentSegments([
      {
        pageNumber: 1,
        text: "Bill of Lading Port of Loading Freight Collect",
      },
      {
        pageNumber: 2,
        text: "Bill of Lading continuation Shipper Per",
      },
    ]);
    expect(plan.shouldSplit).toBe(false);
    expect(plan.segments).toHaveLength(0);
  });

  it("builds stable split filenames", () => {
    expect(
      segmentFilename("Shark marins customs docs.pdf", {
        documentType: "commercial_invoice",
        startPage: 1,
        endPage: 2,
        pageNumbers: [1, 2],
        score: 4,
      }),
    ).toBe("Shark marins customs docs__commercial-invoice__p1-2.pdf");
  });

  it("splits Shark-style cover + BOL + commercial page packet", () => {
    const plan = detectDocumentSegments([
      {
        pageNumber: 1,
        text: "PAPS SHIPMENT PORT OF ARRIVAL FIRMS CODE # OF PAGES (inc. cover): 4 FAX#",
      },
      {
        pageNumber: 2,
        text: "Bill of Lading ORIGIN SHARK MARINS DEST Ensinger Port of Loading Freight Collect",
      },
      {
        pageNumber: 3,
        text: "Bill of Lading Non Negotiable Shipper Per B/L continuation",
      },
      {
        pageNumber: 4,
        text: "QUANTITY UNIT DESCRIPTION PRICE EXTENTION TAX ID# 56-1386156 SOLD TO ENSINGER",
      },
    ]);
    expect(plan.shouldSplit).toBe(true);
    expect(plan.segments[0]?.documentType).toBe("bill_of_lading");
    expect(plan.segments[0]?.pageNumbers).toEqual([1, 2, 3]);
    expect(plan.segments[1]?.documentType).toBe("commercial_invoice");
    expect(plan.segments[1]?.pageNumbers).toEqual([4]);
  });
});
