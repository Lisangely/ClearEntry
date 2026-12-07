import { NavLink, useNavigate } from "react-router";
import { LogOut, ShieldCheck, X } from "lucide-react";
import { useAuth } from "@/auth/auth-context";
import { Button } from "@/components/ui/button";
import { ReportBugDialog } from "@/components/report-bug-dialog";
import { navItems } from "@/lib/navigation";
import { cn } from "@/lib/utils";

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  versionLabel?: string | null;
  buildId?: string | null;
}

export function Sidebar({
  open,
  onClose,
  versionLabel,
  buildId,
}: SidebarProps) {
  const navigate = useNavigate();
  const { session, authRequired, signOut } = useAuth();

  return (
    <>
      <div
        className={cn(
          "fixed inset-0 z-40 bg-slate-950/40 transition-opacity lg:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-72 flex-col bg-sidebar text-sidebar-foreground transition-transform duration-200 lg:static lg:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-sidebar-border px-5">
          <div className="flex items-center gap-3">
            <div className="flex size-9 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
              <ShieldCheck className="size-5" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold tracking-wide">ClearEntry</p>
              <p className="text-[11px] text-sidebar-muted">
                Customs compliance
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-sidebar-foreground hover:bg-sidebar-accent lg:hidden"
            onClick={onClose}
            aria-label="Close navigation"
          >
            <X className="size-4" />
          </Button>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Main">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.href}
                to={item.href}
                end={item.href === "/"}
                onClick={onClose}
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-sidebar-accent text-sidebar-accent-foreground shadow-sm"
                      : "text-sidebar-muted hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
                  )
                }
              >
                <Icon className="size-4 shrink-0" aria-hidden="true" />
                <span>{item.title}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-sidebar-border px-5 py-4">
          <ReportBugDialog
            buildId={buildId}
            triggerClassName="w-full justify-start border-sidebar-border bg-transparent text-sidebar-foreground hover:bg-sidebar-accent sm:hidden"
          />
          {session ? (
            <Button
              type="button"
              variant="ghost"
              className="w-full justify-start gap-2 border border-sidebar-border bg-transparent text-sidebar-foreground hover:bg-sidebar-accent"
              onClick={() => {
                void (async () => {
                  await signOut();
                  if (authRequired) {
                    navigate("/login", { replace: true });
                  }
                })();
              }}
            >
              <LogOut className="size-4" aria-hidden="true" />
              Sign out
            </Button>
          ) : null}
          <p className="text-xs text-sidebar-muted">
            {versionLabel ?? "ClearEntry Local"}
          </p>
        </div>
      </aside>
    </>
  );
}
