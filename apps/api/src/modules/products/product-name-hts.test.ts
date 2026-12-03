import { describe, expect, it } from "vitest";
import {
  classificationAttributesFromExtractedLine,
  productDescriptionFromExtractedLine,
  productNameFromExtractedLine,
} from "@clearentry/shared";
import { buildHtsSearchQuery } from "../hts/hts-matching";
import { understandProduct } from "../hts/product-understanding";
import { mapHeaderIndexes } from "../extractions/parsers/tabular-invoice";

describe("Product Name + Description preservation", () => {
  it("maps Product Name and Product Description as separate columns", () => {
    const indexes = mapHeaderIndexes([
      "SKU",
      "Product Name",
      "Product Description",
      "Quantity",
      "Unit Price",
      "Country of Origin",
    ]);
    expect(indexes.sku).toBe(0);
    expect(indexes.productName).toBe(1);
    expect(indexes.description).toBe(2);
  });

  it("maps Item Name / Name aliases to productName", () => {
    expect(mapHeaderIndexes(["Item Name", "Description"]).productName).toBe(0);
    expect(mapHeaderIndexes(["Name", "Description"]).productName).toBe(0);
  });

  it("keeps name and description distinct on extracted lines", () => {
    const line = {
      productName: "Astronaut Starter Kit",
      description:
        "Educational space-themed activity kit containing toys and accessories.",
      commoditySpecification: null,
    };
    expect(productNameFromExtractedLine(line)).toBe("Astronaut Starter Kit");
    expect(productDescriptionFromExtractedLine(line)).toMatch(/Educational space/i);
    expect(productDescriptionFromExtractedLine(line)).not.toBe(
      "Astronaut Starter Kit",
    );

    const attrs = classificationAttributesFromExtractedLine(line);
    expect(attrs.productType).toBe("Astronaut Starter Kit");
    expect(attrs.technicalSpecs).toMatch(/Educational space/i);
  });

  it("falls back to product name for description only when description is missing", () => {
    expect(
      productDescriptionFromExtractedLine({
        productName: "Only Name",
        description: null,
      }),
    ).toBe("Only Name");
    expect(
      productNameFromExtractedLine({
        productName: null,
        description: "Only Description",
      }),
    ).toBeNull();
  });

  it("builds HTS query with product name before description", () => {
    const query = buildHtsSearchQuery(
      "Educational space-themed activity kit containing toys and accessories.",
      { material: null },
      { productName: "Astronaut Starter Kit" },
    );
    expect(query.toLowerCase().indexOf("astronaut")).toBeLessThan(
      query.toLowerCase().indexOf("educational"),
    );
    expect(query).toMatch(/Astronaut Starter Kit/);
    expect(query).toMatch(/Educational space/i);
  });

  it("interprets combined name+description without treating starter as motor", () => {
    const understanding = understandProduct({
      description:
        "Astronaut Starter Kit Educational space-themed activity kit containing toys and accessories.",
      attributes: { productType: "Astronaut Starter Kit" },
    });
    expect(understanding.isKitOrSet).toBe(true);
    expect(understanding.commercialModifiers).toContain("starter");
    expect(understanding.categories).not.toContain("industrial_equipment");
  });
});
