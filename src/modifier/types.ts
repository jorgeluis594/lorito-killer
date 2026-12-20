import type { Prisma } from "@prisma/client";

export type ModifierSelectionInput = Readonly<{
  modifierId: string;
  optionId?: string;
  quantity: number;
}>;

export type ModifierOptionView = Readonly<{
  id: string;
  name: string;
  cost: Prisma.Decimal;
  implicit: boolean;
  active: boolean;
  sortOrder: number;
  externalRef: string | null;
}>;

export type SaleModifier = Readonly<{
  id: string;
  productId: string;
  name: string;
  minSelect: number;
  maxSelect: number | null;
  active: boolean;
  sortOrder: number;
  externalRef: string | null;
  options: ReadonlyArray<ModifierOptionView>;
}>;

export type ManagedModifier = Omit<SaleModifier, "productId" | "externalRef"> &
  Readonly<{ externalRef: string; productIds: string[] }>;

export type CatalogModifier = Omit<SaleModifier, "productId"> &
  Readonly<{ productCount: number; updatedAt: Date }>;
