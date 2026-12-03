import { useEffect, useState, type FormEvent } from "react";
import {
  createProductSchema,
  type Product,
} from "@clearentry/shared";
import { FormField } from "@/components/form-layout";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { productToFormValues } from "@/services/products";

type ProductFormValues = ReturnType<typeof productToFormValues>;

const emptyValues: ProductFormValues = {
  sku: "",
  productName: "",
  description: "",
  htsCode: "",
  countryOfOrigin: "",
  quantity: "",
  unitOfMeasure: "EA",
  unitPrice: "",
  grossWeight: "",
  netWeight: "",
  notes: "",
};

interface ProductFormDialogProps {
  open: boolean;
  mode: "create" | "edit";
  product?: Product | null;
  currency: string;
  submitting?: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (values: Record<string, unknown>) => Promise<void> | void;
}

export function ProductFormDialog({
  open,
  mode,
  product,
  currency,
  submitting = false,
  onOpenChange,
  onSubmit,
}: ProductFormDialogProps) {
  const [values, setValues] = useState<ProductFormValues>(emptyValues);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setValues(product ? productToFormValues(product) : emptyValues);
      setFieldErrors({});
    }
  }, [open, product]);

  function updateField<K extends keyof ProductFormValues>(
    key: K,
    value: ProductFormValues[K],
  ) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    const payload = {
      sku: values.sku,
      productName: values.productName === "" ? null : values.productName,
      description: values.description,
      htsCode: values.htsCode,
      countryOfOrigin: values.countryOfOrigin,
      quantity: values.quantity,
      unitOfMeasure: values.unitOfMeasure,
      unitPrice: values.unitPrice,
      grossWeight: values.grossWeight === "" ? null : values.grossWeight,
      netWeight: values.netWeight === "" ? null : values.netWeight,
      notes: values.notes,
    };

    const parsed = createProductSchema.safeParse(payload);
    if (!parsed.success) {
      const nextErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!nextErrors[key]) {
          nextErrors[key] = issue.message;
        }
      }
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    // Send major-unit price; backend schema converts to minor units.
    await onSubmit({
      ...payload,
      quantity: Number(values.quantity),
      unitPrice: Number(values.unitPrice),
      grossWeight:
        values.grossWeight === "" ? null : Number(values.grossWeight),
      netWeight: values.netWeight === "" ? null : Number(values.netWeight),
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {mode === "create" ? "Add product" : "Edit product"}
          </DialogTitle>
          <DialogDescription>
            Product values use the shipment currency ({currency}). Unit price is
            entered in major units.
          </DialogDescription>
        </DialogHeader>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="SKU / Item Reference" htmlFor="sku">
              <Input
                id="sku"
                value={values.sku}
                onChange={(event) => updateField("sku", event.target.value)}
                aria-invalid={Boolean(fieldErrors.sku)}
              />
              {fieldErrors.sku ? (
                <p className="text-xs text-red-600">{fieldErrors.sku}</p>
              ) : null}
            </FormField>

            <FormField label="Country of Origin" htmlFor="countryOfOrigin">
              <Input
                id="countryOfOrigin"
                value={values.countryOfOrigin}
                onChange={(event) =>
                  updateField("countryOfOrigin", event.target.value)
                }
                aria-invalid={Boolean(fieldErrors.countryOfOrigin)}
              />
              {fieldErrors.countryOfOrigin ? (
                <p className="text-xs text-red-600">
                  {fieldErrors.countryOfOrigin}
                </p>
              ) : null}
            </FormField>

            <FormField
              label="Product Name"
              htmlFor="productName"
              className="sm:col-span-2"
            >
              <Input
                id="productName"
                value={values.productName}
                onChange={(event) =>
                  updateField("productName", event.target.value)
                }
                placeholder="Optional short commercial name"
              />
            </FormField>

            <FormField
              label="Description"
              htmlFor="description"
              className="sm:col-span-2"
            >
              <Input
                id="description"
                value={values.description}
                onChange={(event) =>
                  updateField("description", event.target.value)
                }
                aria-invalid={Boolean(fieldErrors.description)}
              />
              {fieldErrors.description ? (
                <p className="text-xs text-red-600">{fieldErrors.description}</p>
              ) : null}
            </FormField>

            <FormField label="HTS Code" htmlFor="htsCode">
              <Input
                id="htsCode"
                value={values.htsCode}
                onChange={(event) => updateField("htsCode", event.target.value)}
                placeholder="Optional"
              />
            </FormField>

            <FormField label="Unit of Measure" htmlFor="unitOfMeasure">
              <Input
                id="unitOfMeasure"
                value={values.unitOfMeasure}
                onChange={(event) =>
                  updateField("unitOfMeasure", event.target.value)
                }
                aria-invalid={Boolean(fieldErrors.unitOfMeasure)}
              />
              {fieldErrors.unitOfMeasure ? (
                <p className="text-xs text-red-600">{fieldErrors.unitOfMeasure}</p>
              ) : null}
            </FormField>

            <FormField label="Quantity" htmlFor="quantity">
              <Input
                id="quantity"
                type="number"
                min="0"
                step="any"
                value={values.quantity}
                onChange={(event) => updateField("quantity", event.target.value)}
                aria-invalid={Boolean(fieldErrors.quantity)}
              />
              {fieldErrors.quantity ? (
                <p className="text-xs text-red-600">{fieldErrors.quantity}</p>
              ) : null}
            </FormField>

            <FormField label={`Unit Price (${currency})`} htmlFor="unitPrice">
              <Input
                id="unitPrice"
                type="number"
                min="0"
                step="0.01"
                value={values.unitPrice}
                onChange={(event) =>
                  updateField("unitPrice", event.target.value)
                }
                aria-invalid={Boolean(fieldErrors.unitPrice)}
              />
              {fieldErrors.unitPrice ? (
                <p className="text-xs text-red-600">{fieldErrors.unitPrice}</p>
              ) : null}
            </FormField>

            <FormField label="Gross Weight" htmlFor="grossWeight">
              <Input
                id="grossWeight"
                type="number"
                min="0"
                step="any"
                value={values.grossWeight}
                onChange={(event) =>
                  updateField("grossWeight", event.target.value)
                }
                aria-invalid={Boolean(fieldErrors.grossWeight)}
              />
              {fieldErrors.grossWeight ? (
                <p className="text-xs text-red-600">{fieldErrors.grossWeight}</p>
              ) : null}
            </FormField>

            <FormField label="Net Weight" htmlFor="netWeight">
              <Input
                id="netWeight"
                type="number"
                min="0"
                step="any"
                value={values.netWeight}
                onChange={(event) =>
                  updateField("netWeight", event.target.value)
                }
                aria-invalid={Boolean(fieldErrors.netWeight)}
              />
              {fieldErrors.netWeight ? (
                <p className="text-xs text-red-600">{fieldErrors.netWeight}</p>
              ) : null}
            </FormField>

            <FormField label="Notes" htmlFor="notes" className="sm:col-span-2">
              <Input
                id="notes"
                value={values.notes}
                onChange={(event) => updateField("notes", event.target.value)}
              />
            </FormField>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting
                ? "Saving..."
                : mode === "create"
                  ? "Add product"
                  : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
