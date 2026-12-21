import type { Order } from "@/order/types";
import calculateDiscount from "@/order/use-cases/calculate_discount";
import { plus } from "@/lib/utils";
import type { LineMark } from "@/new-order/store";
import {
  repriceCartLines,
  type RepricedLine,
} from "@/new-order/use-cases/reprice-cart-lines";

type CartState = { order: Order; lineMarks: Record<string, LineMark> };

/**
 * `PriceChanged`: las líneas toman el precio unitario del servidor, el total se
 * recalcula (con el descuento de la venta) y las líneas cambiadas quedan
 * marcadas «Precio actualizado». Los pagos escritos y el medio de pago no se
 * tocan: el cajero los revisa y vuelve a cobrar. Pura.
 */
export function applyPriceChanged(
  state: CartState,
  failure: { repriced?: RepricedLine[]; message: string },
): CartState & { priceNotice: string } {
  const { items, changedIds } = repriceCartLines(
    state.order.orderItems,
    failure.repriced ?? [],
  );
  const netTotal = items.reduce((sum, item) => plus(sum)(item.total), 0);
  const discounted = calculateDiscount({
    ...state.order,
    orderItems: items,
    netTotal,
  });
  const order = discounted.success
    ? discounted.data
    : { ...state.order, orderItems: items, netTotal, total: netTotal };

  const lineMarks = { ...state.lineMarks };
  for (const id of changedIds) lineMarks[id] = { kind: "repriced" };
  return { order, lineMarks, priceNotice: failure.message };
}

/** `LineRejected`: marca solo la línea del índice; el resto queda intacto. */
export function markLineRejected(
  state: CartState,
  lineIndex: number,
  message: string,
): CartState {
  const item = state.order.orderItems[lineIndex];
  if (!item) return state;
  return {
    ...state,
    lineMarks: { ...state.lineMarks, [item.id]: { kind: "rejected", message } },
  };
}
