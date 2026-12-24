import React from "react";
import { findWorkingCashShift } from "@/cash-shift/use-cases/find-working-cash-shift";
import { getSession } from "@/lib/auth";
import OrderItem from "@/order/components/order-item";
import { ScrollArea } from "@/shared/components/ui/scroll-area";
import { getMany } from "@/document/db_repository";
import { ArrayElement } from "@/lib/types";
import { correlative } from "@/document/utils";
import { hasPermission } from "@/authorization/helpers";
import type { UserRole } from "@/authorization/types";
import SignOutRedirection from "@/shared/components/sign-out-redirection";

export default async function OrdersIndexLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSession();
  if (!session.user) return <SignOutRedirection />;

  // El proxy deja pasar el detalle a todos los roles: sin orders:read no se lee
  // la caja, sus pedidos ni sus documentos.
  if (!hasPermission(session.user.role as UserRole, "orders", "read")) {
    return <div className="h-[calc(100vh-theme(space.14))]">{children}</div>;
  }

  const cashShiftResponse = await findWorkingCashShift(session.user);

  if (!cashShiftResponse.success) {
    return <div className="h-[calc(100vh-theme(space.14))]">{children}</div>;
  }

  const documentsResponse = await getMany({
    companyId: session.user.companyId,
    orderId: cashShiftResponse.data.orders.map((order) => order.id!),
  });

  if (!documentsResponse.success) {
    return <p>Error cargando página, comuniquese con soporte</p>;
  }

  const documentMapper = documentsResponse.data.reduce<
    Record<string, ArrayElement<(typeof documentsResponse)["data"]>>
  >((acc, document) => {
    acc[document.orderId] = document;
    return acc;
  }, {});

  return (
    <ScrollArea>
      <div className="h-[calc(100vh-theme(space.14))]">
        <div className="grid md:grid-cols-[380px_1fr] h-full">
          <div className="overflow-auto h-72 md:h-full border-r">
            {cashShiftResponse.data.orders.map((order) => (
              <OrderItem
                key={order.id}
                order={order}
                correlative={correlative(documentMapper[order.id!])}
              />
            ))}
          </div>
          <div className="h-full">{children}</div>
        </div>
      </div>
    </ScrollArea>
  );
}
