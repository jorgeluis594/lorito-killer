import Decimal from "decimal.js";
import { formatInTimeZone } from "date-fns-tz";
import type { CollectibleState } from "@/order/collectible";
import type { Payment } from "@/order/types";
import { walletPaymentReference } from "@/order/wallet-payment";
import { formatPrice, paymentMethodToText } from "@/lib/utils";
import { Badge } from "@/shared/components/ui/badge";
import PaymentVoidDialog, {
  ClosedShiftNotice,
} from "@/order/components/payment-void-dialog";

export const formatDateTime = (date: Date) =>
  formatInTimeZone(date, "America/Lima", "dd/MM/yyyy HH:mm");

export const formatDay = (date: Date) =>
  formatInTimeZone(date, "America/Lima", "dd/MM/yyyy");

export const OVERPAID_NOTICE =
  "La revisión dejó el total por debajo de lo pagado. No entregues dinero desde la caja: la devolución todavía no se registra en el ERP. Avisa al administrador";

export const PAYMENT_STATE_LABEL: Record<CollectibleState, string> = {
  pending: "Pendiente",
  partial: "Pago parcial",
  overpaid: "Pagado de más",
  zero_balance: "Por emitir comprobante",
  paid: "Pagado",
};

export type OrderPaymentsProps = {
  total: number;
  /** Solo vigentes. */
  payments: ReadonlyArray<Payment>;
  /** Anulados: siguen en la lista, atenuados, y no suman a «Pagado». */
  voidedPayments?: ReadonlyArray<Payment>;
  /** Pedido de una integración: muestra «Pagado» y «Saldo». */
  managed: boolean;
  state: CollectibleState | null;
  /** `payments:update`, pedido gestionado y no pagado. */
  canVoid: boolean;
  /** El pedido no está pagado: una caja cerrada explica por qué no se anula. */
  closedShiftNotice: boolean;
};

const sum = (payments: ReadonlyArray<Payment>) =>
  payments.reduce((acc, p) => acc.plus(p.amount), new Decimal(0));

export const voidDescription = (
  state: CollectibleState | null,
  total: number,
  paid: Decimal,
  amount: number,
): string => {
  const afterPaid = paid.minus(amount);
  if (state === "overpaid") {
    return `El abono sale de los totales del turno y lo pagado baja a ${formatPrice(afterPaid.toNumber())}. No registra una devolución ni saca dinero de la caja: úsalo solo para corregir un abono mal digitado`;
  }
  return `El abono sale de los totales del turno y el saldo vuelve a ${formatPrice(new Decimal(total).minus(afterPaid).toNumber())}. No registra una devolución: úsalo solo para corregir un abono mal registrado`;
};

/** Bloque «Pagos» del detalle: lo ven solo los roles con `payments:read`. */
export default function OrderPayments({
  total,
  payments,
  voidedPayments = [],
  managed,
  state,
  canVoid,
  closedShiftNotice,
}: OrderPaymentsProps) {
  const paid = sum(payments);
  const balance = new Decimal(total).minus(paid);
  const rows = [...payments, ...voidedPayments].sort(
    (a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
  );

  return (
    <section aria-labelledby="order-payments-title" className="mt-8">
      <h3 id="order-payments-title" className="mb-2 text-base font-bold">
        Pagos
      </h3>
      {rows.length === 0 ? (
        <p className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
          Todavía no hay pagos registrados
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {rows.map((payment) => {
            const voided = !!payment.voidedAt;
            const reference = walletPaymentReference(payment);
            return (
              <li
                key={payment.id}
                className="flex flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className={voided ? "min-w-0 opacity-60" : "min-w-0"}>
                  <p className="font-medium">
                    {paymentMethodToText(payment.method)}
                    {voided && (
                      <Badge variant="outline" className="ml-2 align-middle">
                        Anulado
                      </Badge>
                    )}
                  </p>
                  {reference && (
                    <p className="break-all text-sm text-muted-foreground">
                      {reference}
                    </p>
                  )}
                  <p className="text-sm text-muted-foreground">
                    {payment.createdAt ? formatDateTime(payment.createdAt) : "—"}
                    {payment.collectedByName
                      ? ` · Cobró ${payment.collectedByName}`
                      : ""}
                  </p>
                  {voided && (
                    <p className="text-sm text-muted-foreground">
                      Anulado
                      {payment.voidedByName ? ` por ${payment.voidedByName}` : ""}
                      {payment.voidedAt
                        ? ` el ${formatDateTime(payment.voidedAt)}`
                        : ""}
                      {payment.voidReason
                        ? ` · Motivo: ${payment.voidReason}`
                        : ""}
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-start gap-2 sm:items-end">
                  <p
                    className={
                      voided
                        ? "tabular-nums text-muted-foreground opacity-60"
                        : "font-medium tabular-nums"
                    }
                  >
                    {formatPrice(payment.amount)}
                  </p>
                  {!voided && canVoid && !payment.shiftClosed && payment.id && (
                    <PaymentVoidDialog
                      paymentId={payment.id}
                      amountText={formatPrice(payment.amount)}
                      description={voidDescription(
                        state,
                        total,
                        paid,
                        payment.amount,
                      )}
                    />
                  )}
                  {!voided && closedShiftNotice && payment.shiftClosed && (
                    <div className="flex flex-col items-start gap-1 sm:items-end">
                      <p className="text-sm text-muted-foreground">
                        Caja cerrada: no se puede anular
                      </p>
                      <ClosedShiftNotice />
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {managed && (
        <dl className="mt-3 ml-auto w-full max-w-xs space-y-1 text-sm">
          <div className="flex justify-between">
            <dt>Total</dt>
            <dd className="tabular-nums">{formatPrice(total)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Pagado</dt>
            <dd className="tabular-nums">{formatPrice(paid.toNumber())}</dd>
          </div>
          <div className="flex justify-between font-bold">
            <dt>Saldo</dt>
            <dd className="tabular-nums">
              {state === "overpaid"
                ? "—"
                : formatPrice(Decimal.max(balance, 0).toNumber())}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}
