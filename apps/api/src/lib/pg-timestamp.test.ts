import { describe, expect, it } from "vitest";
import { pgTimestampToIso, pgTimestampToIsoOrNull } from "./pg-timestamp";

describe("pgTimestampToIso", () => {
  it("accepts epoch ms numbers and numeric strings from node-pg bigint", () => {
    const ms = 1_797_521_534_508;
    expect(pgTimestampToIso(ms)).toBe(new Date(ms).toISOString());
    expect(pgTimestampToIso(String(ms))).toBe(new Date(ms).toISOString());
  });

  it("does not throw on invalid values", () => {
    expect(pgTimestampToIso("not-a-date")).toBe(new Date(0).toISOString());
    expect(pgTimestampToIsoOrNull(null)).toBeNull();
  });
});
