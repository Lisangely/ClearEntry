import { describe, expect, it } from "vitest";
import { createApp } from "../../app";

describe("GET /api/health", () => {
  it("reports that the API and database are available", async () => {
    const app = createApp();
    const response = await app.request("/api/health");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: "ok",
      service: "clearentry-api",
      database: "connected",
    });
  });
});
