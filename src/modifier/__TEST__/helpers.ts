import { Prisma } from "@prisma/client";
import type {
  ManagedModifier,
  ModifierOptionView,
  SaleModifier,
} from "@/modifier/types";

export const option = (
  overrides: Partial<Omit<ModifierOptionView, "cost">> & {
    cost?: string | number;
  } = {},
): ModifierOptionView => ({
  id: "opt-1",
  name: "Opción",
  implicit: false,
  active: true,
  sortOrder: 0,
  externalRef: null,
  ...overrides,
  cost: new Prisma.Decimal(overrides.cost ?? 0),
});

export const saleModifier = (
  overrides: Partial<SaleModifier> = {},
): SaleModifier => ({
  id: "mod-1",
  productId: "prod-1",
  name: "Modificador",
  minSelect: 0,
  maxSelect: null,
  active: true,
  sortOrder: 0,
  externalRef: null,
  options: [],
  ...overrides,
});

/** Modificador sin opciones: una opción implícita con su costo. */
export const costModifier = (
  id: string,
  name: string,
  cost: string | number,
  overrides: Partial<SaleModifier> = {},
): SaleModifier =>
  saleModifier({
    id,
    name,
    maxSelect: 1,
    options: [
      option({
        id: `${id}-implicit`,
        name,
        cost,
        implicit: true,
      }),
    ],
    ...overrides,
  });

export const managedModifier = (
  overrides: Partial<ManagedModifier> = {},
): ManagedModifier => ({
  id: "mod-1",
  name: "Modificador",
  minSelect: 0,
  maxSelect: null,
  active: true,
  sortOrder: 0,
  externalRef: "ext-mod-1",
  options: [],
  productIds: [],
  ...overrides,
});
