import { describe, expect, it, vi } from "vitest";
import { createSupabaseObjectStorage } from "./supabase-object-storage";

vi.mock("@supabase/supabase-js", () => {
  const upload = vi.fn(async () => ({ error: null }));
  const download = vi.fn(async () => ({
    data: new Blob([Buffer.from("hello-doc")]),
    error: null,
  }));
  const remove = vi.fn(async () => ({ error: null }));
  const list = vi.fn(async () => ({
    data: [{ name: "a.pdf" }],
    error: null,
  }));
  const createSignedUrl = vi.fn(async () => ({
    data: { signedUrl: "https://example.test/signed" },
    error: null,
  }));

  return {
    createClient: () => ({
      storage: {
        from: () => ({
          upload,
          download,
          remove,
          list,
          createSignedUrl,
        }),
      },
    }),
  };
});

describe("createSupabaseObjectStorage", () => {
  const storage = createSupabaseObjectStorage({
    url: "https://example.supabase.co",
    serviceRoleKey: "service-role-test-key",
    bucket: "clearentry-documents",
  });

  it("uploads and downloads objects by storage key", async () => {
    const put = await storage.putObject(
      "shipments/s1/d1.pdf",
      Buffer.from("hello-doc"),
    );
    expect(put.key).toBe("shipments/s1/d1.pdf");
    expect(put.size).toBe(9);

    const got = await storage.getObject("shipments/s1/d1.pdf");
    expect(got.toString("utf8")).toBe("hello-doc");
  });

  it("creates signed URLs without exposing the service key", async () => {
    const url = await storage.createSignedUrl!("shipments/s1/d1.pdf", 120);
    expect(url).toContain("https://example.test/signed");
  });

  it("rejects path traversal keys", async () => {
    await expect(storage.getObject("../secret")).rejects.toThrow(
      /Invalid storage key/,
    );
  });
});
