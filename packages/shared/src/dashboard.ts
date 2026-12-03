import type { DocumentType } from "./documents";
import type { ShipmentStatus } from "./shipments";

export interface DashboardTotals {
  companies: number;
  shipments: number;
  activeShipments: number;
  underReviewShipments: number;
  documents: number;
}

export interface DashboardStatusCount {
  status: ShipmentStatus;
  count: number;
}

export interface DashboardRecentShipment {
  id: string;
  reference: string;
  company: {
    id: string;
    name: string;
    code: string;
  };
  originCountry: string;
  destinationCountry: string;
  status: ShipmentStatus;
  createdAt: string;
}

export interface DashboardShipmentActivity {
  id: string;
  kind: "shipment_created";
  shipmentId: string;
  reference: string;
  companyName: string;
  status: ShipmentStatus;
  occurredAt: string;
}

export interface DashboardDocumentActivity {
  id: string;
  kind: "document_uploaded";
  documentId: string;
  shipmentId: string;
  filename: string;
  documentType: DocumentType;
  shipmentReference: string;
  companyName: string;
  occurredAt: string;
}

export type DashboardActivityItem =
  | DashboardShipmentActivity
  | DashboardDocumentActivity;

export interface DashboardSummary {
  totals: DashboardTotals;
  statusDistribution: DashboardStatusCount[];
  recentShipments: DashboardRecentShipment[];
  recentActivity: DashboardActivityItem[];
}

export interface DashboardSummaryResponse {
  data: DashboardSummary;
}
