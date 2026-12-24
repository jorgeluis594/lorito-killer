"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import { usePathname } from "next/navigation";
import { useFeatureEnabled } from "@/feature-flags/client";
import { hasPermission } from "@/authorization/helpers";
import type { UserRole } from "@/authorization/types";

type NavEntry = { title: string; href: string; visible: boolean };

export default function NavItems({ role }: { role: UserRole }) {
  const path = usePathname();
  const restaurantsEnabled = useFeatureEnabled("restaurants");
  const canReadCompany = hasPermission(role, "company", "read");
  const isAdmin = role === "ADMIN";

  const entries: NavEntry[] = [
    { title: "Perfil", href: "/dashboard/settings", visible: canReadCompany },
    {
      title: "Empresa",
      href: "/dashboard/settings/company",
      visible: canReadCompany,
    },
    {
      title: "Features",
      href: "/dashboard/settings/features",
      visible: canReadCompany,
    },
    {
      title: "Sellers",
      href: "/dashboard/settings/sellers",
      visible: canReadCompany,
    },
    {
      title: "Modificadores",
      href: "/dashboard/settings/modifiers",
      visible: hasPermission(role, "products", "update"),
    },
    {
      title: "Mesas",
      href: "/dashboard/tables/configure",
      visible: isAdmin && restaurantsEnabled,
    },
    {
      title: "Impresión",
      href: "/dashboard/settings/printing",
      visible: isAdmin,
    },
  ];
  const visibleItems = entries.filter((entry) => entry.visible);

  return (
    <nav className="flex flex-wrap gap-2 lg:flex-col lg:flex-nowrap">
      {visibleItems.map((item) => {
        return (
          item.href && (
            <Link key={item.href} href={item.href}>
              <span
                className={cn(
                  "group flex items-center rounded-md px-3 py-2 text-sm font-medium hover:bg-accent hover:text-accent-foreground",
                  path === item.href ? "bg-accent" : "transparent",
                )}
              >
                <span>{item.title}</span>
              </span>
            </Link>
          )
        );
      })}
    </nav>
  );
}
