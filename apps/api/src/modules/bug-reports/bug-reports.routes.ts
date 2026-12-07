import { z } from "zod";
import { Hono } from "hono";
import type { AppVariables, MembershipRole } from "../../auth/supabase-auth";
import type { Database } from "../../database/client";
import { env } from "../../config";
import { HttpError } from "../../lib/http-error";
import { parseOrThrow } from "../../lib/parse";
import {
  bugReportsService as defaultService,
  createBugReportsService,
} from "./bug-reports.service";

const createSchema = z.object({
  title: z.string().min(3).max(120),
  description: z.string().min(10).max(4000),
  pageUrl: z.string().max(2000).optional().nullable(),
  userAgent: z.string().max(500).optional().nullable(),
  reporterEmail: z.string().max(200).optional().nullable(),
  appBuildId: z.string().max(120).optional().nullable(),
});

const updateSchema = z.object({
  status: z
    .enum(["open", "triaged", "in_progress", "resolved", "wont_fix"])
    .optional(),
  adminNotes: z.string().max(4000).optional().nullable(),
});

const ADMIN_ROLES = new Set<MembershipRole>(["owner", "admin"]);

function assertAdminAccess(auth: AppVariables["auth"]) {
  // Local / AUTH_REQUIRED=false: allow admin review for private beta ops.
  if (!env.authRequired) {
    return;
  }
  if (!auth) {
    throw new HttpError(401, "Authentication required");
  }
  const roles = Object.values(auth.roleByCompanyId);
  if (!roles.some((role) => ADMIN_ROLES.has(role))) {
    throw new HttpError(403, "Admin access required");
  }
}

export function createBugReportRoutes(
  service: ReturnType<typeof createBugReportsService> = defaultService,
) {
  const routes = new Hono<{ Variables: AppVariables }>();

  routes.post("/bug-reports", async (context) => {
    const body = parseOrThrow(createSchema.safeParse(await context.req.json()));
    const auth = context.get("auth");
    const created = await service.create(body, auth?.user.id ?? null);
    return context.json({ data: created }, 201);
  });

  routes.get("/bug-reports", async (context) => {
    assertAdminAccess(context.get("auth"));
    const data = await service.list();
    return context.json({ data });
  });

  routes.patch("/bug-reports/:id", async (context) => {
    assertAdminAccess(context.get("auth"));
    const body = parseOrThrow(updateSchema.safeParse(await context.req.json()));
    if (!body.status && body.adminNotes === undefined) {
      throw new HttpError(400, "No updates provided");
    }
    const updated = await service.update(context.req.param("id"), body);
    return context.json({ data: updated });
  });

  return routes;
}

export const bugReportRoutes = createBugReportRoutes();

export function createBugReportRoutesWithDb(database: Database) {
  return createBugReportRoutes(createBugReportsService({ database }));
}
