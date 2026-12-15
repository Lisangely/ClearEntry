import type { ReactNode } from "react";
import { Link } from "react-router";
import { FileText, Package } from "lucide-react";
import {
  formatMinorAsCurrency,
  type ShipmentDetails,
} from "@clearentry/shared";
import { SummaryCard } from "@/components/summary-card";
import { DocumentComparisonPanel } from "@/features/shipments/document-comparison-panel";
import { DutyEstimationPanel } from "@/features/shipments/duty-estimation-panel";
import { HtsClassificationPanel } from "@/features/shipments/hts-classification-panel";
import { ProductCompliancePanel } from "@/features/shipments/product-compliance-panel";
import { TradeRemediesPanel } from "@/features/shipments/trade-remedies-panel";
import { transportationModeLabel } from "@/features/shipments/shipment-status";
import { cn } from "@/lib/utils";

export function DetailItem({
  label,
  value,
  className,
}: {
  label: string;
  value: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="mt-1 text-sm font-medium text-foreground break-words">
        {value || "—"}
      </dd>
    </div>
  );
}

export function DetailSection({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-xl border border-border bg-card p-5 shadow-sm",
        className,
      )}
    >
      <div className="border-b border-border pb-3">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {description ? (
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export function ShipmentOverviewTab({
  shipment,
}: {
  shipment: ShipmentDetails;
}) {
  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard
          title="Total Products"
          value={shipment.productCount}
          description="Line items linked to this shipment"
          icon={Package}
        />
        <SummaryCard
          title="Total Quantity"
          value={shipment.totalQuantity}
          description="Sum of product quantities"
          icon={Package}
        />
        <SummaryCard
          title="Total Declared Product Value"
          value={formatMinorAsCurrency(
            shipment.totalDeclaredValue,
            shipment.currency,
          )}
          description={`Declared product value in ${shipment.currency}`}
        />
        <SummaryCard
          title="Total Documents"
          value={shipment.documentCount}
          description="Files attached to this shipment"
          icon={FileText}
        />
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <DetailSection
          title="Shipment Information"
          description="Core commercial details for this import operation."
        >
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            <DetailItem label="PO Number" value={shipment.reference} />
            <DetailItem
              label="Company"
              value={
                <Link
                  to={`/companies/${shipment.company.id}`}
                  className="text-primary hover:underline"
                >
                  {shipment.company.name}
                </Link>
              }
            />
            <DetailItem
              label="Description"
              value={shipment.description}
              className="sm:col-span-2"
            />
            <DetailItem label="Docket Number" value={shipment.docketNumber} />
            <DetailItem label="Currency" value={shipment.currency} />
            <DetailItem label="Supplier / Shipper" value={shipment.supplier} />
            <DetailItem label="Consignee" value={shipment.consignee} />
            <DetailItem label="Origin Country" value={shipment.originCountry} />
            <DetailItem
              label="Destination Country"
              value={shipment.destinationCountry}
            />
            <DetailItem
              label="Transportation Mode"
              value={transportationModeLabel(shipment.transportationMode)}
            />
          </dl>
        </DetailSection>

        <DetailSection
          title="Transportation Details"
          description="Carrier references and planned transit dates."
        >
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            <DetailItem
              label="Bill of Lading / Air Waybill Number"
              value={shipment.billOfLadingNumber}
              className="sm:col-span-2"
            />
            <DetailItem
              label="Container Number"
              value={shipment.containerNumber}
              className="sm:col-span-2"
            />
            <DetailItem
              label="Estimated Departure"
              value={formatDisplayDate(shipment.estimatedDeparture)}
            />
            <DetailItem
              label="Estimated Arrival"
              value={formatDisplayDate(shipment.estimatedArrival)}
            />
            <DetailItem
              label="Created"
              value={new Date(shipment.createdAt).toLocaleString()}
            />
            <DetailItem
              label="Last updated"
              value={new Date(shipment.updatedAt).toLocaleString()}
            />
          </dl>
        </DetailSection>
      </div>
    </div>
  );
}

export function ShipmentComplianceTab({
  shipment,
}: {
  shipment: ShipmentDetails;
}) {
  return (
    <div className="space-y-10">
      <ProductCompliancePanel shipment={shipment} />
      <DocumentComparisonPanel shipment={shipment} />
      <HtsClassificationPanel shipment={shipment} />
      <DutyEstimationPanel shipment={shipment} />
      <TradeRemediesPanel shipment={shipment} />
    </div>
  );
}

function formatDisplayDate(value: string | null) {
  if (!value) {
    return null;
  }

  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}
