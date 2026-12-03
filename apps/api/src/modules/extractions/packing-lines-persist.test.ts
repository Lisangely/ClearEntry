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
});
