import Decimal from "decimal.js";
import { formatPrice } from "@/lib/utils";
import type { OrderItemModifierSnapshot, PriceSource } from "@/order/types";

export type SaleLineModifierRow = {
  key: string;
  text: string;
  /** «+ S/ 3.00» o «− S/ 2.00»; null si no corresponde mostrar costo. */
  cost: string | null;
};

const signedPrice = (amount: Decimal) =>
  `${amount.isNegative() ? "−" : "+"} ${formatPrice(amount.abs().toNumber())}`;

const withQuantity = (name: string, quantity: number) =>
  quantity > 1 ? `${name} ×${quantity}` : name;

/**
 * Una sublínea por modificador, en el orden de la copia: «Punto de cocción:
 * Bien cocido», «Extra queso ×2», «Salsas: Mayonesa, Ají». El costo solo se
 * muestra en líneas `catalog` y cuando es distinto de cero.
 */
export function describeSaleLineModifiers(
  modifiers: ReadonlyArray<OrderItemModifierSnapshot>,
  priceSource: PriceSource = "catalog",
): SaleLineModifierRow[] {
  const groups = new Map<string, OrderItemModifierSnapshot[]>();
  for (const modifier of [...modifiers].sort(
    (a, b) => a.sortOrder - b.sortOrder,
  )) {
    const key = modifier.modifierId ?? modifier.modifierName;
    groups.set(key, [...(groups.get(key) ?? []), modifier]);
  }

  return [...groups.entries()].map(([key, items]) => {
    const name = items[0].modifierName;
    const chosen = items.filter((item) => item.optionName !== null);
    const text = chosen.length
      ? `${name}: ${chosen
          .map((item) => withQuantity(item.optionName!, item.quantity))
          .join(", ")}`
      : withQuantity(name, items[0].quantity);

    const cost = items.reduce(
      (sum, item) => sum.plus(new Decimal(item.cost).mul(item.quantity)),
      new Decimal(0),
    );
    return {
      key,
      text,
      cost:
        priceSource === "catalog" && !cost.isZero() ? signedPrice(cost) : null,
    };
  });
}

type SaleLineModifiersProps = {
  modifiers?: ReadonlyArray<OrderItemModifierSnapshot>;
  priceSource?: PriceSource;
  /** Nota de la línea; va como «Obs:» donde la vista es interna. */
  notes?: string | null;
  className?: string;
};

/** Sublíneas de una línea de venta. Presentacional: no lee ni escribe nada. */
export default function SaleLineModifiers({
  modifiers = [],
  priceSource = "catalog",
  notes,
  className,
}: SaleLineModifiersProps) {
  const rows = describeSaleLineModifiers(modifiers, priceSource);
  const note = notes?.trim();
  if (!rows.length && !note) return null;

  return (
    <div className={className}>
      {rows.length > 0 && (
        <ul className="text-xs text-muted-foreground">
          {rows.map((row) => (
            <li key={row.key} className="flex justify-between gap-3">
              <span className="min-w-0 break-words">· {row.text}</span>
              {row.cost && (
                <span className="shrink-0 tabular-nums">{row.cost}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {note && (
        <p className="break-words text-xs text-muted-foreground">Obs: {note}</p>
      )}
    </div>
  );
}
