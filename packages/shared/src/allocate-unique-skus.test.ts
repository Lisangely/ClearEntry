import { describe, expect, it } from "vitest";
import { allocateUniqueSkus } from "./products";

describe("allocateUniqueSkus", () => {
  it("keeps the first SKU and suffixes later duplicates", () => {
    expect(allocateUniqueSkus(["casecn2", "Jset057", "casecn2", "casecn2"])).toEqual([
      "casecn2",
      "Jset057",
      "casecn2#2",
      "casecn2#3",
    ]);
  });

  it("avoids SKUs already reserved on the shipment", () => {
    expect(
      allocateUniqueSkus(["casecn2", "casecn2"], ["casecn2", "CASECN2#2"]),
    ).toEqual(["casecn2#3", "casecn2#4"]);
  });
});
