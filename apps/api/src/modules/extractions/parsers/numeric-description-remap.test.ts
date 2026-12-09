import { describe, expect, it } from "vitest";
import {
  recognizeProductTable,
  remapNumericDescriptionToQuantity,
} from "./table-recognize";

describe("remapNumericDescriptionToQuantity", () => {
  it("drops qty-only ghost rows with bare numeric descriptions", () => {
    expect(
      remapNumericDescriptionToQuantity({
        lineKey: "line-1",
        sku: null,
        description: "571",
        quantity: null,
        unitOfMeasure: "EA",
        unitPrice: null,
        lineTotal: null,
        countryOfOrigin: null,
        selected: true,
        reviewStatus: "needs_review",
        pageNumber: 1,
      }),
    ).toBeNull();
  });

  it("moves numeric description into quantity when a product name exists", () => {
    const remapped = remapNumericDescriptionToQuantity({
      lineKey: "line-2",
      sku: null,
      description: "17",
      productName: "MONITOR",
      quantity: null,
      unitOfMeasure: "EA",
      unitPrice: null,
      lineTotal: null,
      countryOfOrigin: "CN",
      selected: true,
      reviewStatus: "needs_review",
      pageNumber: 1,
    });
    expect(remapped?.quantity).toBe(17);
    expect(remapped?.description).toBe("MONITOR");
  });
});

describe("recognizeProductTable numeric description repair", () => {
  it("does not keep bare numbers as packing-list descriptions", () => {
    const text = `
SKU Description Qty UOM
2
571
17
MONITOR ARM 3 EA
`;
    const result = recognizeProductTable({
      text,
      mode: "packing_list",
    });
    expect(
      result.lines.every(
        (line) => !/^\d{1,6}$/.test(line.description?.trim() ?? ""),
      ),
    ).toBe(true);
    const monitor = result.lines.find((line) =>
      /monitor/i.test(line.description ?? ""),
    );
    expect(monitor?.quantity).toBe(3);
  });
});
