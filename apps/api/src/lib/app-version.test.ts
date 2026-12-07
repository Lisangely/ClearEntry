import { describe, expect, it } from "vitest";
import { resolveAppVersion } from "./app-version";

describe("resolveAppVersion", () => {
  it("builds a ClearEntry Beta label from explicit build date", () => {
    const version = resolveAppVersion({
      appBuildDate: "2026.12.07",
      appBuildId: "ci-123",
      appChannel: "beta",
    });
    expect(version.label).toBe("ClearEntry Beta — Build 2026.12.07");
    expect(version.buildId).toBe("ci-123");
    expect(version.channel).toBe("beta");
  });
});
