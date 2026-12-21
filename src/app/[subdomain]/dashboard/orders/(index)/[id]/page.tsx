import { getSession } from "@/lib/auth";
import { find as findOrder } from "@/order/db_repository";
import OrderData from "@/order/components/order-data";
import Link from "next/link";
import { hasPermission } from "@/authorization/helpers";
import type { UserRole } from "@/authorization/types";
import { buttonVariants } from "@/shared/components/ui/button";
import SignOutRedirection from "@/shared/components/sign-out-redirection";
import { isFeatureEnabled } from "@/feature-flags/server";
import {
  resolveOrderDetailExit,
  type OrderDetailExit,
} from "@/order/use-cases/order-detail-exit";

function OrderNotFound({ exit }: { exit: OrderDetailExit }) {
  return (
    <div className="flex flex-col items-start gap-4 p-6">
      <p>No encontramos este pedido.</p>
      <Link href={exit.href} className={buttonVariants({ variant: "outline" })}>
        {exit.label}
      </Link>
    </div>
  );
}

export default async function Page(props: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ from?: string | string[] }>;
}) {
  const params = await props.params;
  const session = await getSession();
  if (!session.user) return <SignOutRedirection />;
  const role = session.user.role as UserRole;

  // Guarda de T14: sin orders:read no se lee nada. Solo cocina y barra llegan
  // aquí, y solo existen en negocios con restaurante.
  if (!hasPermission(role, "orders", "read")) {
    return (
      <OrderNotFound
        exit={resolveOrderDetailExit({
          from: null,
          role,
          isCollectible: false,
          hasRestaurant: true,
        })}
      />
    );
  }

  const searchParams = (await props.searchParams) ?? {};
  const from = Array.isArray(searchParams.from)
    ? searchParams.from[0]
    : searchParams.from;
  const hasRestaurant = await isFeatureEnabled(
    session.user.companyId,
    "restaurants",
  );

  const orderResponse = await findOrder(params.id, session.user.companyId);
  if (!orderResponse.success) {
    return (
      <OrderNotFound
        exit={resolveOrderDetailExit({
          from,
          role,
          isCollectible: false,
          hasRestaurant,
        })}
      />
    );
  }

  const order = orderResponse.data;
  const exit = resolveOrderDetailExit({
    from,
    role,
    isCollectible:
      !!order.externalRef && order.status === "pending" && !order.document,
    hasRestaurant,
  });

  return <OrderData order={order} exit={exit} />;
}
