import Decimal from "decimal.js";
import Link from "next/link";
import { ArrowLeft, FileCode, TriangleAlert } from "lucide-react";
import { Prisma } from "@prisma/client";
import type { Order } from "@/order/types";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/shared/components/ui/card";
import { formatPrice } from "@/lib/utils";
import { buttonVariants } from "@/shared/components/ui/button";
import { UNIT_TYPE_MAPPER } from "@/product/constants";
import { fullName } from "@/customer/utils";
import CancelOrderButton from "@/order/components/cancel-order-button";
import { findBillingDocumentFor } from "@/document/db_repository";
import { correlative } from "@/document/utils";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import ReceiptPrintButton from "@/printing/components/receipt-print-button";
import { getSession } from "@/lib/auth";
import { hasPermission } from "@/authorization/helpers";
import { canCancelOrder } from "@/order/use-cases/can-cancel-order";
import { collectibleState } from "@/order/collectible";
import {
  groupDisplayLines,
  type DisplayLine,
} from "@/order/use-cases/group-display-lines";
import type { OrderDetailExit } from "@/order/use-cases/order-detail-exit";
import OrderPayments, {
  OVERPAID_NOTICE,
  PAYMENT_STATE_LABEL,
  formatDateTime,
  formatDay,
} from "@/order/components/order-payments";
import SaleLineModifiers from "@/modifier/components/sale-line-modifiers";
import { readIntegrationEnv } from "@/integration/env";

type DetailLine = Order["orderItems"][number] & DisplayLine;

const toDetailLine = (item: Order["orderItems"][number]): DetailLine => ({
  ...item,
  basePrice: item.basePrice ?? null,
  priceSource: item.priceSource ?? "catalog",
  modifiersKey: item.modifiersKey ?? "",
  modifiers: item.modifiers ?? [],
  externalRef: item.externalRef ?? null,
});

const documentLabel = (documentType: Order["documentType"]) =>
  documentType === "receipt"
    ? "Boleta Electrónica"
    : documentType === "invoice"
      ? "Factura Electrónica"
      : "Nota de venta";

export default async function OrderData({
  order,
  exit,
}: {
  order: Order;
  exit: OrderDetailExit;
}) {
  const session = await getSession();
  const documentResponse = await findBillingDocumentFor(
    order.id!,
    order.companyId,
  );
  const role = session.user?.role;
  const can = (
    resource: Parameters<typeof hasPermission>[1],
    action: Parameters<typeof hasPermission>[2],
  ) => !!role && hasPermission(role, resource, action);

  const document = documentResponse.success ? documentResponse.data : null;
  const managed = !!order.externalRef;
  const integrationName =
    readIntegrationEnv().name ?? "una integración externa";
  const open = order.status === "pending" && !document;

  const fulfillment =
    order.orderType === "TAKE_AWAY" || order.orderType === "DELIVERY";

  const paid = order.payments.reduce(
    (acc, payment) => acc.plus(payment.amount),
    new Decimal(0),
  );
  const state = managed
    ? collectibleState({
        total: new Prisma.Decimal(order.total),
        paid: new Prisma.Decimal(paid.toString()),
        hasDocument: !!document,
      })
    : null;

  const canReadPayments = can("payments", "read");
  const unpaid = open && order.paymentStatus !== "paid";
  const canCollect = managed && open && can("payments", "create");
  const canVoid = managed && unpaid && can("payments", "update");

  const lines = groupDisplayLines(order.orderItems.map(toDetailLine), {
    isDish: (line) => line.isDish === true,
  });
  const hasADiscount = lines.some((line) => line.discountAmount > 0);

  const title = document
    ? `${documentLabel(order.documentType)} ${correlative(document)}`
    : order.externalRef
      ? `Pedido ${order.externalRef}`
      : fulfillment
        ? order.orderType === "DELIVERY"
          ? "Pedido Delivery"
          : "Pedido para llevar"
        : `Pedido del ${formatDateTime(order.createdAt)}`;

  return (
    <div className="mt-4 flex h-full w-screen flex-col items-center gap-3 px-2 pb-8 md:mt-8 md:w-auto md:px-0">
      <div className="w-full md:w-11/12">
        <Link
          href={exit.href}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          <ArrowLeft aria-hidden="true" className="mr-2 size-4" />
          {exit.label}
        </Link>
      </div>
      <Card className="w-full md:w-11/12">
        <CardHeader className="mb-4 flex flex-col gap-3 space-y-0 pb-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-col items-start gap-2">
            <CardTitle className="break-words">{title}</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              {order.status === "cancelled" ? (
                <Badge variant="destructive">Venta anulada</Badge>
              ) : (
                state && (
                  <Badge variant="outline" className="gap-1">
                    {state === "overpaid" && (
                      <TriangleAlert aria-hidden="true" className="size-3" />
                    )}
                    {PAYMENT_STATE_LABEL[state]}
                    {state === "overpaid" &&
                      `: ${formatPrice(paid.minus(order.total).toNumber())}`}
                  </Badge>
                )
              )}
              {managed && (
                <Badge variant="secondary">
                  {readIntegrationEnv().name ?? "Integración"}
                </Badge>
              )}
            </div>
            {managed && order.revisedAt && (
              <p className="text-sm text-muted-foreground">
                Actualizado por {integrationName} el{" "}
                {formatDateTime(order.revisedAt)}
              </p>
            )}
          </div>
          <div className="flex shrink-0 space-x-2">
            {document && <ReceiptPrintButton orderId={order.id!} />}
            {document &&
              (document.documentType === "invoice" ||
                document.documentType === "receipt") && (
                <a
                  className={buttonVariants({ variant: "ghost", size: "icon" })}
                  href={`${document.xml}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Descargar XML"
                >
                  <FileCode aria-hidden="true" />
                </a>
              )}
            {document &&
              canCancelOrder({
                hasPermission: can("orders", "delete"),
                orderStatus: order.status,
                documentStatus: document.status,
                orderCreatedAt: order.createdAt,
                orderType: order.orderType,
                managed,
              }) && (
                <CancelOrderButton
                  orderId={order.id!}
                  label={correlative(document)}
                />
              )}
          </div>
        </CardHeader>
        <CardContent>
          <table className="w-full table-auto border">
            <tbody>
              <tr>
                <td className="w-40 border bg-slate-100 py-1 pl-2 font-light sm:w-56">
                  Cliente
                </td>
                <td className="border py-1 pl-2">
                  {order.customer ? fullName(order.customer) : "-"}
                </td>
              </tr>
              <tr>
                <td className="border bg-slate-100 py-1 pl-2 font-light">
                  Email
                </td>
                <td className="break-all border py-1 pl-2">
                  {order.customer?.email || "No disponible"}
                </td>
              </tr>
              <tr>
                <td className="border bg-slate-100 py-1 pl-2 font-light">
                  Teléfono
                </td>
                <td className="border py-1 pl-2">
                  {order.customer?.phoneNumber || "No disponible"}
                </td>
              </tr>
              <tr>
                <td className="border bg-slate-100 py-1 pl-2 font-light">
                  {managed ? "Creado" : "Fecha de compra"}
                </td>
                <td className="border py-1 pl-2">
                  {managed
                    ? formatDay(order.createdAt)
                    : formatDateTime(order.createdAt)}
                </td>
              </tr>
              {managed && order.paidAt && (
                <tr>
                  <td className="border bg-slate-100 py-1 pl-2 font-light">
                    Fecha de venta
                  </td>
                  <td className="border py-1 pl-2">
                    {formatDay(order.paidAt)}
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="mt-8 overflow-x-auto">
            <table className="w-full table-auto border text-sm">
              <thead>
                <tr>
                  <th className="border bg-slate-100 py-1 pl-2 text-left font-light">
                    Cantidad
                  </th>
                  <th className="border bg-slate-100 py-1 pl-2 text-left font-light">
                    Producto
                  </th>
                  <th className="border bg-slate-100 py-1 pl-2 text-left font-light">
                    Precio
                  </th>
                  {hasADiscount && (
                    <th className="border bg-slate-100 py-1 pl-2 text-left font-light">
                      Descuento
                    </th>
                  )}
                  <th className="border bg-slate-100 py-1 pl-2 text-left font-light">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.id}>
                    <td className="border py-1 pl-2 align-top">
                      {line.quantity} {UNIT_TYPE_MAPPER[line.unitType]}
                    </td>
                    <td className="border py-1 pl-2 align-top">
                      <p className="break-words">{line.productName}</p>
                      {line.description && (
                        <p className="break-words">{line.description}</p>
                      )}
                      <SaleLineModifiers
                        modifiers={line.modifiers}
                        priceSource={line.priceSource}
                        notes={line.notes}
                      />
                    </td>
                    <td className="border py-1 pl-2 align-top">
                      {formatPrice(line.productPrice)}
                    </td>
                    {hasADiscount && (
                      <td className="border py-1 pl-2 align-top">
                        {formatPrice(line.discountAmount)}
                      </td>
                    )}
                    <td className="border py-1 pl-2 align-top">
                      {formatPrice(line.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {managed && (
            <p className="mt-2 text-sm text-muted-foreground">
              Las líneas de este pedido las administra {integrationName}
            </p>
          )}

          <div className="mt-8 flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
            <div className="min-w-0 md:w-3/5">
              {canReadPayments && (
                <OrderPayments
                  total={order.total}
                  payments={order.payments}
                  voidedPayments={order.voidedPayments}
                  managed={managed}
                  state={state}
                  canVoid={canVoid}
                  closedShiftNotice={managed && unpaid}
                />
              )}
              {canReadPayments && state === "overpaid" && open && (
                <Alert className="mt-4">
                  <TriangleAlert aria-hidden="true" className="size-4" />
                  <AlertDescription>{OVERPAID_NOTICE}</AlertDescription>
                </Alert>
              )}
              {canReadPayments && canCollect && (state === "pending" || state === "partial") && (
                <Link
                  href={`/dashboard/pending_orders/${order.id}/collect?from=detail`}
                  className={`${buttonVariants()} mt-4 w-full sm:w-auto`}
                >
                  Cobrar
                </Link>
              )}
              {canReadPayments && canCollect && state === "zero_balance" && (
                <Link
                  href={`/dashboard/pending_orders/${order.id}/collect?from=detail`}
                  className={`${buttonVariants()} mt-4 w-full sm:w-auto`}
                >
                  Emitir comprobante
                </Link>
              )}
            </div>
            <div className="flex w-full flex-col md:w-56">
              {order.discount && (
                <>
                  <div className="mt-1 flex justify-between">
                    <p className="text-lg">Subtotal</p>
                    <p className="text-lg">{formatPrice(order.netTotal)}</p>
                  </div>
                  <div className="mt-1 flex justify-between">
                    <p className="text-lg">Descuento</p>
                    <p className="text-lg">
                      {formatPrice(order.discountAmount)}
                    </p>
                  </div>
                </>
              )}
              {order.deliveryFee ? (
                <div className="mt-1 flex justify-between">
                  <p className="text-lg">Envío</p>
                  <p className="text-lg">{formatPrice(order.deliveryFee)}</p>
                </div>
              ) : null}
              <div className="flex justify-between">
                <p className="text-2xl font-bold">Total</p>
                <p className="text-2xl font-bold">{formatPrice(order.total)}</p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
