import { Prisma } from "@prisma/client";
import type { response } from "@/lib/types";
import { DishProductType } from "@/product/types";
import type { SaleModifier } from "@/modifier/types";
import { mergeSaleLine } from "@/modifier/use-cases/merge-sale-line";
import { priceCatalogLine } from "@/modifier/use-cases/price-catalog-line";
import type { OrderItemModifierSnapshot } from "@/order/types";
import type { RoundLineInput, SendRoundResult } from "../types";

export type RoundProduct = {
  id: string;
  name: string;
  price: number;
  type: string;
  kitchenId: string | null;
};

/** Línea valorada en el servidor: lo que `persist` guarda tal cual. */
export type PersistedRoundLine = {
  productId: string;
  quantity: number;
  notes: string | null;
  productName: string;
  /** Precio del producto antes de modificadores. */
  basePrice: number;
  /** Precio por unidad con los modificadores ya sumados. */
  productPrice: number;
  modifiersKey: string;
  modifiers: OrderItemModifierSnapshot[];
  kitchenId: string | null;
};

export type SendRoundDependencies = {
  findExisting: (roundId: string) => Promise<{
    orderId: string;
    requestHash: string;
    result: SendRoundResult;
  } | null>;
  findProducts: (productIds: string[]) => Promise<RoundProduct[]>;
  /** Modificadores asignados a los productos, con todas sus opciones (de la empresa). */
  findSaleModifiers: (productIds: string[]) => Promise<SaleModifier[]>;
  persist: (lines: PersistedRoundLine[]) => Promise<SendRoundResult>;
};

export async function sendRound(
  input: {
    companyId: string;
    orderId: string;
    roundId: string;
    requestHash: string;
    items: RoundLineInput[];
  },
  dependencies: SendRoundDependencies,
): Promise<response<SendRoundResult>> {
  const existing = await dependencies.findExisting(input.roundId);
  if (existing) {
    return existing.orderId === input.orderId &&
      existing.requestHash === input.requestHash
      ? { success: true, data: existing.result }
      : {
          success: false,
          message: "El identificador de ronda ya se usó para otro envío.",
        };
  }

  if (!input.items.length || input.items.some((item) => item.quantity <= 0)) {
    return { success: false, message: "Revisa los productos y cantidades." };
  }

  const products = await dependencies.findProducts([
    ...new Set(input.items.map((item) => item.productId)),
  ]);
  const productMap = new Map(products.map((product) => [product.id, product]));
  if (
    productMap.size !== new Set(input.items.map((item) => item.productId)).size
  ) {
    return {
      success: false,
      message: "Un producto ya no está disponible. Retíralo para continuar.",
    };
  }

  const catalog = await dependencies.findSaleModifiers([...productMap.keys()]);

  let lines: PersistedRoundLine[] = [];
  for (const [lineIndex, item] of input.items.entries()) {
    const product = productMap.get(item.productId)!;
    const priced = priceCatalogLine({
      product: {
        id: product.id,
        name: product.name,
        price: new Prisma.Decimal(product.price),
      },
      selections: item.modifiers ?? [],
      catalog,
    });
    if (!priced.success)
      return {
        success: false,
        type: "LineRejected",
        lineIndex,
        message: priced.message,
      };

    const merged = mergeSaleLine(
      lines,
      {
        productId: item.productId,
        quantity: item.quantity,
        notes: item.notes?.trim() || null,
        productName: product.name,
        basePrice: priced.data.basePrice,
        productPrice: priced.data.productPrice,
        modifiersKey: priced.data.modifiersKey,
        modifiers: priced.data.modifiers,
        kitchenId: product.kitchenId,
      },
      {
        editingIndex: null,
        isDish: product.type === DishProductType,
        source: "selector",
      },
    );
    if (merged.noteTooLong)
      return {
        success: false,
        type: "LineRejected",
        lineIndex,
        message: `Las notas de «${product.name}» juntas superan los 200 caracteres. Acorta la nota`,
      };
    lines = merged.lines;
  }

  return { success: true, data: await dependencies.persist(lines) };
}
