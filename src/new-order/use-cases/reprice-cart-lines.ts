import type { OrderItem } from "@/order/types";
import calculateOrderItemTotals from "@/order/use-cases/calculate-order-item-totals";

export type RepricedLine = { lineIndex: number; productPrice: number };

/**
 * Aplica a las líneas del carrito el precio unitario que dio el servidor
 * (`PriceChanged`) y recalcula sus importes. Devuelve las líneas nuevas y las
 * `id` de las que cambiaron, para marcarlas «Precio actualizado». No toca pagos.
 * Pura.
 */
export function repriceCartLines(
  items: ReadonlyArray<OrderItem>,
  repriced: ReadonlyArray<RepricedLine>,
): { items: OrderItem[]; changedIds: string[] } {
  const byIndex = new Map(repriced.map((line) => [line.lineIndex, line]));
  const changedIds: string[] = [];
  const next = items.map((item, index) => {
    const line = byIndex.get(index);
    if (!line || line.productPrice === item.productPrice) return item;
    const totals = calculateOrderItemTotals({
      ...item,
      productPrice: line.productPrice,
    });
    if (!totals.success) return item;
    changedIds.push(item.id);
    return totals.data;
  });
  return { items: next, changedIds };
}
