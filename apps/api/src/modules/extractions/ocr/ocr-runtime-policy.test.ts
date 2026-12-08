import { afterEach, describe, expect, it } from "vitest";
import {
  isOcrConstrainedRuntime,
  resolveEffectiveOcrProvider,
  resolveOcrRuntimePolicy,
} from "./ocr-runtime-policy";

const ORIGINAL = { ...process.env };

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL)) delete process.env[key];
  }
  Object.assign(process.env, ORIGINAL);
});

describe("ocr-runtime-policy", () => {
  it("disables raster OCR on Render Free by default", () => {
    process.env.RENDER = "true";
    delete process.env.OCR_SAFE_MODE;
    expect(isOcrConstrainedRuntime()).toBe(true);
    const policy = resolveOcrRuntimePolicy();
    expect(policy.constrained).toBe(true);
    expect(policy.allowRasterOcr).toBe(false);
    expect(policy.dpi).toBeLessThanOrEqual(72);
    expect(policy.maxPages).toBeLessThanOrEqual(1);
    expect(policy.textOnly).toBe(true);
  });

  it("allows OCR_SAFE_MODE=false to opt out on Render", () => {
    process.env.RENDER = "true";
    process.env.OCR_SAFE_MODE = "false";
    expect(isOcrConstrainedRuntime()).toBe(false);
    const policy = resolveOcrRuntimePolicy();
    expect(policy.constrained).toBe(false);
    expect(policy.allowRasterOcr).toBe(true);
    expect(policy.singlePass).toBe(false);
  });

  it("respects OCR_PAGE_TIMEOUT_MS", () => {
    process.env.RENDER = "true";
    process.env.OCR_PAGE_TIMEOUT_MS = "12000";
    expect(resolveOcrRuntimePolicy().pageTimeoutMs).toBe(12_000);
  });

  it("resolves effective OCR provider from env and runtime", () => {
    delete process.env.RENDER;
    delete process.env.OCR_SAFE_MODE;
    process.env.OCR_PROVIDER = "server";
    expect(resolveEffectiveOcrProvider()).toBe("server");

    process.env.OCR_PROVIDER = "browser";
    expect(resolveEffectiveOcrProvider()).toBe("browser");

    process.env.OCR_PROVIDER = "auto";
    expect(resolveEffectiveOcrProvider()).toBe("server");

    process.env.RENDER = "true";
    expect(resolveEffectiveOcrProvider()).toBe("browser");
  });
});
