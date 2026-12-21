"use client";

import { useOrderFormStore } from "@/new-order/order-form-provider";

/**
 * Aviso de `PriceChanged`: «El precio de Hamburguesa clásica cambió. El total
 * ahora es S/ 62.00 (antes S/ 59.00). Revisa y vuelve a cobrar».
 */
export default function PriceNotice() {
  const message = useOrderFormStore((state) => state.priceNotice);
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-lg border border-primary bg-secondary px-3 py-2 text-sm"
    >
      {message}
    </p>
  );
}
