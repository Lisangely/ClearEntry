import { useEffect, useState, type FormEvent } from "react";
import {
  COMPANY_STATUSES,
  createCompanySchema,
  type Company,
  type CompanyStatus,
  type CreateCompanyInput,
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
import { companyStatusLabel } from "@/features/companies/company-status";

export type CompanyFormValues = {
  name: string;
  code: string;
  contactName: string;
  contactEmail: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  country: string;
  status: CompanyStatus;
};

const emptyValues: CompanyFormValues = {
  name: "",
  code: "",
  contactName: "",
  contactEmail: "",
  phone: "",
  address: "",
  city: "",
  state: "",
  country: "",
  status: "active",
};

function toFormValues(company?: Company | null): CompanyFormValues {
  if (!company) {
    return emptyValues;
  }

  return {
    name: company.name,
    code: company.code,
    contactName: company.contactName ?? "",
    contactEmail: company.contactEmail ?? "",
    phone: company.phone ?? "",
    address: company.address ?? "",
    city: company.city ?? "",
    state: company.state ?? "",
    country: company.country,
    status: company.status,
  };
}

interface CompanyFormDialogProps {
  open: boolean;
  mode: "create" | "edit";
  company?: Company | null;
  submitting?: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (values: CreateCompanyInput) => Promise<void> | void;
}

export function CompanyFormDialog({
  open,
  mode,
  company,
  submitting = false,
  onOpenChange,
  onSubmit,
}: CompanyFormDialogProps) {
  const [values, setValues] = useState<CompanyFormValues>(emptyValues);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setValues(toFormValues(company));
      setFieldErrors({});
    }
  }, [open, company]);

  function updateField<K extends keyof CompanyFormValues>(
    key: K,
    value: CompanyFormValues[K],
  ) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const parsed = createCompanySchema.safeParse(values);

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
      <DialogContent className="sm:max-w-2xl" showCloseButton>
        <DialogHeader>
          <DialogTitle>
            {mode === "create" ? "Create company" : "Edit company"}
          </DialogTitle>
          <DialogDescription>
            {mode === "create"
              ? "Add a company profile to ClearEntry. Company codes must be unique."
              : "Update company profile details. Changing the code still requires uniqueness."}
          </DialogDescription>
        </DialogHeader>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Company Name" htmlFor="company-name">
              <Input
                id="company-name"
                value={values.name}
                onChange={(event) => updateField("name", event.target.value)}
                aria-invalid={Boolean(fieldErrors.name)}
              />
              {fieldErrors.name ? (
                <p className="text-xs text-red-600">{fieldErrors.name}</p>
              ) : null}
            </FormField>

            <FormField label="Company Code" htmlFor="company-code">
              <Input
                id="company-code"
                value={values.code}
                onChange={(event) => updateField("code", event.target.value)}
                aria-invalid={Boolean(fieldErrors.code)}
              />
              {fieldErrors.code ? (
                <p className="text-xs text-red-600">{fieldErrors.code}</p>
              ) : null}
            </FormField>

            <FormField label="Contact Name" htmlFor="contact-name">
              <Input
                id="contact-name"
                value={values.contactName}
                onChange={(event) =>
                  updateField("contactName", event.target.value)
                }
              />
            </FormField>

            <FormField label="Contact Email" htmlFor="contact-email">
              <Input
                id="contact-email"
                type="email"
                value={values.contactEmail}
                onChange={(event) =>
                  updateField("contactEmail", event.target.value)
                }
                aria-invalid={Boolean(fieldErrors.contactEmail)}
              />
              {fieldErrors.contactEmail ? (
                <p className="text-xs text-red-600">{fieldErrors.contactEmail}</p>
              ) : null}
            </FormField>

            <FormField label="Phone" htmlFor="phone">
              <Input
                id="phone"
                value={values.phone}
                onChange={(event) => updateField("phone", event.target.value)}
              />
            </FormField>

            <FormField label="Country" htmlFor="country">
              <Input
                id="country"
                value={values.country}
                onChange={(event) => updateField("country", event.target.value)}
                aria-invalid={Boolean(fieldErrors.country)}
              />
              {fieldErrors.country ? (
                <p className="text-xs text-red-600">{fieldErrors.country}</p>
              ) : null}
            </FormField>

            <FormField label="Address" htmlFor="address" className="sm:col-span-2">
              <Input
                id="address"
                value={values.address}
                onChange={(event) => updateField("address", event.target.value)}
              />
            </FormField>

            <FormField label="City" htmlFor="city">
              <Input
                id="city"
                value={values.city}
                onChange={(event) => updateField("city", event.target.value)}
              />
            </FormField>

            <FormField label="State" htmlFor="state">
              <Input
                id="state"
                value={values.state}
                onChange={(event) => updateField("state", event.target.value)}
              />
            </FormField>

            <FormField label="Status" htmlFor="status">
              <Select
                id="status"
                value={values.status}
                onChange={(event) =>
                  updateField("status", event.target.value as CompanyStatus)
                }
              >
                {COMPANY_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {companyStatusLabel(status)}
                  </option>
                ))}
              </Select>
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
                  ? "Create company"
                  : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
