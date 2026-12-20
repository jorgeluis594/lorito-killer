import { getSession } from "@/lib/auth";
import { find as findOrder } from "@/order/db_repository";
import OrderData from "@/order/components/order-data";
import Link from "next/link";
import { hasPermission } from "@/authorization/helpers";
import type { UserRole } from "@/authorization/types";
import { buttonVariants } from "@/shared/components/ui/button";
import SignOutRedirection from "@/shared/components/sign-out-redirection";

export default async function Page(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await getSession();
  if (!session.user) return <SignOutRedirection />;
  if (!hasPermission(session.user.role as UserRole, "orders", "read")) {
    return (
      <div className="flex flex-col items-start gap-4 p-6">
        <p>No encontramos este pedido.</p>
        <Link
          href="/dashboard/tables"
          className={buttonVariants({ variant: "outline" })}
        >
          Volver a Mesas
        </Link>
      </div>
    );
  }
  const orderResponse = await findOrder(params.id, session.user.companyId);
  if (!orderResponse.success) {
    return <p>No se encontro el pedido</p>;
  }

  return <OrderData order={orderResponse.data} />;
}
