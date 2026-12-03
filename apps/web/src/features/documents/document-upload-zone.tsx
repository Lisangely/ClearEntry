import { useRef, useState, type DragEvent, type ChangeEvent } from "react";
import { Upload } from "lucide-react";
import {
  ALLOWED_DOCUMENT_EXTENSIONS,
  DOCUMENT_TYPES,
  documentTypeLabel,
  type DocumentType,
} from "@clearentry/shared";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const ACCEPT = ALLOWED_DOCUMENT_EXTENSIONS.map((ext) => `.${ext}`).join(",");

interface DocumentUploadZoneProps {
  disabled?: boolean;
  uploading?: boolean;
  onUpload: (input: {
    file: File;
    documentType: DocumentType;
    notes?: string;
  }) => Promise<void> | void;
}

export function DocumentUploadZone({
  disabled = false,
  uploading = false,
  onUpload,
}: DocumentUploadZoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [documentType, setDocumentType] =
    useState<DocumentType>("commercial_invoice");
  const [notes, setNotes] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const busy = disabled || uploading;

  function handleFiles(files: FileList | null) {
    const file = files?.[0] ?? null;
    setSelectedFile(file);
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (!busy) {
      setDragActive(true);
    }
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
    if (busy) {
      return;
    }
    handleFiles(event.dataTransfer.files);
  }

  function onInputChange(event: ChangeEvent<HTMLInputElement>) {
    handleFiles(event.target.files);
  }

  async function handleSubmit() {
    if (!selectedFile || busy) {
      return;
    }

    await onUpload({
      file: selectedFile,
      documentType,
      notes: notes.trim() || undefined,
    });
    setSelectedFile(null);
    setNotes("");
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  return (
    <div className="space-y-4 rounded-xl border border-border bg-muted/20 p-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="document-type">Document category</Label>
          <Select
            id="document-type"
            value={documentType}
            disabled={busy}
            onChange={(event) =>
              setDocumentType(event.target.value as DocumentType)
            }
          >
            {DOCUMENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {documentTypeLabel(type)}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="document-notes">Notes (optional)</Label>
          <input
            id="document-notes"
            value={notes}
            disabled={busy}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Invoice reference, revision, etc."
            className="h-9 w-full rounded-lg border border-input bg-card px-2.5 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
          />
        </div>
      </div>

      <div
        role="button"
        tabIndex={0}
        aria-disabled={busy}
        onClick={() => {
          if (!busy) {
            inputRef.current?.click();
          }
        }}
        onKeyDown={(event) => {
          if ((event.key === "Enter" || event.key === " ") && !busy) {
            event.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center transition-colors",
          dragActive
            ? "border-primary bg-primary/5"
            : "border-border bg-card hover:border-primary/40",
          busy && "cursor-not-allowed opacity-60",
        )}
      >
        <Upload className="size-5 text-muted-foreground" aria-hidden="true" />
        <div>
          <p className="text-sm font-medium text-foreground">
            {selectedFile
              ? selectedFile.name
              : "Drag and drop a file here, or click to browse"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            PDF, XLSX, XLS, CSV, JPG, JPEG, PNG
          </p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          disabled={busy}
          onChange={onInputChange}
        />
      </div>

      <div className="flex justify-end">
        <Button
          type="button"
          disabled={!selectedFile || busy}
          onClick={() => void handleSubmit()}
        >
          {uploading ? "Uploading..." : "Upload document"}
        </Button>
      </div>
    </div>
  );
}
