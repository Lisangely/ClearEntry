import { describe, expect, it, vi } from "vitest";
import { BrowserOCRProvider } from "./browser-ocr-provider";

describe("BrowserOCRProvider", () => {
  it("skips unsupported mime types without inventing text", async () => {
    const provider = new BrowserOCRProvider();
    const result = await provider.run({
      blob: new Blob(["not-a-pdf"], { type: "text/plain" }),
      mimeType: "text/plain",
    });
    expect(result.cancelled).toBe(false);
    expect(result.pages).toHaveLength(1);
    expect(result.pages[0]?.status).toBe("skipped");
    expect(result.pages[0]?.text).toBe("");
  });

  it("returns cancelled when abort fires before work", async () => {
    const provider = new BrowserOCRProvider();
    const controller = new AbortController();
    controller.abort();
    const result = await provider.run({
      blob: new Blob(["%PDF"], { type: "application/pdf" }),
      mimeType: "application/pdf",
      signal: controller.signal,
      onProgress: vi.fn(),
    });
    expect(result.cancelled).toBe(true);
    expect(result.pages).toEqual([]);
  });
});
