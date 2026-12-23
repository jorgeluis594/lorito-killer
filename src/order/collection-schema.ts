import { z } from "zod";
import type { successResponse } from "@/lib/types";
import type { CollectibleState } from "@/order/collectible";
import type { OrderItemModifierSnapshot } from "@/order/types";
import { TableReceiptSchema } from "@/table/payment-schema";
import { formatPriceWithoutCurrency } from "@/lib/utils";

// Sin el tope de 7 dígitos del cobro de mesas: la API acepta totales de más enteros.
const money = z
  .number()
  .finite()
  .nonnegative()
  .max(999999999999)
  .multipleOf(0.01);

export const COLLECTION_METHODS = [
  "debit_card",
  "credit_card",
  "wallet",
  "cash",
  "combine",
] as const;

/** Entrada de «Cobrar» y «Emitir comprobante» de un pedido por cobrar (§5.8). */
export const CollectOrderPaymentSchema = z
  .object({
    collectionId: z.string().uuid(),
    orderId: z.string().uuid(),
    expectedTotal: money,
    expectedBalance: money,
    cashShiftId: z.string().uuid(),
    /** 0 solo en modo emisión. */
    amount: money,
    /** Ausente si `amount` = 0. */
    method: z.enum(COLLECTION_METHODS).optional(),
    cashReceived: money.optional(),
    contributions: z
      .object({
        cash: money,
        debit_card: money,
        credit_card: money,
        wallet: money,
      })
      .optional(),
    wallet: z
      .object({ name: z.string().max(80), operationCode: z.string().max(100) })
      .optional(),
    /** Obligatorio al saldar o emitir. */
    receipt: TableReceiptSchema.optional(),
  })
  .strict();
export type CollectOrderPaymentInput = z.infer<
  typeof CollectOrderPaymentSchema
>;

export const VerifyOrderCollectionSchema = z
  .object({
    orderId: z.string().uuid(),
    collectionId: z.string().uuid(),
    /** Qué intento se consulta: cobrar (abono o saldo) o emitir sin pago. */
    kind: z.enum(["collect", "emit"]),
  })
  .strict();
export type VerifyOrderCollectionInput = z.infer<
  typeof VerifyOrderCollectionSchema
>;

export type CollectionResult =
  | Readonly<{
      kind: "abono";
      orderId: string;
      amount: number;
      method: string;
      balance: number;
    }>
  | Readonly<{
      kind: "settled";
      orderId: string;
      documentId: string;
      documentType: string;
      total: number;
    }>
  | Readonly<{
      kind: "emitted";
      orderId: string;
      documentId: string;
      documentType: string;
      total: number;
    }>;

export type CollectionFailureReason =
  | "not_collectible"
  | "total_changed"
  | "balance_changed"
  | "already_paid"
  | "overpaid"
  | "zero_balance"
  | "invalid_amount"
  | "receipt_required"
  | "zero_total_document"
  | "no_cash_shift"
  | "payment_invalid"
  | "stock"
  | "stock_unverifiable"
  | "document_failed";

export type CollectionFailure = Readonly<{
  success: false;
  message: string;
  reason: CollectionFailureReason;
  /** `number` solo al presentar; el cálculo es Decimal. */
  total?: number;
  balance?: number;
  documentId?: string;
  productName?: string;
  available?: number;
  required?: number;
}>;

export type CollectionResponse =
  | successResponse<CollectionResult>
  | CollectionFailure;

export type VerifyCollectionResponse =
  | successResponse<
      | { registered: true; result: CollectionResult }
      | { registered: false; order: CollectibleOrderView }
    >
  | CollectionFailure;

const soles = (amount: number) => `S/ ${formatPriceWithoutCurrency(amount)}`;

/** Mensajes del producto; la UI completa `stock` y `document_failed` con sus campos. */
export const COLLECTION_MESSAGES = {
  not_collectible: () => "Este pedido no está por cobrar",
  total_changed: (f: { total: number; balance: number; emit?: boolean }) =>
    f.emit
      ? `El total del pedido cambió a ${soles(f.total)}. Ahora tiene saldo ${soles(f.balance)}`
      : `El total del pedido cambió a ${soles(f.total)}. El saldo ahora es ${soles(f.balance)}`,
  balance_changed: (f: { balance: number }) =>
    `El saldo cambió a ${soles(f.balance)}`,
  already_paid: () => "Este pedido ya está pagado",
  overpaid: (f: { excess: number }) =>
    `Este pedido tiene pagado de más ${soles(f.excess)} y no se puede cobrar`,
  zero_balance: () => "Este pedido ya no tiene saldo. Emite su comprobante",
  invalid_amount: (f: { balance: number }) =>
    `El monto debe ser mayor que ${soles(0)} y no mayor que el saldo (${soles(f.balance)})`,
  receipt_required: () => "Elige el comprobante para cerrar la venta",
  zero_total_document: () =>
    "Un comprobante electrónico no puede ser de S/ 0.00",
  no_cash_shift: () => "Abre la caja para cobrar",
  stock: (f: { productName: string; available: number; required: number }) =>
    `No hay stock suficiente de ${f.productName} (disponible ${f.available}, se necesitan ${f.required})`,
  stock_unverifiable: () =>
    "No se pudo verificar el stock de un producto del pedido. Revisa que siga existiendo y vuelve a intentar",
  document_failed_settle: (cause?: string) =>
    `No se registró el pago: no se pudo generar el comprobante${cause ? ` (${cause})` : ""}`,
  document_failed_emit: (cause?: string) =>
    `No se emitió el comprobante${cause ? ` (${cause})` : ""}`,
} as const;

export const collectionFailure = (
  reason: CollectionFailureReason,
  message: string,
  extra: Partial<
    Pick<
      CollectionFailure,
      | "total"
      | "balance"
      | "documentId"
      | "productName"
      | "available"
      | "required"
    >
  > = {},
): CollectionFailure => ({ success: false, reason, message, ...extra });

// ---------------------------------------------------------------------------
// Lectura para las pantallas de Pedidos por cobrar (T9, T12).
// ---------------------------------------------------------------------------

export type CollectibleOrderRow = Readonly<{
  id: string;
  externalRef: string | null;
  customerName: string | null;
  sellerName: string | null;
  total: number;
  paid: number;
  balance: number;
  state: CollectibleState;
  createdAt: Date;
}>;

export type CollectibleSummary = Readonly<{
  balanceDue: number;
  balanceDueCount: number;
  unsettledAbonos: number;
  overpaid: number;
  overpaidCount: number;
}>;

export type CollectibleListResult = Readonly<{
  rows: CollectibleOrderRow[];
  page: number;
  pageSize: number;
  totalRows: number;
  summary: CollectibleSummary;
  loadedAt: Date;
}>;

export type CollectibleOrderLine = Readonly<{
  id: string;
  productId: string;
  name: string;
  description: string | null;
  notes: string | null;
  quantity: number;
  unitPrice: number;
  total: number;
  modifiers: ReadonlyArray<OrderItemModifierSnapshot>;
}>;

export type CollectibleOrderPayment = Readonly<{
  id: string;
  method: "cash" | "credit_card" | "debit_card" | "wallet";
  amount: number;
  balanceAfter: number | null;
  createdAt: Date;
  cashShiftId: string;
  shiftClosed: boolean;
  collectedByName: string | null;
  voidedAt: Date | null;
  voidedByName: string | null;
  voidReason: string | null;
}>;

export type CollectibleOrderView = Readonly<{
  id: string;
  externalRef: string | null;
  createdAt: Date;
  status: string;
  paymentStatus: "PENDING" | "PARTIAL" | "PAID";
  customer: Readonly<{
    id: string;
    name: string | null;
    documentType: string | null;
    documentNumber: string | null;
    address: string | null;
  }> | null;
  seller: Readonly<{ id: string; name: string | null }> | null;
  total: number;
  paid: number;
  balance: number;
  state: CollectibleState;
  lines: CollectibleOrderLine[];
  payments: CollectibleOrderPayment[];
  /** Algún abono vigente es de una caja ya cerrada (aviso «Este pedido tiene abonos de cajas ya cerradas…»). */
  hasClosedShiftAbonos: boolean;
  loadedAt: Date;
}>;
