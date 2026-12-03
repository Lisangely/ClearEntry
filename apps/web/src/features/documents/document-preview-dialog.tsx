import { useEffect, useState } from "react";
import type { ShipmentDocument } from "@clearentry/shared";
import { LoadingIndicator } from "@/components/loading-indicator";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchDocumentBlob } from "@/services/documents";

interface DocumentPreviewDialogProps {
  document: ShipmentDocument | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function DocumentPreviewDialog({
  document,
  open,
  onOpenChange,
}: DocumentPreviewDialogProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let revoked = false;
    let createdUrl: string | null = null;

    async function loadPreview() {
      if (!open || !document) {
        return;
      }

      setLoading(true);
      setError(null);
      setObjectUrl(null);

      try {
        const blob = await fetchDocumentBlob(document, true);
        createdUrl = URL.createObjectURL(blob);
        if (revoked) {
          URL.revokeObjectURL(createdUrl);
          return;
        }
        setObjectUrl(createdUrl);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Unable to preview document",
        );
      } finally {
        if (!revoked) {
          setLoading(false);
        }
      }
    }

    void loadPreview();

    return () => {
      revoked = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [document, open]);

  const isPdf = document?.mimeType === "application/pdf";
  const isImage =
    document?.mimeType === "image/jpeg" || document?.mimeType === "image/png";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>{document?.originalFilename ?? "Preview"}</DialogTitle>
          <DialogDescription>
            Preview is available for PDF and image documents.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-[420px] overflow-hidden rounded-lg border border-border bg-muted/30">
          {loading ? (
            <div className="flex h-[420px] items-center justify-center">
              <LoadingIndicator label="Loading preview" />
            </div>
          ) : null}

          {!loading && error ? (
            <div className="flex h-[420px] items-center justify-center px-6 text-center text-sm text-muted-foreground">
              {error}
            </div>
          ) : null}

          {!loading && !error && objectUrl && isPdf ? (
            <iframe
              title={document?.originalFilename ?? "PDF preview"}
              src={objectUrl}
              className="h-[70vh] w-full bg-background"
            />
          ) : null}

          {!loading && !error && objectUrl && isImage ? (
            <div className="flex h-[70vh] items-center justify-center p-4">
              <img
                src={objectUrl}
                alt={document?.originalFilename ?? "Document preview"}
                className="max-h-full max-w-full object-contain"
              />
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
