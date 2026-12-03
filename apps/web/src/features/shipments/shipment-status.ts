import type { ShipmentStatus, TransportationMode } from "@clearentry/shared";
import type { StatusTone } from "@/components/status-badge";

export function shipmentStatusTone(status: ShipmentStatus): StatusTone {
  switch (status) {
    case "draft":
      return "neutral";
    case "in_progress":
      return "info";
    case "under_review":
      return "warning";
    case "completed":
      return "success";
    case "cancelled":
      return "danger";
    default:
      return "neutral";
  }
}

export function shipmentStatusLabel(status: ShipmentStatus) {
  switch (status) {
    case "draft":
      return "Draft";
    case "in_progress":
      return "In Progress";
    case "under_review":
      return "Under Review";
    case "completed":
      return "Completed";
    case "cancelled":
      return "Cancelled";
    default:
      return status;
  }
}

export function transportationModeLabel(mode: TransportationMode) {
  switch (mode) {
    case "ocean":
      return "Ocean";
    case "air":
      return "Air";
    case "truck":
      return "Truck";
    case "rail":
      return "Rail";
    case "other":
      return "Other";
    default:
      return mode;
  }
}
