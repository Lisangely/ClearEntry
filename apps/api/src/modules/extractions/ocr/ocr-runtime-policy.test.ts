import { afterEach, describe, expect, it } from "vitest";
import {
  isOcrConstrainedRuntime,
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
  it("treats Render as constrained by default", () => {
    process.env.RENDER = "true";
    delete process.env.OCR_SAFE_MODE;
    expect(isOcrConstrainedRuntime()).toBe(true);
    const policy = resolveOcrRuntimePolicy();
    expect(policy.constrained).toBe(true);
    expect(policy.dpi).toBeLessThanOrEqual(110);
    expect(policy.maxPages).toBeLessThanOrEqual(3);
    expect(policy.upscaleMinWidth).toBe(0);
    expect(policy.variantFallback).toBe(false);
    expect(policy.singlePass).toBe(true);
    expect(policy.yieldMs).toBeGreaterThan(0);
  });

  it("allows OCR_SAFE_MODE=false to opt out on Render", () => {
    process.env.RENDER = "true";
    process.env.OCR_SAFE_MODE = "false";
    expect(isOcrConstrainedRuntime()).toBe(false);
    const policy = resolveOcrRuntimePolicy();
    expect(policy.constrained).toBe(false);
    expect(policy.singlePass).toBe(false);
  });

  it("respects OCR_PAGE_TIMEOUT_MS", () => {
    process.env.RENDER = "true";
    process.env.OCR_PAGE_TIMEOUT_MS = "12000";
    expect(resolveOcrRuntimePolicy().pageTimeoutMs).toBe(12_000);
  });
});
