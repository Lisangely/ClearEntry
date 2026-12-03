import { describe, expect, it } from "vitest";
import {
  calculateAdValoremDutyMinor,
  parseDutyRateExpression,
} from "@clearentry/shared";

describe("duty rate expression parsing", () => {
  it("parses ad valorem percentages", () => {
    const parsed = parseDutyRateExpression("7.2%");
    expect(parsed.type).toBe("ad_valorem");
    expect(parsed.rateBps).toBe(720);
    expect(calculateAdValoremDutyMinor(1_000_000, 720)).toBe(72_000);
  });

  it("parses Free", () => {
    expect(parseDutyRateExpression("Free").type).toBe("free");
    expect(calculateAdValoremDutyMinor(50000, 0)).toBe(0);
  });

  it("flags specific and compound expressions for manual review", () => {
    expect(parseDutyRateExpression("1.5¢/kg").type).toBe("specific");
    expect(parseDutyRateExpression("6.8% + 1.5¢/kg").type).toBe("compound");
  });

  it("does not treat missing rates as zero", () => {
    const parsed = parseDutyRateExpression("");
    expect(parsed.type).toBe("missing");
    expect(parsed.rateBps).toBeNull();
  });
});
