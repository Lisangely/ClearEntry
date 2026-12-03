import type { CompanyStatus } from "@clearentry/shared";
import type { StatusTone } from "@/components/status-badge";

export function companyStatusTone(status: CompanyStatus): StatusTone {
  switch (status) {
    case "active":
      return "success";
    case "inactive":
      return "warning";
    case "archived":
      return "neutral";
    default:
      return "neutral";
  }
}

export function companyStatusLabel(status: CompanyStatus) {
  switch (status) {
    case "active":
      return "Active";
    case "inactive":
      return "Inactive";
    case "archived":
      return "Archived";
    default:
      return status;
  }
}
