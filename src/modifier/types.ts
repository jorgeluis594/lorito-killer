import type { Prisma } from "@prisma/client";

/** Lo que elige el cliente para una línea: un modificador, una opción y cuántas veces. */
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

/** Modificador asignado a un producto, con sus opciones, para vender. */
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

/** Modificador gestionado por la integración (`externalRef` no nulo). */
export type ManagedModifier = Omit<SaleModifier, "productId" | "externalRef"> &
  Readonly<{ externalRef: string; productIds: string[] }>;

/** Fila del catálogo de Configuración. */
export type CatalogModifier = Omit<SaleModifier, "productId"> &
  Readonly<{ productCount: number; updatedAt: Date }>;
