import { createStore } from "zustand/vanilla";

import {
  Discount,
  Order,
  OrderItem,
  Payment,
  PaymentMethod,
} from "@/order/types";
import { Product } from "@/product/types";
import { response } from "@/lib/types";
import { CashShift } from "@/cash-shift/types";
import { Customer } from "@/customer/types";
import { DocumentType } from "@/document/types";
import type { MergeResult } from "@/modifier/use-cases/merge-sale-line";
import type { CatalogPricedLine } from "@/modifier/use-cases/price-catalog-line";
import type { ErrorResponse } from "@/lib/types";

/** Línea del carrito con la huella y la nota que usa `mergeSaleLine`. */
export type CartLine = OrderItem & {
  modifiersKey: string;
  notes: string | null;
};

export type AddOrderItemOptions = {
  /** Posición de la línea que se edita (**Actualizar línea**). */
  editingIndex?: number | null;
  isDish?: boolean;
  /** `grid` es el botón de la grilla: no cambia la nota existente. */
  source?: "selector" | "grid";
};

/** Marca de una línea tras una respuesta del servidor. */
export type LineMark =
  /** `LineRejected`: la línea no se pudo valorar; el resto queda intacto. */
  | { kind: "rejected"; message: string }
  /** `PriceChanged`: el servidor dio otro precio unitario. */
  | { kind: "repriced" };

/** Lo que el selector (o «Siempre incluido») aporta a una línea del carrito. */
export type SaleLineInput = Pick<
  CatalogPricedLine,
  "basePrice" | "productPrice" | "modifiersKey" | "modifiers"
> & { notes?: string | null };

export type OrderFormStore = {
  order: Order;
  paymentMode: "card" | "wallet" | "cash" | "none" | "combine";
  /** Marcas por `OrderItem.id`; se limpian al editar o quitar la línea. */
  lineMarks: Record<string, LineMark>;
  /** Aviso de `PriceChanged` con el total nuevo y el anterior. */
  priceNotice: string | null;
};

export type Actions = {
  /** Agrega un producto; con `line` lleva lo elegido en el selector. */
  addProduct: (
    product: Product,
    stock?: number,
    line?: SaleLineInput,
  ) => MergeResult<CartLine>;
  /** Cambia lo elegido de una línea (**Actualizar línea**). */
  updateOrderItemOptions: (
    orderItemId: string,
    line: SaleLineInput,
    quantity: number,
    options?: { isDish?: boolean },
  ) => MergeResult<CartLine> | null;
  /** Marca la línea que el servidor rechazó (`LineRejected`). */
  markLineRejected: (lineIndex: number, message: string) => void;
  /** Aplica el precio nuevo de `PriceChanged` sin tocar los pagos escritos. */
  applyPriceChanged: (
    failure: Pick<ErrorResponse, "repriced" | "message">,
  ) => void;
  dismissPriceNotice: () => void;
  setDocumentType: (documentType: DocumentType) => void;
  setDiscount: (discount?: Discount) => void;
  setCustomer: (customer: Customer) => void;
  removeCustomer: () => void;
  getOrderItemByProduct: (productId: string) => OrderItem | undefined;
  removeOrderItem: (orderItemId: string) => void;
  addOrderItem: (
    orderItem: OrderItem,
    options?: AddOrderItemOptions,
  ) => MergeResult<CartLine>;
  updateOrderItem: (orderItem: OrderItem) => void;
  reset: () => void;
  increaseQuantity: (productId: string) => void;
  decreaseQuantity: (productId: string) => void;
  setPaymentMode: (mode: OrderFormStore["paymentMode"]) => void;
  addPayment: (payment: Payment) => response<Payment>;
  setPayments: (payments: Payment[]) => void;
  getPaidAmount: () => number;
  removePayment: (paymentMethod: PaymentMethod) => void;
  removeAllPayments: () => void;
  resetPayment: () => void;
  setItemDiscount: (orderItemId: string, discount: Discount | null) => void;
  /**
   * Sets the cash shift and company ID in the order form.
   *
   * This method is responsible for updating the cash shift ID and company ID in the order form.
   * It retrieves the current state of the order form, and then updates the `cashShiftId` and `companyId` fields
   * with the corresponding values from the provided cash shift object.
   *
   * Note: This method currently also sets the `companyId` in the order form, which may not be its responsibility.
   * This aspect of the method's functionality may need to be refactored in the future.
   * To see the implementation of set companyId in the order form, see the `setCompanyId` method in the `order-form-provider.tsx` file.
   *
   * @param {CashShift} cashShift - The cash shift object containing the new cash shift ID and company ID.
   */
  setCashShift: (cashShift: CashShift) => void;
};

const defaultInitState: OrderFormStore = {
  order: {
    createdAt: new Date(),
    cashShiftId: "",
    customerId: undefined,
    companyId: "",
    orderItems: [],
    payments: [],
    status: "pending",
    documentType: "ticket",
    discount: undefined,
    netTotal: 0,
    discountAmount: 0,
    total: 0,
    customer: undefined,
  },
  paymentMode: "none",
  lineMarks: {},
  priceNotice: null,
};

export const initOrderFormStore = (): OrderFormStore => {
  return {
    ...defaultInitState,
    order: { ...defaultInitState.order, orderItems: [] },
    lineMarks: {},
    priceNotice: null,
  };
};

// The actions are set on the context provider
export const createOrderFormStore = (
  initState: OrderFormStore = defaultInitState,
) => {
  return createStore<OrderFormStore>()(() => ({
    ...initState,
  }));
};
