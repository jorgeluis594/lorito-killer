import { redirect } from "next/navigation";
import { getAuthorizedUser, requirePermission } from "@/authorization/server";
import { getDefaultRouteForRole } from "@/authorization/default-route";
import { isIntegrationCompany } from "@/integration/auth";
import { readIntegrationEnv } from "@/integration/env";
import { log } from "@/lib/log";
import { PendingOrdersScreen } from "@/order/components/pending-orders/pending-orders-screen";
import { loadCollectibleOrders } from "@/order/collection-actions";
import { COLLECTIBLE_FILTERS } from "@/order/use-cases/describe-collectible-list";

type Search = { search?: string; state?: string; page?: string };

export default async function PendingOrdersPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const [query, auth] = await Promise.all([
    searchParams,
    requirePermission("payments", "create"),
  ]);
  if (!auth.success) {
    // Sin `payments:create` se vuelve al inicio del rol, como el proxy.
    const user = await getAuthorizedUser();
    redirect(user.success ? getDefaultRouteForRole(user.data.role) : "/login");
  }

  const state = COLLECTIBLE_FILTERS.some(
    (option) => option.value === query.state,
  )
    ? (query.state as (typeof COLLECTIBLE_FILTERS)[number]["value"])
    : "all";
  const page = Math.max(1, Math.floor(Number(query.page)) || 1);
  const search = (query.search ?? "").slice(0, 100);

  let initialResult = null;
  try {
    const response = await loadCollectibleOrders({
      search: search.trim() || undefined,
      state: state === "all" ? undefined : state,
      page,
    });
    if (response.success) initialResult = response.data;
  } catch (error) {
    log.error("pending_orders_page_failed", {
      companyId: auth.data.companyId,
      error: error instanceof Error ? error.message : "unknown",
    });
  }

  return (
    <PendingOrdersScreen
      initialResult={initialResult}
      initialQuery={{ search, state, page }}
      integrationName={
        isIntegrationCompany(auth.data.companyId)
          ? readIntegrationEnv().name
          : null
      }
      loadOrders={loadCollectibleOrders}
    />
  );
}
