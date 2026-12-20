import Decimal from "decimal.js";
import { formatPrice } from "@/lib/utils";
import type { CatalogModifier } from "@/modifier/types";

export type CatalogOptionDto = Readonly<{
  id: string;
  name: string;
  /** Decimal como texto con dos decimales. */
  cost: string;
  active: boolean;
  sortOrder: number;
}>;

/** Fila del catálogo en forma plana: cruza la frontera servidor → cliente. */
export type CatalogModifierDto = Readonly<{
  id: string;
  name: string;
  /** «single»: costo único (opción implícita); «options»: elige entre opciones. */
  kind: "single" | "options";
  /** Costo del modificador de costo único. */
  cost: string | null;
  minSelect: number;
  maxSelect: number | null;
  active: boolean;
  externalRef: string | null;
  /** `true` si lo gestiona una integración: el ERP no lo edita. */
  managed: boolean;
  productCount: number;
  updatedAt: string;
  /** Opciones propias, activas e inactivas, en orden. Sin la implícita. */
  options: ReadonlyArray<CatalogOptionDto>;
}>;

const money = (value: Decimal.Value) => new Decimal(value).toFixed(2);

export function toCatalogModifierDto(row: CatalogModifier): CatalogModifierDto {
  const implicit =
    row.options.find((option) => option.implicit && option.active) ?? null;
  return {
    id: row.id,
    name: row.name,
    kind: implicit ? "single" : "options",
    cost: implicit ? money(implicit.cost.toString()) : null,
    minSelect: row.minSelect,
    maxSelect: row.maxSelect,
    active: row.active,
    externalRef: row.externalRef,
    managed: row.externalRef != null,
    productCount: row.productCount,
    updatedAt: row.updatedAt.toISOString(),
    options: row.options
      .filter((option) => !option.implicit)
      .map((option) => ({
        id: option.id,
        name: option.name,
        cost: money(option.cost.toString()),
        active: option.active,
        sortOrder: option.sortOrder,
      })),
  };
}

/** «+ S/ 3.00», «− S/ 2.00» o «S/ 0.00»: el signo va en el monto. */
export function formatSignedCost(cost: Decimal.Value): string {
  const value = new Decimal(cost);
  if (value.isZero()) return formatPrice(0);
  return `${value.isNegative() ? "−" : "+"} ${formatPrice(value.abs().toNumber())}`;
}

/** Monto de un rango: «S/ 1.00» o «− S/ 2.00». */
function formatRangeCost(cost: Decimal): string {
  return cost.isNegative()
    ? `− ${formatPrice(cost.abs().toNumber())}`
    : formatPrice(cost.toNumber());
}

type CostSummaryInput = Pick<CatalogModifierDto, "kind" | "cost" | "options">;

const activeOptions = (modifier: Pick<CatalogModifierDto, "options">) =>
  modifier.options.filter((option) => option.active);

/** «+ S/ 3.00» o «3 opciones: S/ 0.00 a S/ 1.50». */
export function describeCostSummary(modifier: CostSummaryInput): string {
  if (modifier.kind === "single") return formatSignedCost(modifier.cost ?? 0);

  const costs = activeOptions(modifier)
    .map((option) => new Decimal(option.cost))
    .sort((a, b) => a.comparedTo(b));
  if (!costs.length) return "Sin opciones activas";
  const label = costs.length === 1 ? "1 opción" : `${costs.length} opciones`;
  const low = costs[0];
  const high = costs[costs.length - 1];
  return low.equals(high)
    ? `${label}: ${formatRangeCost(low)}`
    : `${label}: ${formatRangeCost(low)} a ${formatRangeCost(high)}`;
}

/** «Opciones: Jugoso, Término medio, Bien cocido» (solo las activas). */
export function describeOptionNames(
  modifier: Pick<CatalogModifierDto, "options">,
): string {
  return `Opciones: ${activeOptions(modifier)
    .map((option) => option.name)
    .join(", ")}`;
}

type ChoiceSummaryInput = Pick<
  CatalogModifierDto,
  "kind" | "minSelect" | "maxSelect"
>;

/**
 * «Opcional», «Siempre incluido», «Obligatorio · elige 1», «Opcional · hasta 2»
 * u «Opcional · sin límite».
 */
export function describeChoiceSummary(modifier: ChoiceSummaryInput): string {
  const { minSelect, maxSelect } = modifier;
  if (modifier.kind === "single") {
    return minSelect >= 1 ? "Siempre incluido" : "Opcional";
  }
  if (minSelect <= 0) {
    return maxSelect === null
      ? "Opcional · sin límite"
      : `Opcional · hasta ${maxSelect}`;
  }
  if (maxSelect === null) return `Obligatorio · elige al menos ${minSelect}`;
  if (maxSelect === minSelect) return `Obligatorio · elige ${minSelect}`;
  return `Obligatorio · elige de ${minSelect} a ${maxSelect}`;
}
