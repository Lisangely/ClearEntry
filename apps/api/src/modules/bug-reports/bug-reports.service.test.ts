import { afterEach, describe, expect, it } from "vitest";
import { createDatabase } from "../../database/client";
import { migrateSqlite } from "../../database/migrate";
import { createBugReportsService } from "./bug-reports.service";
import { scrubSecrets } from "../../lib/scrub-secrets";

describe("bug reports", () => {
  const handles: Array<ReturnType<typeof createDatabase>> = [];

  afterEach(() => {
    for (const handle of handles.splice(0)) {
      handle.close();
    }
  });

  it("scrubs obvious secrets from free text", () => {
    expect(scrubSecrets("token=abc123456789 and eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.aaa.bbb")).toContain(
      "[redacted",
    );
  });

  it("creates and lists reports on sqlite", async () => {
    const handle = createDatabase(":memory:");
    handles.push(handle);
    migrateSqlite(handle.sqlite);
    const service = createBugReportsService({ database: handle.db });

    const created = await service.create(
      {
        title: "Export button stuck",
        description: "Clicked Export on shipment detail and nothing happened.",
        pageUrl: "http://localhost:5173/shipments/demo",
        reporterEmail: "tester@example.com",
      },
      null,
    );

    expect(created.status).toBe("open");
    expect(created.title).toContain("Export");

    const listed = await service.list();
    expect(listed).toHaveLength(1);

    const updated = await service.update(created.id, {
      status: "triaged",
      adminNotes: "Reproduced on beta.",
    });
    expect(updated.status).toBe("triaged");
    expect(updated.adminNotes).toContain("Reproduced");
  });
});
