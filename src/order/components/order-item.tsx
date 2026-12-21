"use client";

import { Order } from "@/order/types";
import { formatPrice, localizeDate } from "@/lib/utils";
import { usePathname } from "next/navigation";
import Link from "next/link";

interface OrderItemProps {
  order: Order;
  /** Serie y número del comprobante; sin él, el pedido se titula con su referencia. */
  correlative?: string | null;
}

export default function OrderItem({ order, correlative }: OrderItemProps) {
  const path = usePathname();
  const href = `/dashboard/orders/${order.id}`;
  const linkHref = `${href}?from=cash_shift`;
  const reference = order.externalRef
    ? `Pedido ${order.externalRef}`
    : "Pedido sin comprobante";

  return (
    <Link
      href={linkHref}
      className={`w-screen md:w-auto flex items-center justify-between p-4 border-b cursor-pointer hover:bg-gray-100 transition-colors ${path == href ? "bg-gray-100" : ""}`}
    >
      <div>
        <div className="text-sm font-medium">
          {correlative ? (
            <>
              {order.documentType === "receipt"
                ? "Boleta Electrónica"
                : order.documentType === "invoice"
                  ? "Factura Electrónica"
                  : "Nota de venta"}{" "}
              ({correlative})
            </>
          ) : (
            reference
          )}
        </div>
        <div className="text-xs text-gray-500" suppressHydrationWarning>
          {localizeDate(order.createdAt!)}
        </div>
      </div>
      <div>
        <div className="text-sm font-medium">{formatPrice(order.total)}</div>
        <div
          className={`text-xs ${order.status == "cancelled" ? "text-destructive" : "text-gray-500"} text-end`}
        >
          {order.status == "cancelled" ? "Venta anulada" : "Pagado"}
        </div>
      </div>
    </Link>
  );
}
