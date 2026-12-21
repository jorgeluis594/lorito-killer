import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuthorizedUser, requirePermission } from "@/authorization/server";
import { getDefaultRouteForRole } from "@/authorization/default-route";
import { hasPermission } from "@/authorization/helpers";
import { findWorkingCashShift } from "@/cash-shift/use-cases/find-working-cash-shift";
import { getCompany } from "@/company/db_repository";
import { lookupCustomerDocumentAction } from "@/customer/actions";
import {
  confirmOrderCollection,
  loadCollectibleOrder,
  verifyOrderCollection,
} from "@/order/collection-actions";
import { CollectionScreenContainer } from "@/order/components/pending-orders/collection-screen-container";
import {
  pendingOrdersHref,
  readCollectOrigin,
} from "@/order/components/pending-orders/links";
import { Button } from "@/shared/components/ui/button";

export default async function CollectOrderPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ orderId }, rawQuery, auth] = await Promise.all([
    params,
    searchParams,
    requirePermission("payments", "create"),
  ]);
  if (!auth.success) {
    const user = await getAuthorizedUser();
    redirect(user.success ? getDefaultRouteForRole(user.data.role) : "/login");
  }
  const user = auth.data;
  const { origin, query } = readCollectOrigin(rawQuery);

  const [order, shift, company] = await Promise.all([
    loadCollectibleOrder(orderId),
    findWorkingCashShift(user),
    getCompany(user.companyId),
  ]);

  if (!order.success)
    return (
      <main className="mx-auto flex max-w-lg flex-col gap-4 p-6">
        <h1 className="text-xl font-bold">Este pedido no está por cobrar</h1>
        <p role="alert">{order.message}</p>
        <Button asChild variant="outline" className="self-start">
          <Link href={pendingOrdersHref(query)}>Volver a Pedidos por cobrar</Link>
        </Button>
      </main>
    );

  const billing = company.success && company.data.isBillingActivated;
  return (
    <CollectionScreenContainer
      key={order.data.id}
      initialView={order.data}
      origin={origin}
      listQuery={query}
      documents={billing ? ["ticket", "receipt", "invoice"] : ["ticket"]}
      cashShift={
        shift.success
          ? { id: shift.data.id, name: shift.data.userName || "Caja del restaurante" }
          : null
      }
      canCollectCash={user.role === "ADMIN" || user.role === "CASHIER"}
      canAdjustStock={hasPermission(user.role, "stock", "create")}
      actions={{
        load: loadCollectibleOrder,
        confirm: confirmOrderCollection,
        verify: verifyOrderCollection,
        lookupCustomer: lookupCustomerDocumentAction,
      }}
    />
  );
}
