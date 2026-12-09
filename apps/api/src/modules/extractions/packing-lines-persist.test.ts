import { describe, expect, it } from "vitest";
import { withPackingLinesSafe } from "./extraction-jobs.helpers";

describe("packing line persistence", () => {
  it("preserves country of origin and Ext.Bid line totals on save/normalize", () => {
    const lines = withPackingLinesSafe([
      {
        lineKey: "line-1",
        sku: null,
        description: "AC ADAPTER",
        productName: "AC ADAPTER",
        quantity: 1,
        unitOfMeasure: null,
        unitPrice: null,
        lineTotal: 12,
        countryOfOrigin: "CN",
        documentHtsCode: "9019.10.2035",
        fdaReference: null,
        selected: true,
      },
    ]);

    expect(lines[0]?.countryOfOrigin).toBe("CN");
    expect(lines[0]?.lineTotal).toBe(12);
    expect(lines[0]?.documentHtsCode).toBe("9019.10.2035");
  });

  it("resolveExtractedLineAmounts keeps Ext.Bid and derives unit price", async () => {
    const { resolveExtractedLineAmounts } = await import("@clearentry/shared");
    expect(
      resolveExtractedLineAmounts({
        quantity: 5,
        unitPrice: null,
        lineTotal: 1350,
      }),
    ).toEqual({ quantity: 5, unitPrice: 270, lineTotal: 1350 });
    expect(
      resolveExtractedLineAmounts({
        quantity: null,
        unitPrice: null,
        lineTotal: 1350,
      }),
    ).toEqual({ quantity: null, unitPrice: null, lineTotal: 1350 });
  });

  it("keeps Ext.Bid when unit price is absent (customs schedule)", () => {
    const lines = withPackingLinesSafe([
      {
        lineKey: "line-2",
        sku: null,
        description: "HARD DRIVE",
        productName: "HARD DRIVE",
        quantity: 5,
        unitOfMeasure: null,
        unitPrice: null,
        lineTotal: 1350,
        countryOfOrigin: "PH",
        documentHtsCode: "8471.70.4065",
        selected: true,
      },
    ]);
    expect(lines[0]?.quantity).toBe(5);
    expect(lines[0]?.unitPrice).toBeNull();
    expect(lines[0]?.lineTotal).toBe(1350);
  });
});
