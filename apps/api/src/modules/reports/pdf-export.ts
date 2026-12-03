import PDFDocument from "pdfkit";
import type { ComplianceReportSnapshot } from "@clearentry/shared";

function money(value: number | null | undefined, currency: string) {
  if (value == null) return "—";
  return `${currency} ${value.toFixed(2)}`;
}

function addSectionTitle(doc: PDFKit.PDFDocument, title: string) {
  doc.moveDown(0.8);
  doc.fontSize(13).fillColor("#111827").text(title, { underline: true });
  doc.moveDown(0.3);
  doc.fontSize(9).fillColor("#374151");
}

function ensureSpace(doc: PDFKit.PDFDocument, needed = 72) {
  if (doc.y > doc.page.height - doc.page.margins.bottom - needed) {
    doc.addPage();
  }
}

export async function buildComplianceReportPdf(
  snapshot: ComplianceReportSnapshot,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      margin: 48,
      size: "LETTER",
      bufferPages: true,
      info: {
        Title: `ClearEntry Compliance Report — ${snapshot.reportInformation.shipmentReference}`,
        Author: "ClearEntry",
      },
    });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const writePageNumbers = () => {
      const pages = doc.bufferedPageRange();
      for (let i = 0; i < pages.count; i += 1) {
        doc.switchToPage(pages.start + i);
        doc
          .fontSize(8)
          .fillColor("#6b7280")
          .text(
            `Page ${i + 1} of ${pages.count}`,
            48,
            doc.page.height - 36,
            { align: "center", width: doc.page.width - 96 },
          );
      }
    };

    doc.fontSize(18).fillColor("#0f172a").text("ClearEntry", { continued: false });
    doc.fontSize(14).text("Compliance Report");
    doc.moveDown(0.4);
    doc.fontSize(9).fillColor("#374151");
    doc.text(`Shipment: ${snapshot.reportInformation.shipmentReference}`);
    doc.text(`Company: ${snapshot.reportInformation.companyName}`);
    doc.text(`Generated: ${snapshot.reportInformation.generatedAt}`);
    doc.text(`Version: ${snapshot.reportInformation.reportVersion}`);
    doc.text(
      `Internal readiness: ${snapshot.reportInformation.overallReviewStatusLabel}`,
    );
    doc.moveDown(0.5);
    doc.fillColor("#b45309").text(snapshot.reportInformation.disclaimer, {
      width: doc.page.width - 96,
    });

    addSectionTitle(doc, "1. Shipment Overview");
    const ship = snapshot.shipmentOverview;
    doc.text(`Reference: ${ship.reference}`);
    doc.text(`Company: ${ship.companyName} (${ship.companyCode})`);
    doc.text(`Supplier: ${ship.supplier || "—"}`);
    doc.text(`Consignee: ${ship.consignee || "—"}`);
    doc.text(`Origin → Destination: ${ship.originCountry} → ${ship.destinationCountry}`);
    doc.text(`Mode: ${ship.transportationMode}`);
    doc.text(`Status: ${ship.shipmentStatus}`);
    doc.text(`BOL/AWB: ${ship.billOfLadingNumber || "—"}`);
    doc.text(`Container: ${ship.containerNumber || "—"}`);

    addSectionTitle(doc, "2. Product Summary");
    doc.text(
      `Totals: qty ${snapshot.productSummary.totalQuantity}, declared value ${money(snapshot.productSummary.totalDeclaredValue, snapshot.productSummary.currency)}`,
    );
    doc.text(snapshot.productSummary.note);
    for (const product of snapshot.productSummary.products) {
      ensureSpace(doc, 48);
      doc.text(
        `${product.sku} | ${product.description} | HTS ${product.htsCode || "—"} | ${product.countryOfOrigin} | qty ${product.quantity} | ${money(product.declaredProductValue, snapshot.productSummary.currency)}`,
      );
    }
    if (snapshot.productSummary.products.length === 0) {
      doc.text("Not Reviewed — no products.");
    }

    addSectionTitle(doc, "3. Documents");
    for (const document of snapshot.documentSummary.documents) {
      ensureSpace(doc);
      doc.text(
        `${document.filename} | ${document.documentType} | uploaded ${document.uploadedAt} | extraction ${document.extractionStatus} | review ${document.reviewStatus}`,
      );
    }
    if (snapshot.documentSummary.documents.length === 0) {
      doc.text("Not Reviewed — no documents.");
    }

    addSectionTitle(doc, "4. Document Matching");
    const match = snapshot.documentMatching;
    doc.text(`Status: ${match.statusLabel}`);
    if (match.available) {
      doc.text(`Matched lines: ${match.matchedLines}`);
      doc.text(`Quantity mismatches: ${match.quantityMismatches}`);
      doc.text(`Missing products: ${match.missingProducts}`);
      doc.text(`Outstanding discrepancies: ${match.outstandingDiscrepancies}`);
      doc.text(`Resolved findings: ${match.resolvedFindings}`);
    }

    addSectionTitle(doc, "5. HTS Classification Review");
    doc.text(`Status: ${snapshot.htsClassificationReview.statusLabel}`);
    for (const product of snapshot.htsClassificationReview.products) {
      ensureSpace(doc);
      doc.text(
        `${product.sku} | ${product.htsCode || "—"} | ${product.officialDescription || "—"} | ${product.editionLabel || "—"} | validation ${product.validationStatus} | review ${product.reviewStatus}`,
      );
    }

    addSectionTitle(doc, "6. Duty Estimation");
    doc.text(`Label: ${snapshot.dutyEstimation.estimateLabel}`);
    doc.text(
      `Estimated base duty total: ${money(snapshot.dutyEstimation.estimatedBaseDutyTotal, snapshot.dutyEstimation.currency)}`,
    );
    for (const product of snapshot.dutyEstimation.products) {
      ensureSpace(doc);
      doc.text(
        `${product.sku} | ${product.htsCode} | customs ${money(product.customsValue, snapshot.dutyEstimation.currency)} | rate ${product.baseDutyRate || "—"} | base ${money(product.estimatedBaseDuty, snapshot.dutyEstimation.currency)} | status ${product.calculationStatus}`,
      );
    }

    addSectionTitle(doc, "7. Additional Tariffs & AD/CVD");
    doc.text(`Status: ${snapshot.additionalTariffsAndAdcvd.statusLabel}`);
    for (const product of snapshot.additionalTariffsAndAdcvd.products) {
      ensureSpace(doc);
      doc.text(
        `${product.sku} | additional ${product.additionalTariffStatus} | AD/CVD ${product.adcvdStatus} | unresolved ${product.unresolvedFindings}`,
      );
    }

    addSectionTitle(doc, "8. Outstanding Findings");
    if (snapshot.outstandingFindings.length === 0) {
      doc.text("No outstanding findings recorded in this snapshot.");
    } else {
      for (const finding of snapshot.outstandingFindings) {
        ensureSpace(doc);
        doc.text(
          `[${finding.severity}] ${finding.findingType} | ${finding.entityLabel} | ${finding.description} | ${finding.status}`,
        );
      }
    }

    addSectionTitle(doc, "9. Final Review Summary");
    doc.text(`Readiness: ${snapshot.finalReviewSummary.readinessLabel}`);
    doc.text(
      `Unresolved findings: ${snapshot.finalReviewSummary.unresolvedFindingsCount}`,
    );
    doc.text(
      `Pending: ${snapshot.finalReviewSummary.pendingReviews.join("; ") || "—"}`,
    );
    doc.text(
      `Missing: ${snapshot.finalReviewSummary.missingInformation.join("; ") || "—"}`,
    );
    doc.moveDown();
    doc.fillColor("#6b7280").fontSize(8).text(
      "This report is an internal ClearEntry workflow artifact and not an official customs certification.",
    );

    writePageNumbers();
    doc.end();
  });
}
