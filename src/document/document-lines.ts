import { describeSaleLineModifiers } from "@/modifier/components/sale-line-modifiers";
import type { Order, OrderItem } from "@/order/types";
import { groupDisplayLines } from "@/order/use-cases/group-display-lines";

export const SHIPPING_LINE_NAME = "Envío";
export const SHIPPING_UNIT = "ZZ";
export const PRODUCT_UNIT = "NIU";

/** Límite conservador del texto de un ítem en FactPro; el ticket y el PDF no lo aplican. */
export const DOCUMENT_ITEM_TEXT_MAX = 500;

const ITEM_TEXT_SEPARATOR = " · ";

/** Una sublínea del ticket: «Extra queso ×2» y, si corresponde, «+ S/ 6.00». */
export type DocumentLineModifier = { text: string; cost: string | null };

export type DocumentLine = {
  kind: "product" | "shipping";
  id: string;
  productId?: string;
  sku?: string;
  name: string;
  description: string | null;
  modifiers: DocumentLineModifier[];
  quantity: number;
  unit: typeof PRODUCT_UNIT | typeof SHIPPING_UNIT;
  unitType: OrderItem["unitType"];
  unitPrice: number;
  netTotal: number;
  discountAmount: number;
  total: number;
};

type DocumentLinesSource = Pick<Order, "orderItems" | "deliveryFee">;

/**
 * Texto de un ítem del comprobante: «Hamburguesa clásica · Punto de cocción:
 * Jugoso · Extra queso». Sin importes ni nota; el ticket y el PDF lo muestran
 * completo con sublíneas y FactPro lo recibe acortado.
 */
export const documentItemText = (
  line: Pick<DocumentLine, "name" | "description" | "modifiers">,
): string =>
  [line.name, line.description, ...line.modifiers.map((m) => m.text)]
    .filter((part): part is string => !!part)
    .join(ITEM_TEXT_SEPARATOR);

/** Acorta al final con «…» sin pasar de `max` caracteres. */
export const truncateDocumentItemText = (
  value: string,
  max = DOCUMENT_ITEM_TEXT_MAX,
): string =>
  Array.from(value).length <= max
    ? value
    : `${Array.from(value)
        .slice(0, max - 1)
        .join("")}…`;

/**
 * ¿Lleva fila de descuento? Una línea agrupada suma los descuentos de sus
 * miembros, así que solo el monto sumado es confiable: ningún destino lee el
 * objeto `discount` de una línea.
 */
export const hasItemDiscount = (line: Pick<DocumentLine, "discountAmount">) =>
  line.discountAmount > 0;

/**
 * Proyección documental compartida por FactPro, PDF, ticket y térmica.
 * Es independiente de `order.orderItems`, que sigue siendo la fuente del
 * inventario: el envío nunca es un producto ni genera stock.
 *
 * Quien arma el pedido a mano debe llenar `isDish` en cada línea: si falta, la
 * línea se trata como no plato y se agrupa.
 */
export const buildDocumentLines = (
  order: DocumentLinesSource,
): DocumentLine[] => {
  // «El pedido las suma»: las rondas iguales de catálogo son un solo ítem.
  const grouped = groupDisplayLines(
    order.orderItems.map((item) => ({
      ...item,
      basePrice: item.basePrice ?? null,
      priceSource: item.priceSource ?? "catalog",
      modifiersKey: item.modifiersKey ?? "",
      modifiers: item.modifiers ?? [],
      externalRef: item.externalRef ?? null,
    })),
    { isDish: (item) => item.isDish === true },
  );

  const lines: DocumentLine[] = grouped.map((item) => ({
    kind: "product",
    id: item.id,
    productId: item.productId,
    sku: item.productSku,
    name: item.productName,
    description: item.description?.trim() || null,
    modifiers: describeSaleLineModifiers(item.modifiers, item.priceSource).map(
      ({ text, cost }) => ({ text, cost }),
    ),
    quantity: item.quantity,
    unit: PRODUCT_UNIT,
    unitType: item.unitType,
    unitPrice: item.productPrice,
    netTotal: item.netTotal,
    discountAmount: item.discountAmount,
    total: item.total,
  }));

  if (order.deliveryFee && order.deliveryFee > 0)
    lines.push({
      kind: "shipping",
      id: "shipping",
      name: SHIPPING_LINE_NAME,
      description: null,
      modifiers: [],
      quantity: 1,
      unit: SHIPPING_UNIT,
      unitType: "unit",
      unitPrice: order.deliveryFee,
      netTotal: order.deliveryFee,
      discountAmount: 0,
      total: order.deliveryFee,
    });

  return lines;
};
