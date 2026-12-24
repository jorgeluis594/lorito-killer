import { hasPermission } from "@/authorization/helpers";
import { isIntegrationCompany } from "@/integration/auth";
import { getSession } from "@/lib/auth";
import { log } from "@/lib/log";
import { hasCollectibleOrders } from "@/order/collection-repository";

/**
 * ¿Se muestra «Pedidos por cobrar» en el menú? Solo a quien puede cobrar y
 * solo si la empresa es la de la integración o tiene algún pedido por cobrar.
 * Si la consulta falla, la entrada se oculta: el menú nunca rompe la página.
 */
export async function showCollectibleOrdersMenu(): Promise<boolean> {
  const session = await getSession();
  const user = session.user;
  if (!user?.companyId || !hasPermission(user.role, "payments", "create"))
    return false;
  if (isIntegrationCompany(user.companyId)) return true;
  try {
    return await hasCollectibleOrders(user.companyId);
  } catch (error) {
    log.error("collectible_orders_menu_failed", {
      companyId: user.companyId,
      error: error instanceof Error ? error.message : "unknown",
    });
    return false;
  }
}
