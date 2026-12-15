import { useEffect, useState, type FormEvent } from "react";
import {
  SHIPMENT_STATUSES,
  TRANSPORTATION_MODES,
  createShipmentSchema,
  type Company,
  type CreateShipmentInput,
  type Shipment,
  type ShipmentStatus,
  type TransportationMode,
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
import { Select } from "@/components/ui/select";
import {
  shipmentStatusLabel,
  transportationModeLabel,
} from "@/features/shipments/shipment-status";

export type ShipmentFormValues = {
  reference: string;
  companyId: string;
  description: string;
  docketNumber: string;
  originCountry: string;
  destinationCountry: string;
  supplier: string;
  consignee: string;
  transportationMode: TransportationMode;
  billOfLadingNumber: string;
  containerNumber: string;
  estimatedDeparture: string;
  estimatedArrival: string;
  currency: string;
  status: ShipmentStatus;
};

const emptyValues: ShipmentFormValues = {
  reference: "",
  companyId: "",
  description: "",
  docketNumber: "",
  originCountry: "TBD",
  destinationCountry: "US",
  supplier: "",
  consignee: "",
  transportationMode: "ocean",
  billOfLadingNumber: "",
  containerNumber: "",
  estimatedDeparture: "",
  estimatedArrival: "",
  currency: "USD",
  status: "draft",
};

function toFormValues(
  shipment?: Shipment | null,
  defaultCompanyId?: string,
): ShipmentFormValues {
  if (!shipment) {
    return {
      ...emptyValues,
      companyId: defaultCompanyId ?? "",
    };
  }

  return {
    reference: shipment.reference,
    companyId: shipment.companyId,
    description: shipment.description ?? "",
    docketNumber: shipment.docketNumber ?? "",
    originCountry: shipment.originCountry,
    destinationCountry: shipment.destinationCountry,
    supplier: shipment.supplier ?? "",
    consignee: shipment.consignee ?? "",
    transportationMode: shipment.transportationMode,
    billOfLadingNumber: shipment.billOfLadingNumber ?? "",
    containerNumber: shipment.containerNumber ?? "",
    estimatedDeparture: shipment.estimatedDeparture ?? "",
    estimatedArrival: shipment.estimatedArrival ?? "",
    currency: shipment.currency,
    status: shipment.status,
  };
}

interface ShipmentFormDialogProps {
  open: boolean;
  mode: "create" | "edit";
  shipment?: Shipment | null;
  companies: Company[];
  defaultCompanyId?: string;
  submitting?: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (values: CreateShipmentInput) => Promise<void> | void;
}

export function ShipmentFormDialog({
  open,
  mode,
  shipment,
  companies,
  defaultCompanyId,
  submitting = false,
  onOpenChange,
  onSubmit,
}: ShipmentFormDialogProps) {
  const [values, setValues] = useState<ShipmentFormValues>(emptyValues);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const isCreate = mode === "create";

  useEffect(() => {
    if (open) {
      setValues(toFormValues(shipment, defaultCompanyId));
      setFieldErrors({});
    }
  }, [open, shipment, defaultCompanyId]);

  function updateField<K extends keyof ShipmentFormValues>(
    key: K,
    value: ShipmentFormValues[K],
  ) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = createShipmentSchema.safeParse(values);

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
    await onSubmit(parsed.data);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={
          isCreate
            ? "max-h-[90vh] overflow-y-auto sm:max-w-lg"
            : "max-h-[90vh] overflow-y-auto sm:max-w-3xl"
        }
      >
        <DialogHeader>
          <DialogTitle>
            {isCreate ? "Create shipment" : "Edit shipment"}
          </DialogTitle>
          <DialogDescription>
            {isCreate
              ? "Enter the PO Number and company. Advanced logistics fields can be completed later when editing."
              : "Update shipment details. PO Number must remain unique."}
          </DialogDescription>
        </DialogHeader>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="PO Number" htmlFor="reference">
              <Input
                id="reference"
                value={values.reference}
                onChange={(event) => updateField("reference", event.target.value)}
                aria-invalid={Boolean(fieldErrors.reference)}
                placeholder="PO or shipment reference"
              />
              {fieldErrors.reference ? (
                <p className="text-xs text-red-600">{fieldErrors.reference}</p>
              ) : null}
            </FormField>

            <FormField label="Company" htmlFor="companyId">
              <Select
                id="companyId"
                value={values.companyId}
                onChange={(event) => updateField("companyId", event.target.value)}
                aria-invalid={Boolean(fieldErrors.companyId)}
              >
                <option value="">Select a company</option>
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name} ({company.code})
                  </option>
                ))}
              </Select>
              {fieldErrors.companyId ? (
                <p className="text-xs text-red-600">{fieldErrors.companyId}</p>
              ) : null}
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
                placeholder="Optional"
              />
            </FormField>

            <FormField label="Docket Number" htmlFor="docketNumber">
              <Input
                id="docketNumber"
                value={values.docketNumber}
                onChange={(event) =>
                  updateField("docketNumber", event.target.value)
                }
                placeholder="Optional"
              />
            </FormField>

            <FormField label="Currency" htmlFor="currency">
              <Input
                id="currency"
                value={values.currency}
                onChange={(event) => updateField("currency", event.target.value)}
                aria-invalid={Boolean(fieldErrors.currency)}
                readOnly={isCreate}
                className={isCreate ? "bg-muted/40" : undefined}
              />
              {fieldErrors.currency ? (
                <p className="text-xs text-red-600">{fieldErrors.currency}</p>
              ) : null}
              {isCreate ? (
                <p className="text-[11px] text-muted-foreground">
                  Defaults to USD. Change later in Edit shipment if needed.
                </p>
              ) : null}
            </FormField>

            {!isCreate ? (
              <>
                <FormField label="Origin Country" htmlFor="originCountry">
                  <Input
                    id="originCountry"
                    value={values.originCountry}
                    onChange={(event) =>
                      updateField("originCountry", event.target.value)
                    }
                    aria-invalid={Boolean(fieldErrors.originCountry)}
                  />
                  {fieldErrors.originCountry ? (
                    <p className="text-xs text-red-600">
                      {fieldErrors.originCountry}
                    </p>
                  ) : null}
                </FormField>

                <FormField
                  label="Destination Country"
                  htmlFor="destinationCountry"
                >
                  <Input
                    id="destinationCountry"
                    value={values.destinationCountry}
                    onChange={(event) =>
                      updateField("destinationCountry", event.target.value)
                    }
                    aria-invalid={Boolean(fieldErrors.destinationCountry)}
                  />
                  {fieldErrors.destinationCountry ? (
                    <p className="text-xs text-red-600">
                      {fieldErrors.destinationCountry}
                    </p>
                  ) : null}
                </FormField>

                <FormField label="Supplier / Shipper" htmlFor="supplier">
                  <Input
                    id="supplier"
                    value={values.supplier}
                    onChange={(event) =>
                      updateField("supplier", event.target.value)
                    }
                  />
                </FormField>

                <FormField label="Consignee" htmlFor="consignee">
                  <Input
                    id="consignee"
                    value={values.consignee}
                    onChange={(event) =>
                      updateField("consignee", event.target.value)
                    }
                  />
                </FormField>

                <FormField
                  label="Transportation Mode"
                  htmlFor="transportationMode"
                >
                  <Select
                    id="transportationMode"
                    value={values.transportationMode}
                    onChange={(event) =>
                      updateField(
                        "transportationMode",
                        event.target.value as TransportationMode,
                      )
                    }
                  >
                    {TRANSPORTATION_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {transportationModeLabel(mode)}
                      </option>
                    ))}
                  </Select>
                </FormField>

                <FormField
                  label="Bill of Lading / Air Waybill"
                  htmlFor="billOfLadingNumber"
                >
                  <Input
                    id="billOfLadingNumber"
                    value={values.billOfLadingNumber}
                    onChange={(event) =>
                      updateField("billOfLadingNumber", event.target.value)
                    }
                  />
                </FormField>

                <FormField label="Container Number" htmlFor="containerNumber">
                  <Input
                    id="containerNumber"
                    value={values.containerNumber}
                    onChange={(event) =>
                      updateField("containerNumber", event.target.value)
                    }
                  />
                </FormField>

                <FormField
                  label="Estimated Departure"
                  htmlFor="estimatedDeparture"
                >
                  <Input
                    id="estimatedDeparture"
                    type="date"
                    value={values.estimatedDeparture}
                    onChange={(event) =>
                      updateField("estimatedDeparture", event.target.value)
                    }
                  />
                </FormField>

                <FormField label="Estimated Arrival" htmlFor="estimatedArrival">
                  <Input
                    id="estimatedArrival"
                    type="date"
                    value={values.estimatedArrival}
                    onChange={(event) =>
                      updateField("estimatedArrival", event.target.value)
                    }
                  />
                </FormField>

                <FormField label="Status" htmlFor="status">
                  <Select
                    id="status"
                    value={values.status}
                    onChange={(event) =>
                      updateField("status", event.target.value as ShipmentStatus)
                    }
                  >
                    {SHIPMENT_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {shipmentStatusLabel(status)}
                      </option>
                    ))}
                  </Select>
                </FormField>
              </>
            ) : null}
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
                : isCreate
                  ? "Create shipment"
                  : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
