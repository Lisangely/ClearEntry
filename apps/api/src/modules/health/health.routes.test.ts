import { describe, expect, it } from "vitest";
import { createApp } from "../../app";

describe("GET /api/health", () => {
  it("reports that the API and database are available", async () => {
    const app = createApp();
    const response = await app.request("/api/health");

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.status).toBe("ok");
    expect(body.service).toBe("clearentry-api");
    expect(body.database).toBe("connected");
    expect(body.version?.label).toMatch(/^ClearEntry /);
    expect(body.version?.buildId).toBeTruthy();
  });
});

describe("GET /api/version", () => {
  it("returns the visible build badge payload", async () => {
    const app = createApp();
    const response = await app.request("/api/version");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.label).toMatch(/^ClearEntry /);
    expect(body.buildId).toBeTruthy();
    expect(body.buildDate).toMatch(/^\d{4}\.\d{2}\.\d{2}$/);
  });
});
