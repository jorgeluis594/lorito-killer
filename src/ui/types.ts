import { Icons } from "@/shared/icons";
import type { Resource, Action } from "@/authorization/types";
import type { FeatureKey } from "@/feature-flags";

export interface NavItem {
  title: string;
  href?: string;
  disabled?: boolean;
  external?: boolean;
  icon?: keyof typeof Icons;
  label?: string;
  description?: string;
  permission?: { resource: Resource; action: Action };
  feature?: FeatureKey;
  /** Entrada que además depende de una condición calculada en el servidor. */
  visibleWhen?: "collectibleOrders";
}

export interface NavItemWithChildren extends NavItem {
  items: NavItemWithChildren[];
}

export interface NavItemWithOptionalChildren extends NavItem {
  items?: NavItemWithChildren[];
}

export interface FooterItem {
  title: string;
  items: {
    title: string;
    href: string;
    external?: boolean;
  }[];
}

export type MainNavItem = NavItemWithOptionalChildren;

export type SidebarNavItem = NavItemWithChildren;
