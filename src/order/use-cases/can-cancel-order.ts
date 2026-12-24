import type { DocumentStatus } from "@/document/types";
import type { Order, Status } from "@/order/types";
import { isFulfillmentOrderType } from "@/order/fulfillment-order-types";

const CANCELLATION_WINDOW_MS = 168 * 60 * 60 * 1000;

export function canCancelOrder({
  hasPermission,
  orderStatus,
  documentStatus,
  orderCreatedAt,
  orderType,
  managed = false,
  now = new Date(),
}: {
  hasPermission: boolean;
  orderStatus: Status;
  documentStatus: DocumentStatus;
  orderCreatedAt: Date;
  orderType: Order["orderType"];
  /** Pedido de una integración (`externalRef`): no se anula desde el ERP. */
  managed?: boolean;
  now?: Date;
}): boolean {
  return (
    hasPermission &&
    !managed &&
    !isFulfillmentOrderType(orderType) &&
    orderStatus === "completed" &&
    documentStatus === "registered" &&
    now.getTime() - orderCreatedAt.getTime() < CANCELLATION_WINDOW_MS
  );
}
