import { describe, expect, it, vi } from "vitest";
import { BrowserOCRProvider } from "./browser-ocr-provider";
import { scoreUsableOcrText } from "./ocr-text-score";
import { shouldPreferPdfTextLayer } from "./pdf-page-renderer";
import { BROWSER_OCR_CORE_PATH_CANDIDATES } from "./tesseract-page-ocr";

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

  it("scores Liquidation-like sparse OCR higher than garbage", () => {
    const sparse =
      "| 3 |DOCKINGSTATION | $190.00] VN | 8473.30.2000 | |\n| 5 |HARDDRIVE | $1350.00] PH | 8471.70.4065 | |";
    const garbage = "[FEB, 26 |\n5 Ipockmostation | sow] wn | eermmomn | |";
    expect(scoreUsableOcrText(sparse)).toBeGreaterThan(
      scoreUsableOcrText(garbage),
    );
  });

  it("prefers readable schedule scoring over empty OCR", () => {
    expect(scoreUsableOcrText("")).toBe(0);
    expect(
      scoreUsableOcrText(
        "3 DOCKING STATION $190.00 VN 8473.30.2000\n5 HARD DRIVE $1350.00 PH 8471.70.4065",
      ),
    ).toBeGreaterThan(400);
  });

  it("prefers PDF text layer for TD Synnex digital export tables", () => {
    expect(
      shouldPreferPdfTextLayer(
        "QTY. Product\tExt.Bid\tCOO\tTariff Code\n2\tMOUSE\t72.00\tCN\t8471.60.9050",
      ),
    ).toBe(true);
  });

  it("pins core CDN to tesseract.js-core@7 relaxedsimd/simd lstm builds", () => {
    expect(BROWSER_OCR_CORE_PATH_CANDIDATES[0]).toContain(
      "tesseract.js-core@7.0.0/tesseract-core-relaxedsimd-lstm.wasm.js",
    );
    expect(
      BROWSER_OCR_CORE_PATH_CANDIDATES.some((path) =>
        path.endsWith("tesseract-core-simd-lstm.wasm.js"),
      ),
    ).toBe(true);
  });
});
