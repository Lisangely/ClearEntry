export const API_SERVICE_NAME = "clearentry-api";

export type HealthStatus = "ok" | "degraded";
export type DatabaseStatus = "connected" | "unavailable";

export interface HealthResponse {
  status: HealthStatus;
  service: typeof API_SERVICE_NAME;
  database: DatabaseStatus;
  version?: import("./version").AppVersionInfo;
}

export * from "./version";
export * from "./audit";
export * from "./companies";
export * from "./comparisons";
export * from "./compliance-reports";
export * from "./dashboard";
export * from "./documents";
export * from "./duties";
export * from "./extractions";
export * from "./hts";
export * from "./hts-assigned-validation";
export * from "./hts-recommendations";
export * from "./hts-auto-approval";
export * from "./returned-goods";
export * from "./client-hts-references";
export * from "./continuous-learning";
export * from "./learning-layout";
export * from "./cbp-rulings";
export * from "./classification-research";
export * from "./classification-clarification";
export * from "./verified-classifications";
export * from "./product-web-research";
export * from "./money";
export * from "./packing-lists";
export * from "./products";
export * from "./product-compliance";
export * from "./shipments";
export * from "./trade-remedies";
export * from "./transport-documents";
export * from "./transport-apply";
export * from "./source-location";
export * from "./manual-mapping";
