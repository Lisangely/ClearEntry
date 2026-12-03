import { describe, expect, it } from "vitest";
import {
  buildProductWebResearchQuery,
  interpretProductWebResearch,
} from "./product-web-research.extract";
import { attributesFromEnrichedProfile } from "./product-web-research.service";
import {
  buildHtsIndexRow,
  rankHtsCandidates,
  type HtsIndexRow,
} from "./hts-matching";
import type { ProductEnrichedProfile } from "@clearentry/shared";

function row(
  code: string,
  description: string,
  level = "tariff_line",
  parent: string | null = null,
): HtsIndexRow {
  return buildHtsIndexRow({
    id: `id-${code}`,
    htsCode: code,
    normalizedCode: code.replace(/\./g, ""),
    parentCode: parent,
    description,
    classificationLevel: level,
    generalRate: "Free",
    specialRate: null,
  });
}

function researchIndex() {
  const rows = [
    row(
      "8511.40.00.00",
      "Starter motors and dual purpose starter-generators",
      "tariff_line",
    ),
    row(
      "9503.00.00",
      "Tricycles, scooters, pedal cars and similar wheeled toys; dolls; other toys",
      "heading",
    ),
    row(
      "9503.00.00.90",
      "Other toys; educational science activity kits for children",
      "tariff_line",
      "9503.00.00",
    ),
    row(
      "3926.90.99.00",
      "Other articles of plastics; protective covers and cases",
      "tariff_line",
    ),
    row(
      "4202.92.00",
      "Trunks, suitcases, vanity cases; cases and similar containers",
      "subheading",
    ),
    row(
      "8302.50.00.00",
      "Hat-racks, hat pegs, brackets and similar fixtures; monitor arms and mounts of base metal",
      "tariff_line",
    ),
    row(
      "9403.90.80",
      "Parts of furniture; desk mounts and supports",
      "tariff_line",
    ),
    row(
      "8528.72.64",
      "Reception apparatus for television; color monitors",
      "tariff_line",
    ),
    row(
      "8471.30.01",
      "Portable automatic data processing machines; tablets",
      "tariff_line",
    ),
  ];
  return {
    rows,
    byNormalized: new Map(rows.map((item) => [item.normalizedCode, item])),
  };
}

describe("Product web research extraction", () => {
  it("builds a privacy-minimal query from product-identifying fields only", () => {
    const query = buildProductWebResearchQuery({
      productName: "Astronaut Starter Kit",
      description: "Gift set for kids",
      sku: "ASK-100",
      manufacturer: "Orbit Labs",
      brand: "Orbit",
      modelNumber: "ASK100",
    });
    expect(query).toContain("Astronaut Starter Kit");
    expect(query).toContain("ASK-100");
    expect(query).not.toMatch(/customer|shipment|invoice|address/i);
  });

  it("does not invent Astronaut Starter Kit category without source evidence", () => {
    const { interpretation, sources } = interpretProductWebResearch({
      identity: {
        productName: "Astronaut Starter Kit",
        description: null,
        sku: null,
        manufacturer: null,
        brand: null,
        modelNumber: null,
      },
      results: [
        {
          title: "Unrelated blog post about space",
          url: "https://example.com/space",
          description: "A general article about astronauts and missions.",
        },
      ],
    });
    expect(sources[0]?.matchLevel).toBe("similar_name_only");
    expect(interpretation.productType?.toLowerCase()).toMatch(
      /unconfirmed|unknown/,
    );
    expect(interpretation.components).toBeNull();
    expect(interpretation.material).toBeNull();
    expect(
      interpretation.caveats.some((item) =>
        /do not invent|not confirm|uncertain/i.test(item),
      ),
    ).toBe(true);
  });

  it("extracts educational kit cues for Astronaut Starter Kit from retailer snippets", () => {
    const { interpretation, sources } = interpretProductWebResearch({
      identity: {
        productName: "Astronaut Starter Kit",
        description: "Astronaut Starter Kit",
        sku: "ASK-100",
        manufacturer: null,
        brand: "Orbit Labs",
        modelNumber: null,
      },
      results: [
        {
          title: "Orbit Labs Astronaut Starter Kit ASK-100",
          url: "https://www.amazon.com/astronaut-starter-kit-ask-100",
          description:
            "Educational science kit for kids. Includes: cardboard helmet, mission stickers, and activity booklet. STEM learning toy.",
        },
      ],
    });
    expect(sources[0]?.matchLevel).toBe("exact_product_match");
    expect(interpretation.productType?.toLowerCase()).toMatch(
      /educational|science|toy/,
    );
    expect(interpretation.components?.toLowerCase()).toMatch(
      /helmet|stickers|booklet/,
    );
    expect(
      interpretation.facts.some(
        (fact) =>
          fact.key === "components" &&
          fact.confidence === "observed_in_source",
      ),
    ).toBe(true);
  });

  it("identifies Tablet Cover as a protective accessory from sources", () => {
    const { interpretation } = interpretProductWebResearch({
      identity: {
        productName: "Tablet Cover",
        description: "Protective tablet cover",
        sku: "TC-01",
        manufacturer: null,
        brand: null,
        modelNumber: null,
      },
      results: [
        {
          title: "Tablet Cover — protective case for tablets",
          url: "https://www.bestbuy.com/tablet-cover",
          description:
            "Slim protective cover for tablets. Soft-touch plastic shell with raised edges.",
        },
      ],
    });
    expect(interpretation.productType?.toLowerCase()).toMatch(
      /protective|cover|case/,
    );
    expect(interpretation.material?.toLowerCase()).toMatch(/plastic/);
    expect(interpretation.productCategory).toBe(
      "protective_cases_and_covers",
    );
  });

  it("identifies Monitor Arm Desk as a support mount, not a monitor", () => {
    const { interpretation } = interpretProductWebResearch({
      identity: {
        productName: "Monitor Arm Desk",
        description: "Desk mount monitor arm",
        sku: "MA-22",
        manufacturer: null,
        brand: null,
        modelNumber: null,
      },
      results: [
        {
          title: "Monitor Arm Desk Mount — steel bracket",
          url: "https://www.amazon.com/monitor-arm-desk",
          description:
            "Adjustable monitor arm desk mount made of steel for workstation displays.",
        },
      ],
    });
    expect(interpretation.productType?.toLowerCase()).toMatch(
      /monitor arm|mount/,
    );
    expect(interpretation.primaryFunction?.toLowerCase()).toMatch(
      /support|position/,
    );
    expect(interpretation.material?.toLowerCase()).toMatch(/steel/);
    expect(interpretation.productCategory).toBe("furniture_and_supports");
  });
});

describe("Confirmed enriched profile improves HTS matching", () => {
  it("Astronaut Starter Kit enriched as educational toy avoids starter-motor recommendations", () => {
    const index = researchIndex();
    const profile: ProductEnrichedProfile = {
      id: "ep-1",
      productId: "p-1",
      researchId: "r-1",
      status: "confirmed",
      productType: "Educational / science activity kit",
      primaryFunction: "Hands-on educational or science activity",
      intendedUse: "Educational play or learning activity",
      material: null,
      components: "cardboard helmet, stickers, activity booklet",
      technicalCharacteristics: null,
      productCategory: "kits_and_sets",
      confirmedFacts: [],
      acceptedSourceUrls: ["https://www.amazon.com/astronaut-starter-kit"],
      caveats: [],
      originalDescriptionSnapshot: "Astronaut Starter Kit",
      confirmedAt: new Date().toISOString(),
      rejectedAt: null,
      rejectionReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const attributes = attributesFromEnrichedProfile(profile, {});
    const ranked = rankHtsCandidates({
      rows: index.rows,
      byNormalized: index.byNormalized,
      queryText: "Astronaut Starter Kit",
      attributes,
      limit: 10,
    });
    const codes = ranked.recommended.map((item) => item.row.htsCode);
    expect(codes.some((code) => code.startsWith("8511"))).toBe(false);
    expect(
      ranked.understanding.mainProductType.toLowerCase(),
    ).not.toMatch(/starter motor|ignition/);
  });

  it("Tablet Cover enriched profile prefers protective cover headings over tablet devices", () => {
    const index = researchIndex();
    const profile: ProductEnrichedProfile = {
      id: "ep-2",
      productId: "p-2",
      researchId: "r-2",
      status: "confirmed",
      productType: "Protective tablet cover or case",
      primaryFunction: "Protecting or enclosing a tablet",
      intendedUse: "Protective accessory for a tablet device",
      material: "plastic",
      components: null,
      technicalCharacteristics: null,
      productCategory: "protective_cases_and_covers",
      confirmedFacts: [],
      acceptedSourceUrls: ["https://www.bestbuy.com/tablet-cover"],
      caveats: [],
      originalDescriptionSnapshot: "Tablet Cover",
      confirmedAt: new Date().toISOString(),
      rejectedAt: null,
      rejectionReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const attributes = attributesFromEnrichedProfile(profile, {
      material: "plastic",
    });
    const ranked = rankHtsCandidates({
      rows: index.rows,
      byNormalized: index.byNormalized,
      queryText: "Tablet Cover",
      attributes,
      limit: 10,
    });
    expect(ranked.understanding.mainProductType.toLowerCase()).toMatch(
      /cover|case|protect/,
    );
    const top = ranked.recommended[0]?.row.htsCode ?? "";
    expect(top.startsWith("8471")).toBe(false);
  });

  it("Monitor Arm Desk enriched profile prefers mounts over television monitors", () => {
    const index = researchIndex();
    const profile: ProductEnrichedProfile = {
      id: "ep-3",
      productId: "p-3",
      researchId: "r-3",
      status: "confirmed",
      productType: "Monitor arm / desk mount",
      primaryFunction: "Supporting or positioning a monitor",
      intendedUse: "Desk or workstation monitor support",
      material: "steel",
      components: null,
      technicalCharacteristics: null,
      productCategory: "furniture_and_supports",
      confirmedFacts: [],
      acceptedSourceUrls: ["https://www.amazon.com/monitor-arm-desk"],
      caveats: [],
      originalDescriptionSnapshot: "Monitor Arm Desk",
      confirmedAt: new Date().toISOString(),
      rejectedAt: null,
      rejectionReason: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const attributes = attributesFromEnrichedProfile(profile, {
      material: "steel",
    });
    const ranked = rankHtsCandidates({
      rows: index.rows,
      byNormalized: index.byNormalized,
      queryText: "Monitor Arm Desk",
      attributes,
      limit: 10,
    });
    expect(ranked.understanding.mainProductType.toLowerCase()).toMatch(
      /support|mount|arm|holder/,
    );
    const codes = ranked.recommended.map((item) => item.row.htsCode);
    expect(codes.some((code) => code.startsWith("8528"))).toBe(false);
  });
});
