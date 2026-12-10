import { describe, expect, it } from "vitest";
import { buildHtsTsQuery, mapHtsPgSearchRow } from "./hts-search";

describe("buildHtsTsQuery", () => {
  it("builds prefix tsquery tokens", () => {
    expect(buildHtsTsQuery(["cotton", "shirt!"])).toBe("cotton:* & shirt:*");
  });

  it("builds OR queries for hybrid expansion", () => {
    expect(buildHtsTsQuery(["plastic", "cover"], "or")).toBe(
      "plastic:* | cover:*",
    );
  });

  it("drops empty tokens", () => {
    expect(buildHtsTsQuery(["", "!!!", "mug"])).toBe("mug:*");
  });
});

describe("mapHtsPgSearchRow", () => {
  it("maps official HTS row fields without inventing codes", () => {
    const mapped = mapHtsPgSearchRow({
      id: "code_1",
      edition_id: "edt_1",
      hts_code: "3926.90.99.10",
      normalized_code: "3926909910",
      description: "Other articles of plastics",
      parent_code: "3926.90.99",
      indent: "3",
      statistical_suffix: "10",
      unit_of_quantity: "No.",
      rank: "0.42",
    });
    expect(mapped.code).toBe("3926.90.99.10");
    expect(mapped.chapter).toBe("39");
    expect(mapped.heading).toBe("3926");
    expect(mapped.rank).toBe(0.42);
  });
});
