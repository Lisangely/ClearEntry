import { describe, expect, it, vi } from "vitest";
import { DocumentApprovalController } from "./document-approval-state";

describe("DocumentApprovalController", () => {
  it("blocks duplicate submits while approving", async () => {
    const controller = new DocumentApprovalController();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const action = vi.fn(async () => {
      await gate;
    });

    const first = controller.run(action);
    const second = controller.run(action);

    expect(controller.snapshot().phase).toBe("approving");
    expect(controller.snapshot().isBusy).toBe(true);
    expect(action).toHaveBeenCalledTimes(1);

    release();
    expect(await first).toEqual({ ok: true });
    expect(await second).toEqual({ ok: false, duplicate: true });
    expect(controller.snapshot().phase).toBe("success");
  });

  it("sets success only after the backend action resolves", async () => {
    const controller = new DocumentApprovalController();
    let resolveAction!: () => void;
    const pending = controller.run(
      () =>
        new Promise<void>((resolve) => {
          resolveAction = resolve;
        }),
    );

    expect(controller.snapshot().phase).toBe("approving");
    resolveAction();
    expect(await pending).toEqual({ ok: true });
    expect(controller.snapshot().phase).toBe("success");
    expect(controller.snapshot().error).toBeNull();
  });

  it("stays on error with message and allows retry after reset", async () => {
    const controller = new DocumentApprovalController(
      "Unable to approve document",
    );

    const failed = await controller.run(async () => {
      throw new Error("Backend rejected approval");
    });
    expect(failed).toEqual({
      ok: false,
      error: "Backend rejected approval",
    });
    expect(controller.snapshot().phase).toBe("error");
    expect(controller.snapshot().error).toBe("Backend rejected approval");
    expect(controller.snapshot().isBusy).toBe(false);

    controller.reset();
    expect(controller.snapshot().phase).toBe("idle");
    expect(controller.snapshot().error).toBeNull();

    const ok = await controller.run(async () => undefined);
    expect(ok).toEqual({ ok: true });
    expect(controller.snapshot().phase).toBe("success");
  });

  it("does not mark success before the backend confirms", async () => {
    const phases: string[] = [];
    const controller = new DocumentApprovalController("fail", (snap) => {
      phases.push(snap.phase);
    });

    let resolveAction!: () => void;
    const pending = controller.run(
      () =>
        new Promise<void>((resolve) => {
          resolveAction = resolve;
        }),
    );

    expect(phases).toEqual(["approving"]);
    expect(phases.includes("success")).toBe(false);
    resolveAction();
    await pending;
    expect(phases).toEqual(["approving", "success"]);
  });
});
