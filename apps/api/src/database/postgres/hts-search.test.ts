import { describe, expect, it } from "vitest";
import { buildHtsTsQuery } from "./hts-search";

describe("buildHtsTsQuery", () => {
  it("builds prefix tsquery tokens", () => {
    expect(buildHtsTsQuery(["cotton", "shirt!"])).toBe("cotton:* & shirt:*");
  });

  it("drops empty tokens", () => {
    expect(buildHtsTsQuery(["", "!!!", "mug"])).toBe("mug:*");
  });
});
