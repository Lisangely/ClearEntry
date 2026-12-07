import { afterEach, describe, expect, it, vi } from "vitest";
import {
  notifyUnauthorized,
  resetUnauthorizedForTests,
  setUnauthorizedHandler,
} from "@/auth/unauthorized";

afterEach(() => {
  resetUnauthorizedForTests();
});

describe("notifyUnauthorized", () => {
  it("invokes the registered handler once", () => {
    const handler = vi.fn();
    setUnauthorizedHandler(handler);

    notifyUnauthorized();
    notifyUnauthorized();

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("does nothing when no handler is registered", () => {
    expect(() => notifyUnauthorized()).not.toThrow();
  });
});
