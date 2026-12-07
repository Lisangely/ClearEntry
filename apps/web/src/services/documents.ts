import type {
  DocumentListResponse,
  DocumentResponse,
  DocumentType,
  ShipmentDocument,
} from "@clearentry/shared";
import { ApiError, apiRequest, authorizedFetch } from "@/services/api";

export interface ListDocumentsParams {
  search?: string;
  documentType?: DocumentType | "all";
  companyId?: string;
  shipmentId?: string;
}

export async function listShipmentDocuments(
  shipmentId: string,
  params: Omit<ListDocumentsParams, "companyId" | "shipmentId"> = {},
): Promise<DocumentListResponse> {
  const query = new URLSearchParams();
  if (params.search?.trim()) {
    query.set("search", params.search.trim());
  }
  if (params.documentType && params.documentType !== "all") {
    query.set("documentType", params.documentType);
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return apiRequest<DocumentListResponse>(
    `/api/shipments/${shipmentId}/documents${suffix}`,
  );
}

export async function listDocuments(
  params: ListDocumentsParams = {},
): Promise<DocumentListResponse> {
  const query = new URLSearchParams();
  if (params.search?.trim()) {
    query.set("search", params.search.trim());
  }
  if (params.documentType && params.documentType !== "all") {
    query.set("documentType", params.documentType);
  }
  if (params.companyId) {
    query.set("companyId", params.companyId);
  }
  if (params.shipmentId) {
    query.set("shipmentId", params.shipmentId);
  }
  const suffix = query.toString() ? `?${query.toString()}` : "";
  return apiRequest<DocumentListResponse>(`/api/documents${suffix}`);
}

export async function uploadShipmentDocument(
  shipmentId: string,
  input: {
    file: File;
    documentType: DocumentType;
    notes?: string;
  },
): Promise<DocumentResponse> {
  const body = new FormData();
  body.append("file", input.file);
  body.append("documentType", input.documentType);
  if (input.notes?.trim()) {
    body.append("notes", input.notes.trim());
  }

  const response = await authorizedFetch(
    `/api/shipments/${shipmentId}/documents`,
    {
      method: "POST",
      body,
    },
  );

  if (!response.ok) {
    let message = `Upload failed (${response.status})`;
    let details: unknown;
    try {
      const payload = (await response.json()) as {
        error?: string;
        details?: unknown;
      };
      if (payload.error) {
        message = payload.error;
      }
      details = payload.details;
    } catch {
      // keep default message
    }
    throw new ApiError(response.status, message, details);
  }

  return (await response.json()) as DocumentResponse;
}

export async function deleteDocument(
  documentId: string,
): Promise<{ meta: { documentCount: number } }> {
  return apiRequest<{ meta: { documentCount: number } }>(
    `/api/documents/${documentId}`,
    { method: "DELETE" },
  );
}

type DownloadableDocument = Pick<
  ShipmentDocument,
  "downloadUrl" | "originalFilename"
>;

export async function fetchDocumentBlob(
  document: DownloadableDocument,
  inline = false,
): Promise<Blob> {
  const url = inline
    ? `${document.downloadUrl}?inline=1`
    : document.downloadUrl;
  const response = await authorizedFetch(url);
  if (!response.ok) {
    throw new Error(`Unable to download document (${response.status})`);
  }
  return response.blob();
}

export async function downloadDocumentFile(document: DownloadableDocument) {
  const blob = await fetchDocumentBlob(document, false);
  const objectUrl = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = document.originalFilename;
  window.document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}
