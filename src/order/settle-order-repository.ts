import { Prisma } from "@prisma/client";
import type { response } from "@/lib/types";
import type { Order, OrderItem } from "@/order/types";
import { buildAndPersistDocument } from "@/document/use_cases/build-and-persist-document";
import {
  createDocument,
  getLatestDocumentNumber,
} from "@/document/db_repository";
import type { BillingCredentials, Document } from "@/document/types";
import { generateOrderStocksTransfers } from "@/stock-transfer/use-cases/generate-order-stock-transfer";
import {
  DishProductType,
  PackageProductType,
  ServiceProductType,
  SingleProductType,
  type Product,
} from "@/product/types";

type Tx = Prisma.TransactionClient;

export type SettleOrderParams = Readonly<{
  user: Readonly<{ id: string; companyId: string }>;
  /**
   * Pedido de dominio: totales para el comprobante y las líneas que descuentan
   * stock (`id`, `productId`, `quantity`; las de cantidad 0 se ignoran).
   */
  order: Order;
  receipt: Readonly<{ documentType: "ticket" | "receipt" | "invoice" }>;
  /** Cliente del comprobante (`Document.customerId`); no cambia `Order.customerId`. */
  documentCustomerId: string | null;
  shiftId: string;
  config: Omit<BillingCredentials, "billingToken" | "customerSearchToken">;
  /** Estado a dejar en el pedido; ausente lo conserva (una mesa lo cierra después). */
  status?: Prisma.OrderUpdateInput["status"];
}>;

export type SettleOrderResult =
  | Readonly<{ success: true; document: Document }>
  | Readonly<{
      success: false;
      reason: "stock";
      productName: string;
      available: number;
      required: number;
    }>
  | Readonly<{ success: false; reason: "stock_unverifiable"; message: string }>
  | Readonly<{ success: false; reason: "document_failed"; message: string }>;

/** Línea mínima para descontar stock; `settleOrder` solo lee `id`, `productId` y `quantity`. */
export const stockLineItem = (line: {
  id: string;
  productId: string;
  quantity: number;
}): OrderItem => ({
  id: line.id,
  productId: line.productId,
  productName: "",
  productPrice: 0,
  quantity: line.quantity,
  unitType: "unit",
  netTotal: 0,
  total: 0,
  discountAmount: 0,
});

type ProductLookup = {
  find: (id: string) => Promise<response<Product>>;
  /** Existencias leídas (productos y componentes), para informar la falta. */
  stock: Map<string, Prisma.Decimal>;
};

/**
 * Productos de las líneas en una lectura (`id IN`, con los ítems de los
 * paquetes) y los componentes de los paquetes en una segunda, ambas con `tx`.
 * Devuelve la búsqueda en memoria que usa `generateOrderStocksTransfers` con la
 * misma forma que `findProduct`.
 */
async function loadProductLookup(
  tx: Tx,
  companyId: string,
  productIds: string[],
): Promise<ProductLookup> {
  const products = productIds.length
    ? await tx.product.findMany({
        where: { id: { in: productIds }, companyId },
        select: {
          id: true,
          name: true,
          companyId: true,
          productType: true,
          stock: true,
          parentPackageItems: {
            select: { id: true, childProductId: true, quantity: true },
          },
        },
      })
    : [];
  const componentIds = [
    ...new Set(
      products.flatMap((p) =>
        p.parentPackageItems.map((i) => i.childProductId),
      ),
    ),
  ];
  const components = componentIds.length
    ? await tx.product.findMany({
        where: { id: { in: componentIds }, companyId },
        select: { id: true, name: true, stock: true },
      })
    : [];

  const stock = new Map<string, Prisma.Decimal>();
  for (const p of [...products, ...components])
    if (p.stock) stock.set(p.id, p.stock);
  const componentById = new Map(components.map((c) => [c.id, c]));
  const productById = new Map(products.map((p) => [p.id, p]));

  const find = async (id: string): Promise<response<Product>> => {
    const row = productById.get(id);
    if (!row) return { success: false, message: "Product not found" };
    const base = {
      id: row.id,
      name: row.name,
      companyId: row.companyId ?? companyId,
    };
    if (row.productType === "DISH")
      return {
        success: true,
        data: { ...base, type: DishProductType } as unknown as Product,
      };
    if (row.productType === "SERVICE_PRODUCT")
      return {
        success: true,
        data: { ...base, type: ServiceProductType } as unknown as Product,
      };
    if (row.productType === "PACKAGE_PRODUCT")
      return {
        success: true,
        data: {
          ...base,
          type: PackageProductType,
          productItems: row.parentPackageItems.map((item) => ({
            id: item.id,
            productId: item.childProductId,
            productName: componentById.get(item.childProductId)?.name ?? "",
            quantity: item.quantity,
          })),
        } as unknown as Product,
      };
    return {
      success: true,
      data: {
        ...base,
        type: SingleProductType,
        stock: row.stock?.toNumber() ?? 0,
      } as unknown as Product,
    };
  };
  return { find, stock };
}

/**
 * Cierra la venta de un pedido ya cobrado en su totalidad: descuenta stock,
 * lo marca `PAID` (con `paidAt` y la caja), crea el comprobante y, si no es
 * nota de venta, la fila de la outbox. Todo recibe `tx`; si algo falla el
 * llamador revierte la transacción. No toca `sellerId` ni `customerId`.
 */
export async function settleOrder(
  tx: Tx,
  params: SettleOrderParams,
): Promise<SettleOrderResult> {
  const { user, order, receipt, documentCustomerId, shiftId } = params;
  const lines = order.orderItems.filter((item) => item.quantity > 0);

  const lookup = await loadProductLookup(tx, user.companyId, [
    ...new Set(lines.map((l) => l.productId)),
  ]);
  const transfers = await generateOrderStocksTransfers(
    user.id,
    { ...order, orderItems: lines },
    lookup.find,
  );
  if (!transfers.success)
    return {
      success: false,
      reason: "stock_unverifiable",
      message: "No se pudo verificar el stock de los productos.",
    };

  const available = new Map(lookup.stock);
  for (const transfer of transfers.data) {
    const updated = await tx.product.updateMany({
      where: {
        id: transfer.productId,
        companyId: user.companyId,
        stock: { gte: -transfer.value },
      },
      data: { stock: { increment: transfer.value } },
    });
    if (updated.count !== 1)
      return {
        success: false,
        reason: "stock",
        productName: transfer.productName,
        available: (
          available.get(transfer.productId) ?? new Prisma.Decimal(0)
        ).toNumber(),
        required: -transfer.value,
      };
    available.set(
      transfer.productId,
      (available.get(transfer.productId) ?? new Prisma.Decimal(0)).plus(
        transfer.value,
      ),
    );
    await tx.stockTransfer.create({
      data: {
        userId: user.id,
        companyId: user.companyId,
        productId: transfer.productId,
        value: transfer.value,
        type: "ORDER",
        status: "EXECUTED",
        data: { orderItemId: transfer.orderItemId },
      },
    });
  }

  await tx.order.update({
    where: { id: order.id },
    data: {
      paymentStatus: "PAID",
      paidAt: new Date(),
      cashShiftId: shiftId,
      documentType: receipt.documentType,
      ...(params.status ? { status: params.status } : {}),
    },
  });

  const document = await buildAndPersistDocument(
    {
      createDocument: (doc) => createDocument(doc, tx),
      getLastDocumentNumber: (id, series) =>
        getLatestDocumentNumber(id, series, tx),
    },
    {
      ...order,
      documentType: receipt.documentType,
      customerId: documentCustomerId ?? undefined,
    },
    params.config,
  );
  if (!document.success)
    return {
      success: false,
      reason: "document_failed",
      message: document.message,
    };
  if (receipt.documentType !== "ticket")
    await tx.documentTaxDispatch.create({
      data: { documentId: document.data.id, companyId: user.companyId },
    });
  return { success: true, document: document.data };
}
