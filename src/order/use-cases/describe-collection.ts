import { formatPriceWithoutCurrency } from "@/lib/utils";
import {
  COLLECTION_MESSAGES,
  type CollectionFailure,
} from "@/order/collection-schema";
import type { CollectibleState } from "@/order/collectible";

/** Qué hará el pago que se está escribiendo. */
export type CollectionMode = "abono" | "settle" | "emit";

const cents = (amount: number) => Math.round(amount * 100);

/** «S/ 978.00», con el espacio simple de los textos del producto. */
export const soles = (amount: number) =>
  `S/ ${formatPriceWithoutCurrency(amount)}`;

/** `null` si el texto no es un importe con a lo sumo dos decimales. */
export function parseMoney(text: string): number | null {
  const value = text.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
  return Number(value);
}

export type AmountCheck = Readonly<{
  mode: CollectionMode | null;
  amount: number | null;
  error: string | null;
}>;

/**
 * Valida «Monto a cobrar» contra el saldo que ve la pantalla. El servidor
 * repite la decisión; esto solo evita enviar lo evidentemente inválido.
 */
export function checkCollectionAmount(
  view: { state: CollectibleState; balance: number },
  text: string,
): AmountCheck {
  if (view.state === "zero_balance")
    return { mode: "emit", amount: 0, error: null };
  const amount = parseMoney(text);
  if (amount === null || amount <= 0 || cents(amount) > cents(view.balance))
    return {
      mode: null,
      amount,
      error: COLLECTION_MESSAGES.invalid_amount({ balance: view.balance }),
    };
  return {
    mode: cents(amount) === cents(view.balance) ? "settle" : "abono",
    amount,
    error: null,
  };
}

export function collectionModeNote(mode: CollectionMode | null): string | null {
  if (mode === "abono")
    return "Es un abono: no emite comprobante ni descuenta stock";
  if (mode === "settle")
    return "Salda el pedido: se emitirá el comprobante y se descontará el stock";
  return null;
}

export type CollectionFooter = Readonly<{
  label: string;
  amountText: string | null;
  caption: string | null;
  button: string;
}>;

/** Pie fijo de la pantalla de cobro: rótulo, importe grande, línea y botón. */
export function collectionFooter(input: {
  mode: CollectionMode | null;
  methodLabel: string | null;
  amount: number | null;
  balance: number;
  total: number;
}): CollectionFooter {
  const { mode, methodLabel, amount, balance, total } = input;
  const withMethod = (prefix: string) =>
    methodLabel ? `${prefix} · ${methodLabel}` : prefix;
  if (mode === "emit")
    return {
      label: "Sin monto por cobrar",
      amountText: null,
      caption: null,
      button: `Emitir comprobante · ${soles(total)}`,
    };
  if (mode === "abono" && amount !== null)
    return {
      label: withMethod("Abono"),
      amountText: soles(amount),
      caption: `Saldo después del abono: ${soles((cents(balance) - cents(amount)) / 100)}`,
      button: `Registrar abono · ${soles(amount)}`,
    };
  if (mode === "settle" && amount !== null)
    return {
      label: withMethod("Pago final"),
      amountText: soles(amount),
      caption: "Salda el pedido",
      button: `Confirmar pago · ${soles(amount)}`,
    };
  return {
    label: "Monto a cobrar",
    amountText: null,
    caption: null,
    button: "Registrar abono",
  };
}

export const UNCERTAIN_COLLECT_MESSAGE =
  "No sabemos si el pago se registró. Consulta antes de volver a cobrar";
export const UNCERTAIN_EMIT_MESSAGE =
  "No sabemos si el comprobante se emitió. Consulta antes de volver a emitir";
export const OFFLINE_MESSAGE =
  "No se pudo enviar. No se registró ningún pago ni comprobante";
export const CLOSED_SHIFT_ABONOS_NOTICE =
  "Este pedido tiene abonos de cajas ya cerradas. Confirma con el cliente lo pagado antes de cobrar";

/** Qué intento se consulta con `verifyOrderCollection`. */
export type AttemptKind = "collect" | "emit";

/** Un intento de cobro: su tipo y el `collectionId` que lo identifica en el servidor. */
export type Attempt = Readonly<{ kind: AttemptKind; collectionId: string }>;

/**
 * Un reenvío del mismo intento reutiliza su `collectionId` (el servidor lo
 * reconoce y nunca duplica el pago); otro tipo de intento genera uno nuevo.
 */
export function attemptFor(
  current: Attempt | null,
  kind: AttemptKind,
  makeId: () => string,
): Attempt {
  return current?.kind === kind ? current : { kind, collectionId: makeId() };
}

/**
 * Qué intento queda tras la respuesta: un cobro hecho o un rechazo con
 * `reason` cierran el intento; sin respuesta, el intento sigue y se reenvía
 * con el mismo `collectionId`.
 */
export function attemptAfter(
  attempt: Attempt,
  response: { success: boolean; reason?: string },
): Attempt | null {
  return isUnknownOutcome(response) ? attempt : null;
}

/** Mensaje de stock según el modo y si quien cobra puede mover stock. */
export function stockFailureMessage(
  failure: Pick<CollectionFailure, "productName" | "available" | "required">,
  kind: AttemptKind,
  canAdjustStock: boolean,
): string {
  const base = COLLECTION_MESSAGES.stock({
    productName: failure.productName ?? "un producto",
    available: failure.available ?? 0,
    required: failure.required ?? 0,
  });
  if (!canAdjustStock)
    return `${base}. Pide a un cajero o administrador que registre el ajuste`;
  return `${base}. Registra un «Nuevo ajuste» de tipo «Incremento» en Movimientos de stock y ${
    kind === "emit" ? "vuelve a emitir el comprobante" : "vuelve a cobrar"
  }`;
}

export type CollectionFeedback = Readonly<{
  message: string;
  /** Error del campo «Monto a cobrar». */
  amountError?: string;
  /** **Usar el saldo S/ X**. */
  useBalance?: number;
  /** **Emitir comprobante** (el pedido ya no tiene saldo). */
  offerEmit?: boolean;
  /** **Cobrar** (la emisión descubrió un saldo nuevo). */
  offerCollect?: boolean;
  openCashShiftLink?: boolean;
  stockLink?: boolean;
  /** Enlace al comprobante de un pedido ya pagado. */
  documentId?: string;
  /** Hay que releer el pedido: la pantalla mostraba datos viejos. */
  reload: boolean;
  /** El pedido ya no está por cobrar: no hay a dónde seguir. */
  gone?: boolean;
}>;

const REFRESHING: ReadonlyArray<CollectionFailure["reason"]> = [
  "total_changed",
  "balance_changed",
  "zero_balance",
  "overpaid",
  "already_paid",
];

/**
 * Traduce un rechazo del servidor a lo que ve el cajero. La pantalla decide
 * por `reason`; los textos son los del producto. Nada cambia solo: el monto
 * escrito se conserva y **Usar el saldo** lo cambia solo si el cajero lo pide.
 */
export function describeCollectionFailure(
  failure: CollectionFailure,
  context: {
    kind: AttemptKind;
    attemptedAmount: number;
    viewBalance: number;
    canAdjustStock: boolean;
  },
): CollectionFeedback {
  const reload = REFRESHING.includes(failure.reason);
  switch (failure.reason) {
    case "total_changed": {
      const balance = failure.balance ?? 0;
      if (context.kind === "emit")
        return {
          message: failure.message,
          offerCollect: balance > 0,
          reload,
        };
      const wasSettling =
        cents(context.attemptedAmount) === cents(context.viewBalance);
      const exceeds = cents(context.attemptedAmount) > cents(balance);
      const becomesAbono = wasSettling && !exceeds;
      return {
        message: becomesAbono
          ? `${failure.message}. ${soles(context.attemptedAmount)} ahora sería un abono. Para saldar, cobra ${soles(balance)}`
          : failure.message,
        amountError: exceeds
          ? COLLECTION_MESSAGES.invalid_amount({ balance })
          : undefined,
        useBalance: wasSettling || exceeds ? balance : undefined,
        reload,
      };
    }
    case "zero_balance":
      return { message: failure.message, offerEmit: true, reload };
    case "already_paid":
      return {
        message: failure.message,
        documentId: failure.documentId,
        reload,
      };
    case "no_cash_shift":
      return { message: failure.message, openCashShiftLink: true, reload };
    case "stock":
      return {
        message: stockFailureMessage(
          failure,
          context.kind,
          context.canAdjustStock,
        ),
        stockLink: context.canAdjustStock,
        reload,
      };
    case "not_collectible":
      return { message: failure.message, reload, gone: true };
    default:
      return { message: failure.message, reload };
  }
}

/** Una respuesta sin `reason` no dice qué pasó con el cobro: estado desconocido. */
export const isUnknownOutcome = (response: {
  success: boolean;
  reason?: string;
}) => !response.success && !response.reason;

export const METHOD_LABELS: Record<string, string> = {
  debit_card: "Tarjeta de débito",
  credit_card: "Tarjeta de crédito",
  wallet: "Yape / Plin",
  cash: "Efectivo",
  combine: "Combinado",
  CASH: "Efectivo",
  DEBIT_CARD: "Tarjeta de débito",
  CREDIT_CARD: "Tarjeta de crédito",
  WALLET: "Yape / Plin",
};
