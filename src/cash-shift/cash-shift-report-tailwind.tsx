import { CashShift } from "@/cash-shift/types";
import { ScrollArea } from "@/shared/components/ui/scroll-area";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
import { format } from "date-fns";
import { formatPrice, shortLocalizeDate } from "@/lib/utils";
import { getMany } from "@/document/db_repository";
import { getSession } from "@/lib/auth";
import { ArrayElement } from "@/lib/types";
import { correlative } from "@/document/utils";
import { Badge } from "@/shared/components/ui/badge";
import { getCompany } from "@/company/db_repository";
import SignOutRedirection from "@/shared/components/sign-out-redirection";
import { findOrderItems } from "@/cash-shift/components/actions";
import { listShiftReportData } from "@/cash-shift/db_repository";
import {
  buildShiftReport,
  type ShiftOrder,
} from "@/cash-shift/use-cases/build-shift-report";
import type { Order } from "@/order/types";
import Link from "next/link";

const PAYMENT_METHOD_LABEL = {
  CASH: "Efectivo",
  DEBIT_CARD: "Tarjeta de débito",
  CREDIT_CARD: "Tarjeta de crédito",
  WALLET: "Billetera digital",
} as const;

const toShiftOrder = (
  order: Order,
  customerNames: Record<string, string>,
): ShiftOrder => ({
  id: order.id!,
  customerName: customerNames[order.id!] ?? null,
  externalRef: order.externalRef ?? null,
  cancelled: order.status === "cancelled",
  paid: order.paymentStatus === "paid",
  total: order.total,
});

const orderHref = (orderId: string) =>
  `/dashboard/orders/${orderId}?from=cash_shift`;

interface CashShiftReportTwProps {
  cashShift: CashShift;
}

export default async function CashShiftReportTw({
  cashShift,
}: CashShiftReportTwProps) {
  const totalExpense = cashShift.expenses.reduce(
    (total, expense) => total + expense.amount,
    0,
  );
  const session = await getSession();
  if (!session.user) {
    return <SignOutRedirection />;
  }

  const companyResponse = await getCompany(session.user.companyId);

  if (!companyResponse.success) {
    return <p>Error cargando página, comuniquese con soporte</p>;
  }

  const documentsResponse = await getMany({
    companyId: session.user.companyId,
    orderId: cashShift.orders.map((order) => order.id!),
  });

  if (!documentsResponse.success) {
    return <p>Error cargando página, comuniquese con soporte</p>;
  }

  const grossProfit = await findOrderItems(cashShift.id);

  if (!grossProfit.success) {
    return <p>Error cargando página, comuniquese con soporte</p>;
  }

  const { customerNames, ...reportData } = await listShiftReportData(
    cashShift.id,
  );
  const report = buildShiftReport({
    cashShiftId: cashShift.id,
    initialAmount: cashShift.initialAmount,
    orders: cashShift.orders.map((order) => toShiftOrder(order, customerNames)),
    ...reportData,
  });
  const saleById = new Map(report.sales.map((sale) => [sale.orderId, sale]));

  const documentMapper = documentsResponse.data.reduce<
    Record<string, ArrayElement<(typeof documentsResponse)["data"]>>
  >((acc, document) => {
    acc[document.orderId] = document;
    return acc;
  }, {});

  return (
    <ScrollArea className="mt-3 h-full">
      <div className="my-5">
        <h2 className="text-xl font-medium">Reporte general</h2>
      </div>
      <div className="overflow-auto w-screen pr-7">
        <Table className="max-w-[1100px]">
          <TableHeader>
            <TableRow>
              <TableHead className="text-center border" colSpan={4}>
                Reporte de ventas
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Empresa:
              </th>
              <TableCell className="border">
                {companyResponse.data.subName}
              </TableCell>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Fecha de reporte:
              </th>
              <TableCell className="text-left border">
                {format(new Date(), "dd/MM/yyyy")}
              </TableCell>
            </TableRow>

            <TableRow>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Ruc:
              </th>
              <TableCell className="border">
                {companyResponse.data.ruc}
              </TableCell>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Hora y fecha de apertura:
              </th>
              <TableCell className="text-left border">
                {shortLocalizeDate(cashShift.openedAt)}
              </TableCell>
            </TableRow>

            <TableRow>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Vendedor:
              </th>
              <TableCell className="border">{session.user.name}</TableCell>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Hora y fecha de cierre:
              </th>
              <TableCell className="text-left border">
                {cashShift.status == "closed"
                  ? shortLocalizeDate(cashShift.closedAt)
                  : "Caja abierta"}
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>

        <Table className="max-w-[1100px] mt-10">
          <TableHeader>
            <TableRow>
              <TableHead className="text-center border" colSpan={2}>
                Estados de caja
              </TableHead>
              <TableHead className="text-center border" colSpan={2}>
                Detalle de ingresos
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Saldo inicial:
              </th>
              <TableCell className="border">
                {formatPrice(cashShift.initialAmount)}
              </TableCell>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Pago en efectivo:
              </th>
              <TableCell className="text-left border">
                {formatPrice(report.totals.totalCashSales)}
              </TableCell>
            </TableRow>

            <TableRow>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Ingreso:
              </th>
              <TableCell className="border">
                {formatPrice(report.totals.totalSales)}
              </TableCell>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Pagos con billetera digital:
              </th>
              <TableCell className="text-left border">
                {formatPrice(report.totals.totalWalletSales)}
              </TableCell>
            </TableRow>

            <TableRow>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Egreso (Gastos):
              </th>
              <TableCell className="border">
                {formatPrice(totalExpense)}
              </TableCell>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Pagos con tarjeta:
              </th>
              <TableCell className="text-left border">
                {formatPrice(
                  report.totals.totalDebitCardSales +
                    report.totals.totalCreditCardSales,
                )}
              </TableCell>
            </TableRow>

            <TableRow>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Saldo final:
              </th>
              <TableCell className="border">
                {cashShift.status === "closed"
                  ? formatPrice(cashShift.finalAmount)
                  : "-"}
              </TableCell>
              <th className="px-4 text-end align-middle font-medium border bg-accent"></th>
              <TableCell className="border"></TableCell>
            </TableRow>

            <TableRow>
              <th className="px-4 text-end align-middle font-medium border bg-accent">
                Utilidad:
              </th>
              <TableCell className="text-left border">
                {grossProfit.data
                  ? formatPrice(grossProfit.data.utility - totalExpense)
                  : "Datos no disponibles"}
              </TableCell>

              <th className="px-4 text-end align-middle font-medium border bg-accent"></th>
              <TableCell className="border"></TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </div>

      <div className="mt-8">
        <h2 className="text-lg font-medium">Gastos</h2>
      </div>
      <div className="overflow-auto w-screen pr-7">
        <Table className="min-w-[1100px] max-w-[1100px] mt-2">
          <TableCaption>
            Este cuadro representa la información general de cada gasto
            realizado.
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead className="text-center border">Nº</TableHead>
              <TableHead className="text-center border w-1/4">
                Hora y fecha de registro
              </TableHead>
              <TableHead className="text-center border w-2/4">Motivo</TableHead>
              <TableHead className="text-center border">Monto</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {cashShift.expenses.map((expense, index) => (
              <TableRow key={expense.id}>
                <TableCell className="border">{index + 1}</TableCell>
                <TableCell className="border flex flex-col items-start">
                  {shortLocalizeDate(expense.createdAt)}
                </TableCell>
                <TableCell className="border">{expense.description}</TableCell>
                <TableCell className="border">
                  {formatPrice(expense.amount)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="mt-8">
        <h2 className="text-lg font-medium">Ventas</h2>
      </div>
      <div className="overflow-auto w-screen pr-7">
        <Table className="max-w-[1100px] mt-2">
          <TableCaption>
            Este cuadro representa la información general de cada venta
            realizada.
          </TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead className="text-center border">Nº</TableHead>
              <TableHead className="text-center border">
                Hora y fecha de emisión
              </TableHead>
              <TableHead className="text-center border">
                Tipo de comprobante
              </TableHead>
              <TableHead className="text-center border">Código</TableHead>
              <TableHead className="text-center border">Vendedor</TableHead>
              <TableHead className="text-center border">Monto</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {cashShift.orders.map((order, index) => {
              const sale = saleById.get(order.id!);
              // Fecha de venta: solo en pedidos que pasaron por Pedidos por cobrar.
              const saleDate =
                order.externalRef && order.paidAt
                  ? order.paidAt
                  : order.createdAt;
              return (
                <TableRow key={order.id}>
                  <TableCell className="border">{index + 1}</TableCell>
                  <TableCell className="border flex flex-col items-start">
                    {shortLocalizeDate(saleDate)}
                    {order.status == "cancelled" && (
                      <Badge variant="destructive">Venta anulada</Badge>
                    )}
                  </TableCell>
                  <TableCell className="border">
                    {order.documentType === "receipt"
                      ? "Boleta Electrónica"
                      : order.documentType === "invoice"
                        ? "Factura Electrónica"
                        : "Nota de venta"}
                  </TableCell>
                  <TableCell className="border">
                    {order.externalRef && (
                      <Link
                        href={orderHref(order.id!)}
                        className="block font-medium underline underline-offset-2"
                      >
                        {order.externalRef}
                      </Link>
                    )}
                    {documentMapper[order.id!] &&
                      correlative(documentMapper[order.id!])}
                  </TableCell>
                  <TableCell className="border">{cashShift.userName}</TableCell>
                  <TableCell className="border">
                    {formatPrice(order.total)}
                    {sale?.showAggregate && (
                      <p className="text-xs text-muted-foreground">
                        Cobrado en este turno{" "}
                        {formatPrice(sale.collectedInShift)} · Abonos anteriores{" "}
                        {formatPrice(sale.priorAbonos)}
                      </p>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {report.abonos.length > 0 && (
        <>
          <div className="mt-8">
            <h2 className="text-lg font-medium">
              Abonos de pedidos por cobrar
            </h2>
          </div>
          <div className="overflow-auto w-screen pr-7">
            <Table className="max-w-[1100px] mt-2">
              <TableCaption>
                Abonos vigentes registrados en este turno sobre pedidos que no
                quedaron pagados en él. Los abonos anulados del turno se listan
                siempre y no suman.
              </TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-center border">Nº</TableHead>
                  <TableHead className="text-center border">
                    Hora y fecha de registro
                  </TableHead>
                  <TableHead className="text-center border">Pedido</TableHead>
                  <TableHead className="text-center border">Cliente</TableHead>
                  <TableHead className="text-center border">Medio</TableHead>
                  <TableHead className="text-center border">Monto</TableHead>
                  <TableHead className="text-center border">Saldo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.abonos.map((abono, index) => (
                  <TableRow key={abono.paymentId}>
                    <TableCell className="border">{index + 1}</TableCell>
                    <TableCell className="border">
                      {shortLocalizeDate(abono.createdAt)}
                    </TableCell>
                    <TableCell className="border">
                      <Link
                        href={orderHref(abono.orderId)}
                        className="font-medium underline underline-offset-2"
                      >
                        {abono.orderRef}
                      </Link>
                    </TableCell>
                    <TableCell className="border">
                      {abono.customerName ?? "Sin cliente"}
                    </TableCell>
                    <TableCell className="border">
                      {PAYMENT_METHOD_LABEL[abono.method]}
                    </TableCell>
                    <TableCell
                      className={
                        abono.voided
                          ? "border text-muted-foreground line-through"
                          : "border"
                      }
                    >
                      {formatPrice(abono.amount)}
                    </TableCell>
                    <TableCell className="border">
                      <div className="flex flex-col items-start gap-1">
                        {abono.balanceAfter != null
                          ? `Saldo ${formatPrice(abono.balanceAfter)}`
                          : "—"}
                        {abono.voided && (
                          <>
                            <Badge variant="destructive">Anulado</Badge>
                            <span className="text-xs text-muted-foreground">
                              Anulado
                              {abono.voided.byName
                                ? ` por ${abono.voided.byName}`
                                : ""}{" "}
                              el {shortLocalizeDate(abono.voided.at)}
                              {abono.voided.reason
                                ? ` · Motivo: ${abono.voided.reason}`
                                : ""}
                            </span>
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </ScrollArea>
  );
}
