import { KG_UNIT_TYPE, UNIT_UNIT_TYPE } from "@/product/types";
import type { BusinessCustomer, Customer } from "@/customer/types";
import { DocumentType, InvoiceType, Document } from "@/document/types";

export type Discountable = {
  discount?: Discount;
  discountAmount: number;
  netTotal: number;
  total: number;
};

export type PriceSource = "catalog" | "provided";

/** Copia de lo elegido en la línea al momento de la venta. */
export type OrderItemModifierSnapshot = Readonly<{
  modifierId: string | null;
  optionId: string | null;
  modifierName: string;
  optionName: string | null;
  quantity: number;
  cost: number;
  modifierExternalRef: string | null;
  optionExternalRef: string | null;
  sortOrder: number;
}>;

export type OrderItem = {
  id: string;
  productId: string;
  productSku?: string; // TODO: add orderCode to db repository
  productName: string;
  productPhotoUrl?: string;
  productPrice: number;
  quantity: number;
  notes?: string | null;
  // Campos de modificadores e integración: opcionales para no obligar a los
  // sitios que arman líneas a mano; la lectura del repositorio los llena siempre
  // (`modifiersKey` "", `priceSource` "catalog", `modifiers` []).
  /** Precio de catálogo antes de modificadores; null en líneas `provided`. */
  basePrice?: number | null;
  priceSource?: PriceSource;
  modifiersKey?: string;
  modifiers?: OrderItemModifierSnapshot[];
  /** Texto libre del cliente de la integración; va al comprobante. */
  description?: string | null;
  externalRef?: string | null;
  /** El producto es un plato: cada uno va a su comanda y nunca se agrupa en los documentos. */
  isDish?: boolean;
  unitType: typeof KG_UNIT_TYPE | typeof UNIT_UNIT_TYPE;
  netTotal: number;
  total: number;
  createdAt?: Date;
  updatedAt?: Date;
} & Discountable;

export const AMOUNT = "amount";

export type AmountType = typeof AMOUNT;

export const PERCENT = "percent";

export type PercentType = typeof PERCENT;

export type AmountDiscount = {
  value: number;
  type: AmountType;
};

export type PercentDiscount = {
  value: number;
  type: PercentType;
};

export type Discount = AmountDiscount | PercentDiscount;

export type Status = "pending" | "completed" | "cancelled";
export type PaymentStatus = "pending" | "partial" | "paid";

export type Order = {
  id?: string;
  cashShiftId?: string | null;
  companyId: string;
  customerId?: string;
  sellerId?: string | null;
  orderItems: OrderItem[];
  netTotal: number;
  discountAmount: number;
  total: number;
  /** Envío de Delivery (Delivery.fee); ya incluido en `total` y `netTotal`. */
  deliveryFee?: number;
  cancellationReason?: string;
  status: Status;
  paymentStatus?: PaymentStatus;
  externalRef?: string | null;
  clientRevision?: number | null;
  revisedAt?: Date | null;
  paidAt?: Date | null;
  /** `payments` lleva solo los vigentes (§5.18); los anulados van aquí. */
  voidedPayments?: Payment[];
  orderType?: "RETAIL" | "DINE_IN" | "TAKE_AWAY" | "DELIVERY";
  payments: Payment[];
  discount?: Discount;
  documentType: DocumentType;
  document?: Document;
  customer?: Customer;
  createdAt: Date;
  updatedAt?: Date;
};

export type OrderWithBusinessCustomer = Omit<
  Order,
  "customer" | "documentType"
> & {
  customer: BusinessCustomer;
  documentType: InvoiceType;
};

export type PaymentMethod = "cash" | "credit_card" | "debit_card" | "wallet";

export type PaymentGeneralData = {
  id?: string;
  orderId?: string;
  cashShiftId: string;
  amount: number;
  method: PaymentMethod;
  collectionId?: string | null;
  balanceAfter?: number | null;
  collectedById?: string | null;
  collectedByName?: string | null;
  voidedAt?: Date | null;
  voidedById?: string | null;
  voidedByName?: string | null;
  voidReason?: string | null;
  /** Solo lectura del detalle: la caja del abono ya se cerró. */
  shiftClosed?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
};

export type CreditCardPayment = PaymentGeneralData & {
  method: "credit_card";
};

export type DebitCardPayment = PaymentGeneralData & {
  method: "debit_card";
};

export type WalletPayment = PaymentGeneralData & {
  method: "wallet";
  operationCode?: string;
  name?: string;
};

export type CashPayment = PaymentGeneralData & {
  method: "cash";
  received_amount: number;
  change: number;
};

export type Payment =
  | CreditCardPayment
  | DebitCardPayment
  | WalletPayment
  | CashPayment;
