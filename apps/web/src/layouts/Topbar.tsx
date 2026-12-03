import { Link } from "react-router";
import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getNavItemByPath } from "@/lib/navigation";
import { cn } from "@/lib/utils";

interface TopbarProps {
  pathname: string;
  onMenuClick: () => void;
  className?: string;
}

export function Topbar({ pathname, onMenuClick, className }: TopbarProps) {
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
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
            <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
            Local
          </span>
        </div>
      </div>
    </header>
  );
}
