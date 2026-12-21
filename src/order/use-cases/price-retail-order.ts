import { Prisma } from "@prisma/client";
import type { RepricedLineInfo } from "@/lib/types";
import Decimal from "decimal.js";
import type { ErrorResponse, response, successResponse } from "@/lib/types";
import { plus } from "@/lib/utils";
import type { Order, OrderItem } from "@/order/types";
import type { ModifierSelectionInput, SaleModifier } from "@/modifier/types";
import { priceCatalogLine } from "@/modifier/use-cases/price-catalog-line";
import calculateOrderItemTotals from "@/order/use-cases/calculate-order-item-totals";
import calculateDiscount from "@/order/use-cases/calculate_discount";
import { validatePayments } from "@/order/use-cases/split-payments";

export type PricingProduct = {
  id: string;
  name: string;
  price: Prisma.Decimal;
};

type Dependencies = {
  /** Productos de la empresa de la sesión; los que no son suyos no se devuelven. */
  findProducts: (productIds: string[]) => Promise<PricingProduct[]>;
  /** Modificadores asignados, de la empresa de la sesión. */
  findSaleModifiers: (productIds: string[]) => Promise<SaleModifier[]>;
};

const money = (value: Decimal.Value) => `S/ ${new Decimal(value).toFixed(2)}`;

/** Falla de valoración; `productId` y `reason` son para el registro, no para el cliente. */
export type RetailPricingFailure = ErrorResponse & {
  productId?: string;
  reason?: string;
};

export type RetailPricingResponse =
  | successResponse<Order>
  | RetailPricingFailure;

const lineRejected = (
  lineIndex: number,
  productId: string,
  reason: string,
  message: string,
): RetailPricingFailure => ({
  success: false,
  type: "LineRejected",
  lineIndex,
  productId,
  reason,
  message,
});

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isValidDiscount = (discount: unknown) =>
  discount === undefined ||
  discount === null ||
  (typeof discount === "object" &&
    isNumber((discount as { value?: unknown }).value));

/** Los importes que llegan del cliente deben ser números antes de compararlos. */
const hasInvalidAmounts = (order: Order) =>
  !isNumber(order.total) ||
  !isValidDiscount(order.discount) ||
  order.orderItems.some(
    (item) =>
      typeof item.productId !== "string" ||
      !isNumber(item.productPrice) ||
      !isNumber(item.quantity) ||
      !isValidDiscount(item.discount),
  );

/** Lo elegido en la línea, tal como lo guardó el carrito en sus copias. */
const selectionsOf = (item: OrderItem): ModifierSelectionInput[] | null => {
  const selections: ModifierSelectionInput[] = [];
  for (const snapshot of item.modifiers ?? []) {
    if (!snapshot.modifierId) return null;
    selections.push({
      modifierId: snapshot.modifierId,
      ...(snapshot.optionId ? { optionId: snapshot.optionId } : {}),
      quantity: snapshot.quantity,
    });
  }
  return selections;
};

/**
 * Valora una venta del POS con lo que dice el servidor: relee productos y
 * modificadores de la empresa, aplica `priceCatalogLine` a cada línea y
 * recalcula descuentos y totales. Ignora los importes del cliente salvo para
 * compararlos: si el precio de una línea o el total que vio el cajero ya no
 * coincide, responde `PriceChanged` y la venta no se registra. Solo lee.
 */
export async function priceRetailOrder(
  order: Order,
  { findProducts, findSaleModifiers }: Dependencies,
): Promise<RetailPricingResponse> {
  if (!Array.isArray(order.orderItems) || !order.orderItems.length) {
    return {
      success: false,
      message: "Agrega al menos un producto a la venta",
    };
  }

  if (hasInvalidAmounts(order)) {
    return { success: false, message: "La venta tiene importes no válidos" };
  }

  const productIds = [...new Set(order.orderItems.map((i) => i.productId))];
  const [products, catalog] = await Promise.all([
    findProducts(productIds),
    findSaleModifiers(productIds),
  ]);
  const productById = new Map(products.map((p) => [p.id, p]));

  const priced: OrderItem[] = [];
  const repriced: RepricedLineInfo[] = [];
  const changedNames: string[] = [];

  for (const [lineIndex, item] of order.orderItems.entries()) {
    const product = productById.get(item.productId);
    if (!product) {
      return lineRejected(
        lineIndex,
        item.productId,
        "product_unavailable",
        `El producto ${item.productName} ya no está disponible. Quítalo de la venta`,
      );
    }
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
      return lineRejected(
        lineIndex,
        item.productId,
        "invalid_quantity",
        `La cantidad de ${product.name} debe ser mayor a cero`,
      );
    }

    const selections = selectionsOf(item);
    if (!selections) {
      return lineRejected(
        lineIndex,
        item.productId,
        "modifier_unavailable",
        "Un modificador ya no está disponible. Edita la línea",
      );
    }

    const result = priceCatalogLine({ product, selections, catalog });
    if (!result.success) {
      return lineRejected(
        lineIndex,
        item.productId,
        result.reason,
        result.message,
      );
    }

    const totals = calculateOrderItemTotals({
      ...item,
      productName: product.name,
      productPrice: result.data.productPrice,
      basePrice: result.data.basePrice,
      priceSource: "catalog",
      modifiersKey: result.data.modifiersKey,
      modifiers: result.data.modifiers,
      description: null,
      externalRef: null,
    });
    if (!totals.success) return totals;

    if (!new Decimal(item.productPrice).eq(result.data.productPrice)) {
      repriced.push({
        lineIndex,
        productPrice: result.data.productPrice,
        basePrice: result.data.basePrice,
        modifiersKey: result.data.modifiersKey,
        modifiers: result.data.modifiers,
      });
      changedNames.push(product.name);
    }
    priced.push(totals.data);
  }

  const netTotal = priced.reduce((sum, item) => plus(sum)(item.total), 0);
  const discounted = calculateDiscount({ ...order, netTotal });
  if (!discounted.success) {
    return { success: false, message: "Error generando descuento" };
  }

  const total = discounted.data.total;
  if (repriced.length || !new Decimal(order.total).eq(total)) {
    const subject =
      changedNames.length === 1
        ? `El precio de ${changedNames[0]} cambió`
        : changedNames.length > 1
          ? `Los precios de ${changedNames.length} productos cambiaron`
          : "El total de la venta cambió";
    return {
      success: false,
      type: "PriceChanged",
      repriced,
      total,
      previousTotal: order.total,
      message: `${subject}. El total ahora es ${money(total)} (antes ${money(order.total)}). Revisa y vuelve a cobrar`,
    };
  }

  const payments = validatePayments(total, order.payments);
  if (!payments.success) return payments;

  return { success: true, data: { ...discounted.data, orderItems: priced } };
}
