import {
  createDocumentMetaSchema,
  listDocumentsQuerySchema,
  listShipmentDocumentsQuerySchema,
} from "@clearentry/shared";
import { Hono } from "hono";
import type { Database } from "../../database/client";
import { HttpError } from "../../lib/http-error";
import { parseOrThrow } from "../../lib/parse";
import {
  createDocumentsService,
  createDocumentsServiceWithRoots,
  documentsService as defaultDocumentsService,
} from "./documents.service";

function getUploadFile(body: Record<string, unknown>) {
  const file = body.file;
  if (!(file instanceof File)) {
    throw new HttpError(400, "A file upload is required");
  }
  return file;
}

export function createDocumentRoutes(
  service: ReturnType<typeof createDocumentsService> = defaultDocumentsService,
) {
  const routes = new Hono();

  routes.get("/documents", async (context) => {
    const query = parseOrThrow(
      listDocumentsQuerySchema.safeParse({
        search: context.req.query("search") ?? undefined,
        documentType: context.req.query("documentType") ?? undefined,
        companyId: context.req.query("companyId") ?? undefined,
        shipmentId: context.req.query("shipmentId") ?? undefined,
      }),
    );
    const result = await service.listAll(query);
    return context.json(result);
  });

  routes.get("/shipments/:shipmentId/documents", async (context) => {
    const query = parseOrThrow(
      listShipmentDocumentsQuerySchema.safeParse({
        search: context.req.query("search") ?? undefined,
        documentType: context.req.query("documentType") ?? undefined,
      }),
    );
    const result = await service.listForShipment(
      context.req.param("shipmentId"),
      query,
    );
    return context.json(result);
  });

  routes.post("/shipments/:shipmentId/documents", async (context) => {
    const body = await context.req.parseBody({ all: true });
    const file = getUploadFile(body as Record<string, unknown>);
    const meta = parseOrThrow(
      createDocumentMetaSchema.safeParse({
        documentType: body.documentType,
        notes: typeof body.notes === "string" ? body.notes : undefined,
      }),
    );

    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await service.upload(context.req.param("shipmentId"), meta, {
      originalFilename: file.name || "document",
      mimeType: file.type || "application/octet-stream",
      buffer,
    });

    return context.json(result, 201);
  });

  routes.get("/documents/:id/download", async (context) => {
    const result = await service.download(context.req.param("id"));
    const inline = context.req.query("inline") === "1";
    const safeName = result.document.originalFilename.replaceAll('"', "");
    const disposition = `${inline ? "inline" : "attachment"}; filename="${safeName}"`;

    return new Response(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        "Content-Type": result.document.mimeType,
        "Content-Length": String(result.buffer.length),
        "Content-Disposition": disposition,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  });

  routes.get("/documents/:id/pages/:pageNumber", async (context) => {
    const pageNumber = Number(context.req.param("pageNumber"));
    const result = await service.previewPage(
      context.req.param("id"),
      pageNumber,
    );
    return new Response(new Uint8Array(result.buffer), {
      status: 200,
      headers: {
        "Content-Type": result.mimeType,
        "Content-Length": String(result.buffer.length),
        "Content-Disposition": `inline; filename="page-${result.pageNumber}.png"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=60",
        "X-Page-Number": String(result.pageNumber),
        "X-Page-Count": String(result.pageCount),
        ...(result.width != null
          ? { "X-Page-Width": String(result.width) }
          : {}),
        ...(result.height != null
          ? { "X-Page-Height": String(result.height) }
          : {}),
      },
    });
  });

  routes.delete("/documents/:id", async (context) => {
    const result = await service.remove(context.req.param("id"));
    return context.json(result);
  });

  return routes;
}

export const documentRoutes = createDocumentRoutes();

export function createDocumentRoutesWithDb(
  database: Database,
  documentsRoot?: string,
) {
  if (documentsRoot) {
    return createDocumentRoutes(
      createDocumentsServiceWithRoots({
        database,
        documentsRoot,
      }),
    );
  }

  return createDocumentRoutes(createDocumentsService({ database }));
}
