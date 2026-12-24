import type { Customer } from "@/customer/types";
import type { response } from "@/lib/types";
import { log } from "@/lib/log";

type FindCustomer = (
  id: string,
  companyId?: string,
) => Promise<response<Customer>>;

/**
 * Cliente del comprobante. Lo escrito al saldar o emitir un pedido por cobrar
 * crea un `Customer` que va solo en `Document.customerId`; `Order.customerId`
 * no cambia. FactPro, la impresión y el PDF deben usar el cliente del
 * documento cuando lo tiene y es distinto del del pedido.
 */
export async function withDocumentCustomer<
  O extends { customerId?: string | null; customer?: Customer },
>(
  order: O,
  document: { customerId?: string | null; companyId?: string },
  findCustomer: FindCustomer,
): Promise<O> {
  const customerId = document.customerId;
  if (!customerId || customerId === order.customerId) return order;
  const found = await findCustomer(customerId, document.companyId);
  if (!found.success) {
    log.warn("document_customer_not_found", { customerId });
    return order;
  }
  return { ...order, customerId: found.data.id, customer: found.data };
}
