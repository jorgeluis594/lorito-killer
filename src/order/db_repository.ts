import type { Order, OrderItem, Status as OrderStatus } from "@/order/types";
import { FULFILLMENT_ORDER_TYPES } from "@/order/fulfillment-order-types";
import { response, successResponse } from "@/lib/types";
import prisma from "@/lib/prisma";

import {
  $Enums,
  type Payment as PrismaPayment,
  Prisma,
  type Product as PrismaProduct,
  type Order as PrismaOrder,
  type OrderItem as PrismaOrderItem,
  type OrderItemModifier as PrismaOrderItemModifier,
} from "@prisma/client";
import {
  Payment,
  Discount,
  type OrderItemModifierSnapshot,
  type PriceSource,
} from "@/order/types";
import { isCurrentPayment } from "@/order/current-payments";
import PaymentMethod = $Enums.PaymentMethod;
import { UNIT_TYPE_MAPPER } from "@/product/db_repository";
import { prismaToCustomer } from "@/customer/db_repository";
import { log } from "@/lib/log";
import { walletPaymentDetailsSchema } from "./wallet-payment";

async function addOrderItem(
  orderId: string,
  companyId: string,
  orderItem: OrderItem,
): Promise<response<OrderItem>> {
  const {
    productName,
    productSku,
    productPhotoUrl,
    unitType,
    discount,
    modifiers,
    priceSource,
    basePrice,
    ...orderItemData
  } = orderItem;

  try {
    const persistedOrderItem = await prisma().orderItem.create({
      data: {
        ...orderItemData,
        ...(priceSource
          ? { priceSource: PRICE_SOURCE_TO_PRISMA[priceSource] }
          : {}),
        ...(basePrice !== undefined ? { basePrice } : {}),
        discountValue: discount?.value,
        discountType: discount ? DISCOUNT_TYPE_MAPPER[discount.type] : null,
        orderId,
        // Copias de lo elegido, anidadas: un enunciado por línea.
        ...(modifiers?.length
          ? {
              modifiers: {
                createMany: {
                  data: modifiers.map((modifier) => ({
                    ...modifier,
                    companyId,
                  })),
                },
              },
            }
          : {}),
      },
    });

    return {
      success: true,
      data: {
        ...persistedOrderItem,
        ...orderItem,
        basePrice: orderItem.basePrice ?? null,
        priceSource: orderItem.priceSource ?? "catalog",
      },
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

const PRICE_SOURCE_TO_PRISMA: Record<PriceSource, $Enums.PriceSource> = {
  catalog: "CATALOG",
  provided: "PROVIDED",
};

/** Campos de modificadores e integración de una fila de `OrderItem`; las copias se cargan aparte. */
const readOrderItemFields = (oi: PrismaOrderItem) => ({
  basePrice: oi.basePrice?.toNumber() ?? null,
  priceSource: oi.priceSource.toLowerCase() as PriceSource,
  modifiersKey: oi.modifiersKey,
  description: oi.description,
  externalRef: oi.externalRef,
  modifiers: [] as OrderItemModifierSnapshot[],
});

const mapModifierSnapshot = (
  m: PrismaOrderItemModifier,
): OrderItemModifierSnapshot => ({
  modifierId: m.modifierId,
  optionId: m.optionId,
  modifierName: m.modifierName,
  optionName: m.optionName,
  quantity: m.quantity,
  cost: m.cost.toNumber(),
  modifierExternalRef: m.modifierExternalRef,
  optionExternalRef: m.optionExternalRef,
  sortOrder: m.sortOrder,
});

/** Una lectura por conjunto de líneas: copias de modificadores por `orderItemId`, en orden. */
async function loadItemModifiers(
  orderItemIds: string[],
): Promise<Map<string, OrderItemModifierSnapshot[]>> {
  const byItem = new Map<string, OrderItemModifierSnapshot[]>();
  if (!orderItemIds.length) return byItem;
  const rows = await prisma().orderItemModifier.findMany({
    where: { orderItemId: { in: orderItemIds } },
    orderBy: [{ sortOrder: "asc" }, { modifierName: "asc" }],
  });
  for (const row of rows) {
    const list = byItem.get(row.orderItemId) ?? [];
    list.push(mapModifierSnapshot(row));
    byItem.set(row.orderItemId, list);
  }
  return byItem;
}

/** Un solo `user.findMany` con los nombres de quien cobró y de quien anuló. */
async function loadUserNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const users = await prisma().user.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true },
  });
  return new Map(users.map((u) => [u.id, u.name ?? ""]));
}

/** Ids de las cajas ya cerradas entre las de los pagos recibidos. */
async function loadClosedShiftIds(shiftIds: string[]): Promise<Set<string>> {
  const unique = [...new Set(shiftIds)];
  if (!unique.length) return new Set();
  const shifts = await prisma().cashShift.findMany({
    where: { id: { in: unique }, status: "CLOSED" },
    select: { id: true },
  });
  return new Set(shifts.map((s) => s.id));
}

const withPaymentNames = (
  payment: Payment,
  names: Map<string, string>,
  closedShiftIds: Set<string>,
): Payment => ({
  ...payment,
  shiftClosed: closedShiftIds.has(payment.cashShiftId),
  ...(payment.collectedById && names.has(payment.collectedById)
    ? { collectedByName: names.get(payment.collectedById) }
    : {}),
  ...(payment.voidedById && names.has(payment.voidedById)
    ? { voidedByName: names.get(payment.voidedById) }
    : {}),
});

/** Agrega copias de modificadores y nombres a un pedido ya transformado (solo detalle y copias impresas). */
async function enrichOrderDetail(order: Order): Promise<Order> {
  const itemIds = order.orderItems.map((item) => item.id);
  const allPayments = [...order.payments, ...(order.voidedPayments ?? [])];
  const [modifiers, names, closedShiftIds] = await Promise.all([
    loadItemModifiers(itemIds),
    loadUserNames(
      allPayments
        .flatMap((p) => [p.collectedById, p.voidedById])
        .filter((id): id is string => !!id),
    ),
    loadClosedShiftIds(allPayments.map((p) => p.cashShiftId)),
  ]);
  return {
    ...order,
    orderItems: order.orderItems.map((item) => ({
      ...item,
      modifiers: modifiers.get(item.id) ?? [],
    })),
    payments: order.payments.map((p) =>
      withPaymentNames(p, names, closedShiftIds),
    ),
    voidedPayments: (order.voidedPayments ?? []).map((p) =>
      withPaymentNames(p, names, closedShiftIds),
    ),
  };
}

const STATUS_TO_PRISMA_MAPPER: Record<OrderStatus, $Enums.OrderStatus> = {
  pending: "PENDING",
  completed: "COMPLETED",
  cancelled: "CANCELLED",
};

const PRISMA_TO_STATUS_MAPPER: Record<$Enums.OrderStatus, OrderStatus> = {
  PENDING: "pending",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
};

type Optional<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>;
type PaymentPrismaMatch = Optional<
  PrismaPayment,
  | "id"
  | "orderId"
  | "createdAt"
  | "updatedAt"
  | "data"
  | "collectionId"
  | "balanceAfter"
  | "voidedAt"
  | "voidedById"
  | "voidReason"
>;

function mapPaymentToPrisma(input: Payment): PaymentPrismaMatch {
  // Los campos de solo lectura del dominio (nombres, importes como número) no
  // son columnas; `balanceAfter` se guarda como Decimal.
  const {
    balanceAfter,
    collectedById: _collectedById,
    collectedByName: _collectedByName,
    voidedByName: _voidedByName,
    shiftClosed: _shiftClosed,
    ...payment
  } = input;
  const extras =
    balanceAfter == null
      ? {}
      : { balanceAfter: new Prisma.Decimal(balanceAfter) };
  return { ...mapPaymentBase(payment), ...extras };
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

function mapPaymentBase(
  payment: DistributiveOmit<Payment, "balanceAfter">,
): PaymentPrismaMatch {
  if (payment.method === "cash") {
    const { received_amount, change, ...paymentData } = payment;
    return {
      ...paymentData,
      method: payment.method.toUpperCase() as PaymentMethod,
      amount: new Prisma.Decimal(paymentData.amount),
      data: { received_amount, change },
    };
  } else if (payment.method == "wallet") {
    const details = walletPaymentDetailsSchema.safeParse(payment);
    if (!details.success) throw new Error(details.error.issues[0].message);
    const {
      name: _name,
      operationCode: _operationCode,
      ...paymentData
    } = payment;
    return {
      ...paymentData,
      method: payment.method.toUpperCase() as PaymentMethod,
      amount: new Prisma.Decimal(payment.amount),
      data: details.data,
    };
  } else {
    return {
      ...payment,
      amount: new Prisma.Decimal(payment.amount),
      method: payment.method.toUpperCase() as PaymentMethod,
    };
  }
}

export function mapPrismaPaymentToPayment(input: PaymentPrismaMatch): Payment {
  const data = (input.data as any) || {};
  const { balanceAfter, ...row } = input;
  const prismaPayment = {
    ...row,
    // Importes como número solo al presentar; `balanceAfter` es Decimal en base.
    amount: row.amount.toNumber(),
    ...(balanceAfter != null ? { balanceAfter: balanceAfter.toNumber() } : {}),
    ...(typeof data.confirmedById === "string"
      ? { collectedById: data.confirmedById as string }
      : {}),
  };
  if (row.method === "CASH") {
    return {
      ...prismaPayment,
      method: "cash",
      received_amount: data.received_amount,
      change: data.change,
    };
  } else if (row.method === "WALLET") {
    return {
      ...prismaPayment,
      method: "wallet",
      operationCode: data.operationCode,
      name: data.name,
    };
  } else {
    return {
      ...prismaPayment,
      method: row.method.toLowerCase() as any,
    };
  }
}

function mapPaymentsToPrisma(payments: Payment[]): PaymentPrismaMatch[] {
  return payments.map(mapPaymentToPrisma);
}

const PRISMA_DISCOUNT_TYPE_MAPPER: Record<
  $Enums.DiscountType,
  Discount["type"]
> = {
  AMOUNT: "amount",
  PERCENT: "percent",
};

const DISCOUNT_TYPE_MAPPER: Record<Discount["type"], $Enums.DiscountType> = {
  amount: "AMOUNT",
  percent: "PERCENT",
};

type ReceiptPrintOrderPayload = Prisma.OrderGetPayload<{
  include: {
    customer: true;
    delivery: { select: { fee: true } };
    orderItems: { include: { product: true } };
    payments: true;
  };
}>;

const toOrderDiscount = (
  discountType: $Enums.DiscountType | null,
  discountValue: Prisma.Decimal | null,
): Discount | undefined => {
  if (!discountType || !discountValue) return undefined;

  return {
    type: PRISMA_DISCOUNT_TYPE_MAPPER[discountType],
    value: discountValue.toNumber(),
  };
};

const toOrderDocumentType = (
  documentType: string | null,
): Order["documentType"] => {
  if (!isOrderDocumentType(documentType)) {
    throw new Error(`Invalid order documentType: ${documentType}`);
  }

  return documentType ?? "ticket";
};

export const mapReceiptPrintOrderItem = (
  orderItem: PrismaOrderItem & { product: PrismaProduct },
): OrderItem => {
  const discount = toOrderDiscount(
    orderItem.discountType,
    orderItem.discountValue,
  );

  return {
    id: orderItem.id,
    productId: orderItem.productId,
    productSku: orderItem.product.sku || undefined,
    productName: orderItem.product.name,
    productPrice: orderItem.productPrice.toNumber(),
    unitType: orderItem.product.unitType
      ? UNIT_TYPE_MAPPER[orderItem.product.unitType]
      : "unit",
    quantity: orderItem.quantity.toNumber(),
    notes: orderItem.notes ?? undefined,
    ...readOrderItemFields(orderItem),
    isDish: orderItem.product.productType === "DISH",
    discount,
    netTotal: orderItem.netTotal.toNumber(),
    discountAmount: orderItem.discountAmount.toNumber(),
    total: orderItem.total.toNumber(),
    createdAt: orderItem.createdAt,
    updatedAt: orderItem.updatedAt,
  };
};

const mapReceiptPrintOrder = async (
  prismaOrder: ReceiptPrintOrderPayload,
): Promise<Order> => ({
  id: prismaOrder.id,
  cashShiftId: prismaOrder.cashShiftId,
  companyId: prismaOrder.companyId || "some_company_id",
  customerId: prismaOrder.customerId || undefined,
  orderItems: prismaOrder.orderItems
    .filter((item) => item.quantity.gt(0))
    .map(mapReceiptPrintOrderItem),
  netTotal: prismaOrder.netTotal.toNumber(),
  discountAmount: prismaOrder.discountAmount.toNumber(),
  total: prismaOrder.total.toNumber(),
  deliveryFee: prismaOrder.delivery?.fee.toNumber(),
  cancellationReason: prismaOrder.cancellationReason || "",
  status: PRISMA_TO_STATUS_MAPPER[prismaOrder.status],
  orderType: prismaOrder.orderType,
  payments: prismaOrder.payments
    .filter(isCurrentPayment)
    .map(mapPrismaPaymentToPayment),
  voidedPayments: prismaOrder.payments
    .filter((p) => !isCurrentPayment(p))
    .map(mapPrismaPaymentToPayment),
  externalRef: prismaOrder.externalRef,
  clientRevision: prismaOrder.clientRevision,
  revisedAt: prismaOrder.revisedAt,
  paidAt: prismaOrder.paidAt,
  discount: toOrderDiscount(
    prismaOrder.discountType,
    prismaOrder.discountValue,
  ),
  documentType: toOrderDocumentType(prismaOrder.documentType),
  customer: prismaOrder.customer
    ? await prismaToCustomer(prismaOrder.customer)
    : undefined,
  createdAt: prismaOrder.createdAt,
  updatedAt: prismaOrder.updatedAt,
});

export const create = async (order: Order): Promise<response<Order>> => {
  try {
    const {
      orderItems,
      payments,
      customer,
      discount,
      cancellationReason,
      paymentStatus,
      ...orderData
    } = order;

    const createdOrderResponse = await prisma().order.create({
      data: {
        ...orderData,
        status: STATUS_TO_PRISMA_MAPPER[order.status],
        paymentStatus:
          paymentStatus === "pending"
            ? "PENDING"
            : payments.length
              ? "PAID"
              : "PENDING",
        discountType: discount ? DISCOUNT_TYPE_MAPPER[discount.type] : null,
        discountValue: discount?.value,
        customerId: customer?.id,
        cancellationReason: cancellationReason || "",
        payments: { create: mapPaymentsToPrisma(payments) as any },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      include: { payments: true },
    });

    const createdOrderItemsResponses = await Promise.all(
      orderItems.map((oi) =>
        addOrderItem(
          createdOrderResponse.id,
          createdOrderResponse.companyId ?? order.companyId,
          oi,
        ),
      ),
    );

    const { discountType, discountValue, ...createdOrderData } =
      createdOrderResponse;

    const createdOrder: Order = {
      ...createdOrderData,
      customerId: createdOrderResponse.customerId!,
      companyId: createdOrderResponse.companyId || "some_company_id",
      sellerId: createdOrderResponse.sellerId,
      total: createdOrderResponse.total.toNumber(),
      netTotal: createdOrderResponse.netTotal.toNumber(),
      discountAmount: createdOrderResponse.discountAmount.toNumber(),
      status: order.status,
      paymentStatus:
        createdOrderResponse.paymentStatus.toLowerCase() as Order["paymentStatus"],
      cancellationReason: order.cancellationReason,
      documentType: order.documentType,
      payments: createdOrderResponse.payments.map(mapPrismaPaymentToPayment),
      orderItems: [],
      customer: customer,
    };

    if (discountType && discountValue) {
      createdOrder["discount"] = {
        type: PRISMA_DISCOUNT_TYPE_MAPPER[discountType],
        value: discountValue.toNumber(),
      };
    }

    createdOrder.orderItems = createdOrderItemsResponses
      .filter((oi): oi is successResponse<OrderItem> => oi.success)
      .map((oi) => oi.data);

    log.info("order_created", { order, createdOrder });

    return { success: true, data: createdOrder };
  } catch (e: any) {
    return { success: false, message: e.message };
  }
};

export const find = async (
  id: string,
  companyId: string,
): Promise<response<Order>> => {
  try {
    const prismaOrder = await prisma().order.findUnique({
      where: { id: id },
      include: { customer: true, delivery: { select: { fee: true } } },
    });
    if (!prismaOrder || prismaOrder.companyId !== companyId) {
      return { success: false, message: "Order not found" };
    }

    const [order] = await transformOrdersData([prismaOrder]);
    if (!order) return { success: false, message: "Order not found" };

    return {
      success: true,
      data: await enrichOrderDetail({
        ...order,
        deliveryFee: prismaOrder.delivery?.fee.toNumber(),
        customer: prismaOrder.customer
          ? await prismaToCustomer(prismaOrder.customer)
          : undefined,
      }),
    };
  } catch (e: any) {
    return { success: false, message: e.message };
  }
};

export const findReceiptPrintOrder = async (
  id: string,
  companyId: string,
): Promise<response<Order>> => {
  try {
    const prismaOrder = await prisma().order.findFirst({
      where: { id, companyId },
      include: {
        customer: true,
        delivery: { select: { fee: true } },
        orderItems: {
          include: { product: true },
          orderBy: { createdAt: "asc" },
        },
        payments: {
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!prismaOrder) {
      return { success: false, message: "Order not found" };
    }

    return {
      success: true,
      data: await enrichOrderDetail(await mapReceiptPrintOrder(prismaOrder)),
    };
  } catch (e: any) {
    return { success: false, message: e.message };
  }
};

/**
 * Transforms Prisma Order data to the Order data used in the application.
 *
 * @param {PrismaOrder[]} prismaOrders - The orders data fetched from Prisma.
 *
 * @returns {Promise<Order[]>} - Returns a promise that resolves to an array of transformed orders.
 *
 * @throws {Error} - Throws an error if the order status is invalid.
 *
 * @example
 *
 * const prismaOrders = await prisma().order.findMany({});
 * const orders = await transformOrdersData(prismaOrders);
 *
 */
export async function transformOrdersData(
  prismaOrders: PrismaOrder[],
): Promise<Order[]> {
  const prismaOrderItems = await prisma().orderItem.findMany({
    where: {
      orderId: { in: prismaOrders.map((order) => order.id) },
      quantity: { gt: 0 },
    },
  });

  const prismaOrderItemsMap = prismaOrderItems.reduce(
    (acc: Record<string, typeof prismaOrderItems | undefined>, oi) => {
      if (!acc[oi.orderId]) {
        acc[oi.orderId] = [];
      }
      acc[oi.orderId]!.push(oi);

      return acc;
    },
    {},
  );

  const payments = await prisma().payment.findMany({
    where: { orderId: { in: prismaOrders.map((order) => order.id) } },
  });
  const orderPayments = payments.reduce(
    (acc: Record<string, PrismaPayment[]>, payment) => {
      acc[payment.orderId] = [...(acc[payment.orderId] || []), payment];
      return acc;
    },
    {},
  );

  const prismaProducts = await prisma().product.findMany({
    where: { id: { in: prismaOrderItems.map((oi) => oi.productId) } },
  });

  const prismaProductsMap = prismaProducts.reduce(
    (acc: Record<string, (typeof prismaProducts)[0]>, product) => {
      acc[product.id] = product;
      return acc;
    },
    {},
  );

  return prismaOrders.map((prismaOrder: PrismaOrder) => {
    if (!isOrderDocumentType(prismaOrder.documentType)) {
      throw new Error(
        `Invalid order documentType: ${prismaOrder.documentType}`,
      );
    }

    const parsedOrderItems = (prismaOrderItemsMap[prismaOrder.id] || []).map(
      (oi: PrismaOrderItem) => {
        let discount: Discount | undefined = undefined;
        if (oi.discountValue && oi.discountType) {
          discount = {
            type: PRISMA_DISCOUNT_TYPE_MAPPER[oi.discountType],
            value: oi.discountValue.toNumber(),
          };
        }

        return {
          ...oi,
          ...readOrderItemFields(oi),
          isDish: prismaProductsMap[oi.productId].productType === "DISH",
          unitType:
            UNIT_TYPE_MAPPER[
              prismaProductsMap[oi.productId].unitType || "UNIT"
            ],
          quantity: oi.quantity.toNumber(),
          productName: prismaProductsMap[oi.productId].name,
          productSku: prismaProductsMap[oi.productId].sku || undefined,
          productPrice: oi.productPrice.toNumber(),
          discount,
          netTotal: oi.netTotal.toNumber(),
          discountAmount: oi.discountAmount?.toNumber(),
          total: oi.total.toNumber(),
        };
      },
    );

    let discount: Discount | undefined = undefined;
    if (prismaOrder.discountValue && prismaOrder.discountType) {
      discount = {
        type: PRISMA_DISCOUNT_TYPE_MAPPER[prismaOrder.discountType],
        value: prismaOrder.discountValue.toNumber(),
      };
    }

    return {
      ...prismaOrder,
      customerId: prismaOrder.customerId!,
      sellerId: prismaOrder.sellerId,
      status: PRISMA_TO_STATUS_MAPPER[prismaOrder.status],
      paymentStatus:
        prismaOrder.paymentStatus.toLowerCase() as Order["paymentStatus"],
      orderType: prismaOrder.orderType,
      companyId: prismaOrder.companyId || "some_company_id",
      orderItems: parsedOrderItems,
      payments: (orderPayments[prismaOrder.id] || [])
        .filter(isCurrentPayment)
        .map(mapPrismaPaymentToPayment),
      voidedPayments: (orderPayments[prismaOrder.id] || [])
        .filter((p) => !isCurrentPayment(p))
        .map(mapPrismaPaymentToPayment),
      discount,
      discountAmount: prismaOrder.discountAmount?.toNumber(),
      total: prismaOrder.total.toNumber(),
      cancellationReason: prismaOrder.cancellationReason || "",
      netTotal: prismaOrder.netTotal.toNumber(),
      documentType: prismaOrder.documentType,
    };
  });
}

// For now only updates status
export async function update(order: Order): Promise<response<Order>> {
  try {
    const status = STATUS_TO_PRISMA_MAPPER[order.status];
    const updated = await prisma().order.updateMany({
      where: {
        id: order.id,
        ...(status === "CANCELLED"
          ? { orderType: { notIn: [...FULFILLMENT_ORDER_TYPES] } }
          : {}),
      },
      data: {
        status,
        cancellationReason: order.cancellationReason,
      },
    });
    if (updated.count !== 1)
      return {
        success: false,
        message: "Los pedidos para llevar y delivery no pueden anularse.",
      };

    return { success: true, data: { ...order } };
  } catch (e: any) {
    log.error("update_order_failed", { order, message: e.message });
    return { success: false, message: e.message };
  }
}

function isOrderDocumentType(
  documentType: any,
): documentType is "invoice" | "receipt" | "ticket" {
  if (documentType === null) return true;

  return (
    documentType === "invoice" ||
    documentType === "receipt" ||
    documentType === "ticket"
  );
}

/**
 * Productos de la empresa con lo mínimo para valorar una venta del POS. Una
 * lectura por conjunto de líneas; los que no son de la empresa no se devuelven.
 */
export const findProductsForPricing = async (
  companyId: string,
  productIds: string[],
): Promise<{ id: string; name: string; price: Prisma.Decimal }[]> => {
  if (!productIds.length) return [];
  return prisma().product.findMany({
    where: { companyId, id: { in: productIds } },
    select: { id: true, name: true, price: true },
  });
};
