import { Navigate, Route, Routes } from "react-router";
import { RequireAuth } from "@/auth/require-auth";
import { AppShell } from "@/layouts/AppShell";
import { CompaniesPage } from "@/pages/CompaniesPage";
import { CompanyDetailPage } from "@/pages/CompanyDetailPage";
import { DashboardPage } from "@/pages/DashboardPage";
import { DocumentsPage } from "@/pages/DocumentsPage";
import { LoginPage } from "@/pages/LoginPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { HtsClassificationReviewPage } from "@/pages/HtsClassificationReviewPage";
import { HtsRecommendationPage } from "@/pages/HtsRecommendationPage";
import { HtsReferencePage } from "@/pages/HtsReferencePage";
import { InvoiceExtractionReviewPage } from "@/pages/InvoiceExtractionReviewPage";
import { PackingListReviewPage } from "@/pages/PackingListReviewPage";
import { ShipmentDetailPage } from "@/pages/ShipmentDetailPage";
import { ShipmentsPage } from "@/pages/ShipmentsPage";
import { TransportDocumentReviewPage } from "@/pages/TransportDocumentReviewPage";
import { VerifiedClassificationsPage } from "@/pages/VerifiedClassificationsPage";

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          <Route index element={<DashboardPage />} />
          <Route path="companies" element={<CompaniesPage />} />
          <Route path="companies/:companyId" element={<CompanyDetailPage />} />
          <Route path="shipments" element={<ShipmentsPage />} />
          <Route path="shipments/:shipmentId" element={<ShipmentDetailPage />} />
          <Route
            path="shipments/:shipmentId/documents/:documentId/review"
            element={<InvoiceExtractionReviewPage />}
          />
          <Route
            path="shipments/:shipmentId/documents/:documentId/packing-review"
            element={<PackingListReviewPage />}
          />
          <Route
            path="shipments/:shipmentId/documents/:documentId/transport-review"
            element={<TransportDocumentReviewPage />}
          />
          <Route
            path="shipments/:shipmentId/products/:productId/hts-review"
            element={<HtsClassificationReviewPage />}
          />
          <Route
            path="shipments/:shipmentId/products/:productId/hts-matches"
            element={<HtsRecommendationPage />}
          />
          <Route path="documents" element={<DocumentsPage />} />
          <Route path="hts" element={<HtsReferencePage />} />
          <Route
            path="verified-classifications"
            element={<VerifiedClassificationsPage />}
          />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Route>
    </Routes>
  );
}
