import { Link } from "react-router";
import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ReportBugDialog } from "@/components/report-bug-dialog";
import { VersionBadge } from "@/components/version-badge";
import { getNavItemByPath } from "@/lib/navigation";
import { cn } from "@/lib/utils";

interface TopbarProps {
  pathname: string;
  onMenuClick: () => void;
  className?: string;
  versionLabel?: string | null;
  versionChannel?: "local" | "beta" | "production";
  buildId?: string | null;
}

export function Topbar({
  pathname,
  onMenuClick,
  className,
  versionLabel,
  versionChannel = "local",
  buildId,
}: TopbarProps) {
  const current = getNavItemByPath(pathname);
  const isCompanyDetail = /^\/companies\/[^/]+$/.test(pathname);
  const isShipmentDetail = /^\/shipments\/[^/]+$/.test(pathname);

  return (
    <header
      className={cn(
        "sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur",
        className,
      )}
    >
      <div className="flex h-16 items-center gap-4 px-4 sm:px-6">
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          className="lg:hidden"
          onClick={onMenuClick}
          aria-label="Open navigation"
        >
          <Menu className="size-4" />
        </Button>

        <div className="min-w-0 flex-1">
          <nav aria-label="Breadcrumb" className="mb-0.5">
            <ol className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <li>
                <Link to="/" className="hover:text-foreground">
                  ClearEntry
                </Link>
              </li>
              <li aria-hidden="true">/</li>
              {isCompanyDetail ? (
                <>
                  <li>
                    <Link to="/companies" className="hover:text-foreground">
                      Companies
                    </Link>
                  </li>
                  <li aria-hidden="true">/</li>
                  <li className="truncate text-foreground">Details</li>
                </>
              ) : isShipmentDetail ? (
                <>
                  <li>
                    <Link to="/shipments" className="hover:text-foreground">
                      Shipments
                    </Link>
                  </li>
                  <li aria-hidden="true">/</li>
                  <li className="truncate text-foreground">Details</li>
                </>
              ) : (
                <li className="truncate text-foreground">{current.title}</li>
              )}
            </ol>
          </nav>
          <h2 className="truncate text-base font-semibold text-foreground">
            {isCompanyDetail
              ? "Company details"
              : isShipmentDetail
                ? "Shipment details"
                : current.title}
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <ReportBugDialog buildId={buildId} triggerClassName="hidden sm:inline-flex" />
          <VersionBadge
            label={versionLabel ?? "ClearEntry Local — loading…"}
            channel={versionChannel}
          />
        </div>
      </div>
    </header>
  );
}
