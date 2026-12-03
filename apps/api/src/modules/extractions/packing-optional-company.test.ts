import { describe, expect, it } from "vitest";
import {
  buildPackingListValidation,
  emptyPackingList,
  hasBlockingValidationErrors,
  packingRequiredMissing,
} from "@clearentry/shared";

describe("packing list company fields are optional", () => {
  it("allows approval without supplier or consignee when lines are valid", () => {
    const packingList = {
      ...emptyPackingList(),
      supplier: null,
      consignee: null,
      lines: [
        {
          lineKey: "line-1",
          sku: "HD-1",
          description: "HARD DRIVE",
          quantity: 5,
          unitOfMeasure: "EA",
          unitPrice: null,
          lineTotal: null,
          countryOfOrigin: "PH",
          selected: true,
        },
      ],
    };

    const issues = buildPackingListValidation({ packingList });
    expect(issues.some((issue) => issue.code === "missing_supplier")).toBe(
      true,
    );
    expect(
      issues.find((issue) => issue.code === "missing_supplier")?.severity,
    ).toBe("warning");
    expect(issues.find((issue) => issue.code === "missing_consignee")?.severity).toBe(
      "warning",
    );
    expect(hasBlockingValidationErrors(issues)).toBe(false);
    expect(packingRequiredMissing(packingList)).not.toContain("supplier");
    expect(packingRequiredMissing(packingList)).toEqual([]);
  });
});
