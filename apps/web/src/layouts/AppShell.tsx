import { useState } from "react";
import { Outlet, useLocation } from "react-router";
import { SoftUpdateBanner } from "@/components/soft-update-banner";
import { useAppVersion, useSoftUpdateBanner } from "@/hooks/useAppVersion";
import { Sidebar } from "@/layouts/Sidebar";
import { Topbar } from "@/layouts/Topbar";

export function AppShell() {
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const versionState = useAppVersion();
  const buildId =
    versionState.status === "ready" ? versionState.version.buildId : null;
  const softUpdate = useSoftUpdateBanner(buildId);

  return (
    <div className="min-h-screen bg-background lg:flex">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        versionLabel={
          versionState.status === "ready" ? versionState.version.label : null
        }
        buildId={buildId}
      />
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        <SoftUpdateBanner
          visible={softUpdate.updateAvailable}
          latestLabel={softUpdate.latest?.label}
          onReload={softUpdate.reload}
          onDismiss={softUpdate.dismiss}
        />
        <Topbar
          pathname={location.pathname}
          onMenuClick={() => setSidebarOpen(true)}
          versionLabel={
            versionState.status === "ready" ? versionState.version.label : null
          }
          versionChannel={
            versionState.status === "ready"
              ? versionState.version.channel
              : "local"
          }
          buildId={buildId}
        />
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto w-full max-w-7xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
