import {
  BookOpen,
  Building2,
  FileText,
  LayoutDashboard,
  Library,
  Settings,
  Ship,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
}

export const navItems: NavItem[] = [
  { title: "Dashboard", href: "/", icon: LayoutDashboard },
  { title: "Companies", href: "/companies", icon: Building2 },
  { title: "Shipments", href: "/shipments", icon: Ship },
  { title: "Documents", href: "/documents", icon: FileText },
  { title: "HTS Reference", href: "/hts", icon: BookOpen },
  { title: "Verified Classifications", href: "/verified-classifications", icon: Library },
  { title: "Settings", href: "/settings", icon: Settings },
];

export function getNavItemByPath(pathname: string): NavItem {
  const exact = navItems.find((item) => item.href === pathname);
  if (exact) {
    return exact;
  }

  const nested = navItems
    .filter((item) => item.href !== "/")
    .find((item) => pathname.startsWith(item.href));

  return nested ?? navItems[0];
}
