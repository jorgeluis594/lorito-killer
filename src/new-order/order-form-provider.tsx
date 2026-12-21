"use client";

import { type ReactNode, createContext, useState, useContext } from "react";
import { type StoreApi, useStore } from "zustand";

import {
  type OrderFormStore,
  createOrderFormStore,
  initOrderFormStore,
  Actions,
  type AddOrderItemOptions,
  type CartLine,
  type LineMark,
  type SaleLineInput,
} from "./store";
import {
  PackageProductType,
  Product,
  SingleProductType,
  DishProductType,
  UNIT_UNIT_TYPE,
  isSingleProduct,
} from "@/product/types";
import { Discount, OrderItem, Payment, PaymentMethod } from "@/order/types";
import { useToast } from "@/shared/components/ui/use-toast";
import { findProduct } from "@/product/api_repository";

import { mul, plus, sub } from "@/lib/utils";
import { Customer } from "@/customer/types";
import { DocumentType } from "@/document/types";
import calculateDiscount from "@/order/use-cases/calculate_discount";
import { log } from "@/lib/log";
import calculateOrderItemTotals from "@/order/use-cases/calculate-order-item-totals";
import {
  mergeSaleLine,
  type MergeResult,
} from "@/modifier/use-cases/merge-sale-line";
import type { RepricedLine } from "@/new-order/use-cases/reprice-cart-lines";
import {
  applyPriceChanged as applyPriceChangedTo,
  markLineRejected as markLineRejectedIn,
} from "@/new-order/use-cases/apply-server-feedback";

/** Lo que `mergeSaleLine` necesita de una línea: huella y nota siempre presentes. */
const toCartLine = (item: OrderItem): CartLine => ({
  ...item,
  modifiersKey: item.modifiersKey ?? "",
  notes: item.notes ?? null,
});

/** Quita las marcas de líneas que ya no existen y la de la línea que se edita. */
const pruneMarks = (
  marks: Record<string, LineMark>,
  items: ReadonlyArray<{ id: string }>,
  editedId?: string,
): Record<string, LineMark> => {
  const ids = new Set(items.map((item) => item.id));
  return Object.fromEntries(
    Object.entries(marks).filter(([id]) => ids.has(id) && id !== editedId),
  );
};

const OrderFormStoreContext = createContext<StoreApi<OrderFormStore> | null>(
  null,
);

interface OrderFormProviderProps {
  children: ReactNode;
}

export const OrderFormProvider = ({ children }: OrderFormProviderProps) => {
  const [store] = useState(() => createOrderFormStore(initOrderFormStore()));

  return (
    <OrderFormStoreContext.Provider value={store}>
      {children}
    </OrderFormStoreContext.Provider>
  );
};

export const useOrderFormStore = <T,>(
  selector: (store: OrderFormStore) => T,
): T => {
  const orderFormStoreContext = useContext(OrderFormStoreContext);

  if (!orderFormStoreContext) {
    throw new Error(
      "useOrderFormStore must be used within a OrderFormProvider",
    );
  }

  return useStore(orderFormStoreContext, selector);
};

export const useOrderFormActions = (): Actions => {
  const { toast } = useToast();

  const orderFormStoreContext = useContext(OrderFormStoreContext);
  if (!orderFormStoreContext) {
    throw new Error(
      "useOrderFormStore must be used within a OrderFormProvider",
    );
  }

  const stockChecker = (orderItemId: string) => {
    const { order } = orderFormStoreContext.getState();
    const orderItem = order.orderItems.find((item) => item.id === orderItemId);

    if (!orderItem) {
      console.error("Order item not found");
      return;
    }

    findProduct(orderItem.productId).then((response) => {
      if (!response.success) {
        return;
      }

      // TODO: Handle the logic of stock discount on package products
      if (!isSingleProduct(response.data)) return;

      if (response.data.stock === 0) {
        toast({
          description: `Producto ${response.data.name} sin stock`,
          variant: "destructive",
        });
        removeOrderItem(orderItemId);
        return;
      }

      if (response.data.stock < orderItem.quantity) {
        toast({
          description:
            `No hay suficiente stock de ${response.data.name}, stock disponible: ` +
            response.data.stock,
          variant: "destructive",
        });
        orderItem.quantity = response.data.stock;
        orderItem.total = mul(orderItem.productPrice)(orderItem.quantity);

        orderFormStoreContext.setState({
          order: { ...order, orderItems: [...order.orderItems] },
        });

        updateTotal();
      }
    });
  };

  const updateTotal = () => {
    const { order } = orderFormStoreContext.getState();
    order.netTotal = order.orderItems.reduce(
      (acc, item) => plus(acc)(item.total),
      0,
    );

    const discountResponse = calculateDiscount(order);
    if (!discountResponse.success) {
      log.error("calculate_discount", {
        discountResponse,
      });
      return;
    }
    orderFormStoreContext.setState(() => {
      return { order: discountResponse.data };
    });
  };

  const getPayment = (paymentMethod: PaymentMethod): Payment | undefined => {
    const { order } = orderFormStoreContext.getState();
    return order.payments.find((payment) => payment.method === paymentMethod);
  };

  const removePayment = (paymentMethod: PaymentMethod) => {
    const { order } = orderFormStoreContext.getState();
    order.payments = order.payments.filter(
      (payment) => payment.method !== paymentMethod,
    );
    orderFormStoreContext.setState({
      order: { ...order, payments: [...order.payments] },
    });
  };

  const updateOrderItem = (orderItem: OrderItem): void => {
    const { order } = orderFormStoreContext.getState();
    const index = order.orderItems.findIndex(
      (item) => item.id === orderItem.id,
    );
    const response = calculateOrderItemTotals(orderItem);

    if (!response.success) {
      toast({
        variant: "destructive",
        title: "No se pudo agregar la cantidad del producto",
        description: response.message,
      });
      return;
    }

    order.orderItems[index] = response.data;
    orderFormStoreContext.setState({
      order: { ...order, orderItems: [...order.orderItems] },
    });

    updateTotal();
  };

  /**
   * Agrega o actualiza una línea con `mergeSaleLine`: misma línea (producto y
   * huella de modificadores) se suma; con otra huella queda aparte; los platos
   * nunca se fusionan. Devuelve el resultado para que la UI avise de notas
   * unidas o demasiado largas.
   */
  const addOrderItem = (
    orderItem: OrderItem,
    {
      editingIndex = null,
      isDish = false,
      source = "selector",
    }: AddOrderItemOptions = {},
  ): MergeResult<CartLine> => {
    const { order, lineMarks } = orderFormStoreContext.getState();
    const lines = order.orderItems.map(toCartLine);
    const editedId =
      editingIndex !== null ? lines[editingIndex]?.id : undefined;
    const result = mergeSaleLine(lines, toCartLine(orderItem), {
      editingIndex,
      isDish,
      source,
    });
    if (result.noteTooLong) return result;

    const targetIndex =
      result.mergedInto ??
      (editingIndex !== null ? editingIndex : lines.length);
    const totals = calculateOrderItemTotals(result.lines[targetIndex]);
    if (!totals.success) {
      toast({
        variant: "destructive",
        title: "No se pudo agregar el producto",
        description: totals.message,
      });
      return { ...result, lines, mergedInto: null };
    }

    const orderItems = [...result.lines];
    orderItems[targetIndex] = toCartLine(totals.data);
    orderFormStoreContext.setState({
      order: { ...order, orderItems },
      lineMarks: pruneMarks(lineMarks, orderItems, editedId),
    });

    updateTotal();
    stockChecker(orderItems[targetIndex].id);
    return { ...result, lines: orderItems };
  };

  /** Cambia lo elegido de una línea y su cantidad (**Actualizar línea**). */
  const updateOrderItemOptions = (
    orderItemId: string,
    line: SaleLineInput,
    quantity: number,
    { isDish = false }: { isDish?: boolean } = {},
  ): MergeResult<CartLine> | null => {
    const { order } = orderFormStoreContext.getState();
    const index = order.orderItems.findIndex((item) => item.id === orderItemId);
    if (index === -1) return null;
    const item = order.orderItems[index];
    return addOrderItem(
      {
        ...item,
        productPrice: line.productPrice,
        basePrice: line.basePrice,
        priceSource: "catalog",
        modifiersKey: line.modifiersKey,
        modifiers: line.modifiers,
        notes: line.notes === undefined ? item.notes : line.notes,
        quantity,
      },
      { editingIndex: index, isDish, source: "selector" },
    );
  };

  const markLineRejected = (lineIndex: number, message: string) => {
    const { order, lineMarks } = orderFormStoreContext.getState();
    orderFormStoreContext.setState(
      markLineRejectedIn({ order, lineMarks }, lineIndex, message),
    );
  };

  const applyPriceChanged = (failure: {
    repriced?: RepricedLine[];
    message: string;
  }) => {
    const { order, lineMarks } = orderFormStoreContext.getState();
    orderFormStoreContext.setState(
      applyPriceChangedTo({ order, lineMarks }, failure),
    );
  };

  const addProduct = (
    product: Product,
    stock?: number,
    line?: SaleLineInput,
  ) => {
    const quantity = stock || 1;
    const productPrice = line?.productPrice ?? product.price;
    const netTotal = mul(productPrice)(quantity);

    return addOrderItem(
      {
        id: crypto.randomUUID(),
        productId: product.id!,
        productName: product.name,
        productPhotoUrl: product.photos?.[0]?.url,
        productPrice,
        basePrice: line?.basePrice ?? product.price,
        priceSource: "catalog",
        modifiersKey: line?.modifiersKey ?? "",
        modifiers: line?.modifiers ?? [],
        notes: line?.notes ?? null,
        unitType:
          product.type == SingleProductType ? product.unitType : UNIT_UNIT_TYPE,
        quantity,
        netTotal,
        discountAmount: 0,
        total: netTotal,
      },
      {
        source: line ? "selector" : "grid",
        isDish: product.type === DishProductType,
      },
    );
  };

  const setCustomer = (customer: Customer) => {
    const { order } = orderFormStoreContext.getState();

    orderFormStoreContext.setState(() => {
      return { order: { ...order, customer: { ...customer } } };
    });
  };

  function needsRemoveCustomer(
    previousDocumentType: string,
    newDocumentType: string,
  ): boolean {
    return (
      ((previousDocumentType === "receipt" ||
        previousDocumentType === "ticket") &&
        newDocumentType === "invoice") ||
      (previousDocumentType === "invoice" &&
        (newDocumentType === "receipt" || newDocumentType === "ticket"))
    );
  }

  const setDocumentType = (newDocumentType: DocumentType) => {
    const { order } = orderFormStoreContext.getState();
    console.log(
      "Cambio de tipo de documento:",
      order.documentType,
      "->",
      newDocumentType,
    );

    if (needsRemoveCustomer(order.documentType, newDocumentType)) {
      orderFormStoreContext.setState(() => {
        return {
          order: {
            ...order,
            documentType: newDocumentType,
            customer: undefined,
          },
        };
      });
      console.log("Cliente eliminado debido al cambio de documento.");
      return;
    }

    orderFormStoreContext.setState(() => {
      return { order: { ...order, documentType: newDocumentType } };
    });
    console.log("Tipo de documento actualizado:", newDocumentType);
  };

  const removeOrderItem = (orderItemId: string) => {
    const { order } = orderFormStoreContext.getState();
    order.orderItems = order.orderItems.filter(
      (item) => item.id !== orderItemId,
    );

    orderFormStoreContext.setState((state) => {
      return {
        order: { ...order, orderItems: [...order.orderItems] },
        lineMarks: pruneMarks(state.lineMarks, order.orderItems),
      };
    });

    updateTotal();
  };

  const increaseQuantity = (orderItemId: string) => {
    const { order } = orderFormStoreContext.getState();
    const orderItem = order.orderItems.find((item) => item.id === orderItemId);

    if (!orderItem) {
      console.error("Order item not found");
      return;
    }

    const orderItems = order.orderItems.map((item) => {
      if (item.id !== orderItemId) return item;

      const response = calculateOrderItemTotals({
        ...item,
        quantity: item.quantity + 1,
      });

      if (!response.success) {
        toast({
          variant: "destructive",
          title: "No se pudo incrementar la cantidad del producto",
          description: response.message,
        });

        return item;
      }

      return response.data;
    });

    orderItem.quantity += 1;
    orderItem.total = mul(orderItem.productPrice)(orderItem.quantity);
    orderFormStoreContext.setState(() => {
      return { order: { ...order, orderItems: [...orderItems] } };
    });

    updateTotal();
    stockChecker(orderItemId);
  };

  const decreaseQuantity = (orderItemId: string) => {
    const { order } = orderFormStoreContext.getState();
    const orderItem = order.orderItems.find((item) => item.id === orderItemId);

    if (!orderItem) {
      console.error("Order item not found");
      return;
    }

    if (orderItem.quantity <= 0) {
      toast({
        description: "La cantidad no puede ser menor a 0",
        variant: "destructive",
      });
      removeOrderItem(orderItemId);
      return;
    }

    if (orderItem.quantity == 1) {
      removeOrderItem(orderItemId);
      return;
    }
    const orderItems = order.orderItems.map((item) => {
      if (item.id !== orderItemId) return item;

      const response = calculateOrderItemTotals({
        ...item,
        quantity: sub(item.quantity)(1),
      });

      if (!response.success) {
        toast({
          variant: "destructive",
          title: "No se pudo disminuir la cantidad del producto",
          description: response.message,
        });

        return item;
      }

      return response.data;
    });

    orderFormStoreContext.setState(() => {
      return { order: { ...order, orderItems: [...orderItems] } };
    });

    updateTotal();
    stockChecker(orderItemId);
  };

  const getPaidAmount = (): number => {
    const { order } = orderFormStoreContext.getState();
    return (order.payments || []).reduce(
      (acc, payment) => plus(acc)(payment.amount),
      0,
    );
  };

  const setDiscount = (discount?: Discount) => {
    const { order } = orderFormStoreContext.getState();

    const discountResponse = calculateDiscount({
      ...order,
      discount: discount,
    });
    if (!discountResponse.success) {
      log.error("calculate_discount_failed", {
        discount,
        discountResponse,
      });
      return;
    }

    orderFormStoreContext.setState({
      order: discountResponse.data,
    });
  };

  const setItemDiscount = (orderItemId: string, discount: Discount | null) => {
    const { order } = orderFormStoreContext.getState();
    const orderItem = order.orderItems.find((item) => item.id === orderItemId);

    if (!orderItem) {
      console.error("Order item not found");
      return;
    }

    const orderItems = order.orderItems.map((item) => {
      if (item.id !== orderItemId) return item;
      if (!discount) {
        return {
          ...item,
          discount: undefined,
          discountAmount: 0,
          total: item.netTotal,
        };
      }

      const response = calculateDiscount({
        ...item,
        discount: discount,
      });

      if (!response.success) {
        toast({
          variant: "destructive",
          title: "No se pudo aplicar el descuento al producto",
          description: response.message,
        });

        return item;
      }

      return response.data;
    });

    orderFormStoreContext.setState(() => {
      return { order: { ...order, orderItems: [...orderItems] } };
    });

    updateTotal();
  };

  return {
    addProduct,
    updateOrderItemOptions,
    markLineRejected,
    applyPriceChanged,
    dismissPriceNotice: () =>
      orderFormStoreContext.setState({ priceNotice: null }),
    setDocumentType,
    setCustomer,
    setDiscount,
    removeOrderItem,
    addOrderItem,
    updateOrderItem,
    setItemDiscount,
    // La línea sin modificadores del producto: con modificadores un producto
    // puede tener varias líneas.
    getOrderItemByProduct: (productId: string) => {
      const { order } = orderFormStoreContext.getState();
      return order.orderItems.find(
        (item) => item.productId === productId && !item.modifiersKey,
      );
    },
    resetPayment: () => {
      const { order } = orderFormStoreContext.getState();
      orderFormStoreContext.setState({
        order: { ...order, payments: [] },
        paymentMode: "none",
      });
    },
    removeCustomer: () => {
      const { order } = orderFormStoreContext.getState();

      orderFormStoreContext.setState({
        order: { ...order, customer: undefined },
      });
    },
    reset: () => {
      const {
        order: { cashShiftId, companyId },
      } = orderFormStoreContext.getState();
      const { order, ...rest } = initOrderFormStore();
      orderFormStoreContext.setState({
        ...rest,
        order: { ...order, cashShiftId: cashShiftId, companyId: companyId },
      });
    },
    increaseQuantity,
    decreaseQuantity,
    setPaymentMode: (mode: OrderFormStore["paymentMode"]) => {
      orderFormStoreContext.setState({ paymentMode: mode });
    },
    getPaidAmount,
    addPayment: (payment) => {
      const { order } = orderFormStoreContext.getState();
      if (getPayment(payment.method)) {
        removePayment(payment.method);
        order.payments = order.payments.filter(
          (storedPayment) => storedPayment.method !== payment.method,
        );
      }

      if (payment.amount > order.netTotal - getPaidAmount()) {
        return {
          success: false,
          message: "El monto pagado es mayor que el a pagar",
        };
      }

      orderFormStoreContext.setState({
        order: {
          ...order,
          payments: [...order.payments, payment],
        },
      });

      return { success: true, data: { ...payment } };
    },
    setPayments: (payments) => {
      const { order } = orderFormStoreContext.getState();
      orderFormStoreContext.setState({ order: { ...order, payments } });
    },
    removePayment,
    removeAllPayments: () => {
      const { order } = orderFormStoreContext.getState();

      orderFormStoreContext.setState({
        order: { ...order, payments: [] },
      });
    },
    setCashShift: (cashShift) => {
      const { order } = orderFormStoreContext.getState();
      orderFormStoreContext.setState({
        order: {
          ...order,
          cashShiftId: cashShift.id,
          companyId: cashShift.companyId,
        },
      });
    },
  };
};
