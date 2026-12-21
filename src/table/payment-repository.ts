import prisma from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import type { response } from "@/lib/types";
import type { AuthorizedUser } from "@/authorization/server";
import type { Order, OrderItemModifierSnapshot } from "@/order/types";
import { groupDisplayLines } from "@/order/use-cases/group-display-lines";
import { mapReceiptPrintOrderItem } from "@/order/db_repository";
import {
  buildPayments,
  paymentRecordData,
  toPrismaPaymentMethod,
} from "@/order/use-cases/build-payments";
import { settleOrder } from "@/order/settle-order-repository";
import type { BillingCredentials } from "@/document/types";
import {
  describeServiceOrder,
  toServiceOrderIdentity,
} from "@/delivery/use-cases/describe-service-order";
import type { TablePaymentInput, TableReceiptInput } from "./payment-schema";

const include = {
  table: true,
  order: {
    include: {
      delivery: true,
      customer: true,
      payments: true,
      documents: true,
      orderItems: {
        include: {
          product: true,
          modifiers: {
            orderBy: [{ sortOrder: "asc" }, { modifierName: "asc" }],
          },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
    },
  },
} satisfies Prisma.TableSessionInclude;
type Session = Prisma.TableSessionGetPayload<{ include: typeof include }>;

export type TablePaymentResult = {
  state: "paid" | "register";
  orderId: string;
  documentId?: string;
  /** Tipo del comprobante emitido (o recuperado), no el elegido al reintentar. */
  documentType?: string;
  total: number;
  method: string;
  /** La cuenta ya estaba enviada a caja; no se vuelve a imprimir la precuenta. */
  alreadyRequested?: boolean;
};
export type TablePaymentData = {
  sessionId: string;
  /** Null en delivery y para llevar. */
  tableId: string | null;
  kind: "table" | "delivery" | "takeaway";
  /** "Mesa 4", "Delivery · Ana" o "Para llevar". */
  title: string;
  deliveryFee: number | null;
  deliveryStatus: "PENDING" | "DISPATCHED" | "DELIVERED" | null;
  revision: number;
  orderVersion: string;
  total: number;
  draftCount: number;
  status: string;
  items: {
    id: string;
    name: string;
    description: string | null;
    quantity: number;
    total: number;
    modifiers: OrderItemModifierSnapshot[];
  }[];
  receipt: TableReceiptInput;
  cashShift: { id: string; name: string } | null;
  documents: ("ticket" | "receipt" | "invoice")[];
  result: TablePaymentResult | null;
};

type AccountItem = Session["order"] extends infer O
  ? O extends { orderItems: (infer I)[] }
    ? I
    : never
  : never;

/**
 * Líneas de la cuenta: «el pedido las suma». Las líneas iguales de rondas
 * distintas (mismo producto, huella, precios y costos) se muestran en una con
 * la cantidad y el importe sumados; los platos no se agrupan.
 */
function accountItems(items: AccountItem[]): TablePaymentData["items"] {
  const lines = items.map((item) => ({
    id: item.id,
    productId: item.productId,
    name: item.product.name,
    quantity: item.quantity.toNumber(),
    productPrice: item.productPrice.toNumber(),
    basePrice: item.basePrice?.toNumber() ?? null,
    priceSource: item.priceSource.toLowerCase() as "catalog" | "provided",
    modifiersKey: item.modifiersKey,
    modifiers: item.modifiers.map(
      (m): OrderItemModifierSnapshot => ({
        modifierId: m.modifierId,
        optionId: m.optionId,
        modifierName: m.modifierName,
        optionName: m.optionName,
        quantity: m.quantity,
        cost: m.cost.toNumber(),
        modifierExternalRef: m.modifierExternalRef,
        optionExternalRef: m.optionExternalRef,
        sortOrder: m.sortOrder,
      }),
    ),
    externalRef: item.externalRef,
    description: item.description,
    discountAmount: item.discountAmount.toNumber(),
    netTotal: item.netTotal.toNumber(),
    total: item.total.toNumber(),
    createdAt: item.createdAt,
    isDish: item.product.productType === "DISH",
  }));
  return groupDisplayLines(lines, { isDish: (line) => line.isDish }).map(
    (line) => ({
      id: line.id,
      name: line.name,
      description: line.description,
      quantity: line.quantity,
      total: line.total,
      modifiers: [...line.modifiers],
    }),
  );
}

function paidResult(session: Session): TablePaymentResult | null {
  const order = session.order;
  if (
    order?.paymentStatus !== "PAID" ||
    !order.documents.length ||
    !order.payments.length
  )
    return null;
  return {
    state: "paid",
    orderId: order.id,
    documentId: order.documents[0].id,
    documentType: order.documentType ?? undefined,
    total: Number(order.total),
    method:
      order.payments.length > 1
        ? "combine"
        : order.payments[0].method.toLowerCase(),
  };
}

async function sharedCashShift(
  db: Prisma.TransactionClient,
  companyId: string,
) {
  return db.cashShift.findFirst({
    where: {
      companyId,
      status: "OPEN",
    },
    orderBy: [{ openedAt: "desc" }, { id: "asc" }],
    select: { id: true, user: { select: { name: true } } },
  });
}

export function sessionTitle(session: {
  table: { label: string | null; number: number } | null;
  customerName: string | null;
  openedAt: Date;
  order: {
    orderType: string;
    delivery: { name: string | null; phone: string } | null;
  } | null;
}) {
  if (session.table)
    return `Mesa ${session.table.label || session.table.number}`;
  const identity = toServiceOrderIdentity({
    orderType: session.order?.orderType ?? "TAKE_AWAY",
    sessionCustomerName: session.customerName,
    delivery: session.order?.delivery,
    openedAt: session.openedAt,
  });
  return identity ? describeServiceOrder(identity).heading : "Para llevar";
}

export async function getTablePaymentData(
  companyId: string,
  where: { sessionId: string } | { tableId: string },
): Promise<response<TablePaymentData>> {
  const db = prisma();
  const [session, shift, company] = await Promise.all([
    db.tableSession.findFirst({
      where: {
        companyId,
        ...("sessionId" in where
          ? { id: where.sessionId }
          : { tableId: where.tableId, current: true }),
      },
      include,
    }),
    sharedCashShift(db, companyId),
    db.company.findUnique({
      where: { id: companyId },
      select: { billingCredentials: true },
    }),
  ]);
  if (!session?.order)
    return {
      success: false,
      type: "SessionUnavailable",
      message: "Esta mesa no tiene una cuenta disponible.",
    };
  const order = session.order;
  const config =
    company?.billingCredentials as unknown as BillingCredentials | null;
  const customer = order.customer;
  return {
    success: true,
    data: {
      sessionId: session.id,
      tableId: session.tableId,
      kind: session.table ? "table" : order.delivery ? "delivery" : "takeaway",
      title: sessionTitle(session),
      deliveryFee: order.delivery ? order.delivery.fee.toNumber() : null,
      deliveryStatus: order.delivery?.status ?? null,
      revision: session.draftRevision,
      orderVersion: order.updatedAt.toISOString(),
      total: Number(order.total),
      status: session.status,
      draftCount: Array.isArray(session.draft) ? session.draft.length : 0,
      items: accountItems(order.orderItems),
      receipt: {
        documentType:
          order.documentType === "invoice" || order.documentType === "receipt"
            ? order.documentType
            : "ticket",
        customer: customer?.documentType
          ? {
              documentType: customer.documentType,
              documentNumber: customer.documentNumber ?? "",
              legalName: customer.legalName ?? "",
              address: customer.address ?? "",
            }
          : undefined,
      },
      documents: [
        "ticket",
        ...(config?.receiptSerialNumber ? ["receipt" as const] : []),
        ...(config?.invoiceSerialNumber ? ["invoice" as const] : []),
      ],
      cashShift: shift
        ? { id: shift.id, name: shift.user.name || "Caja del restaurante" }
        : null,
      result: paidResult(session),
    },
  };
}

/** Cierra una sesión sin mesa ya cobrada y completa su pedido. */
export async function closeServiceSession(
  db: Prisma.TransactionClient,
  sessionId: string,
  orderId: string,
) {
  await db.tableSession.update({
    where: { id: sessionId },
    data: { status: "CLOSED", current: null, closedAt: new Date() },
  });
  await db.order.update({
    where: { id: orderId },
    data: { status: "COMPLETED" },
  });
}

/** Rechazo de negocio del cobro; con `type` el cliente lo traduce por canal. */
class PaymentRejected extends Error {
  constructor(
    message: string,
    readonly type?: "SessionUnavailable",
  ) {
    super(message);
  }
}

function reject(message: string, type?: "SessionUnavailable"): never {
  throw new PaymentRejected(message, type);
}

export async function payTable(
  user: AuthorizedUser,
  input: TablePaymentInput,
  attempt = 0,
): Promise<response<TablePaymentResult>> {
  try {
    return await prisma().$transaction(
      async (tx) => {
        // Lock this session and its order; retries always recover the original receipt.
        await tx.$queryRaw`SELECT id FROM "TableSession" WHERE id = ${input.sessionId} AND "companyId" = ${user.companyId} FOR UPDATE`;
        const session = await tx.tableSession.findFirst({
          where: { id: input.sessionId, companyId: user.companyId },
          include,
        });
        if (!session?.order)
          return reject(
            "No se encontró la cuenta de esta mesa.",
            "SessionUnavailable",
          );
        const recovered = paidResult(session);
        if (recovered) return { success: true, data: recovered };
        const order = session.order;
        await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${order.id} FOR UPDATE`;
        if (
          !session.current ||
          !["OPEN", "BILL_REQUESTED"].includes(session.status) ||
          order.status !== "PENDING" ||
          order.payments.length ||
          order.documents.length
        )
          return reject("Esta cuenta ya no admite pagos. Revisa su estado.");
        if (Array.isArray(session.draft) && session.draft.length)
          return reject(
            "Hay productos sin enviar. Vuelve al pedido para resolverlos.",
          );
        if (
          session.draftRevision !== input.revision ||
          order.updatedAt.toISOString() !== input.orderVersion ||
          !order.total.equals(input.expectedTotal)
        )
          return reject(
            "La cuenta cambió en otro dispositivo. Revisa el total actualizado antes de confirmar.",
          );
        const items = order.orderItems.filter((item) => item.quantity.gt(0));
        if (!items.length || order.total.lte(0))
          return reject("La cuenta no tiene productos para cobrar.");
        const company = await tx.company.findUnique({
          where: { id: user.companyId },
        });
        if (!company?.active)
          return reject("El restaurante no está habilitado para cobrar.");
        const config = {
          ticketSerialNumber: "NV01",
          ...(company.billingCredentials as unknown as Partial<BillingCredentials>),
        };
        const receipt = input.receipt;
        if (
          (receipt.documentType === "invoice" && !config.invoiceSerialNumber) ||
          (receipt.documentType === "receipt" && !config.receiptSerialNumber)
        )
          return reject(
            "El comprobante elegido no está configurado para este restaurante.",
          );
        const canCollectCash = user.role === "ADMIN" || user.role === "CASHIER";
        if (
          !canCollectCash &&
          !["credit_card", "debit_card", "wallet", "register"].includes(
            input.method,
          )
        )
          return reject(
            "El efectivo y los pagos combinados se cobran en caja.",
          );
        if (
          session.status === "BILL_REQUESTED" &&
          !canCollectCash &&
          input.method !== "register"
        )
          return reject("Esta cuenta está pendiente de cobro en caja.");

        if (input.method === "register" && session.status === "BILL_REQUESTED")
          return {
            success: true,
            data: {
              state: "register",
              orderId: order.id,
              total: Number(order.total),
              method: "register",
              alreadyRequested: true,
            },
          };
        let customerId: string | null = null;
        if (receipt.documentType !== "ticket" && receipt.customer) {
          // Keep the receipt's customer details independent of past receipts.
          const customer = await tx.customer.create({
            data: { ...receipt.customer, companyId: user.companyId },
          });
          customerId = customer.id;
        }
        if (input.method === "register") {
          await tx.order.update({
            where: { id: order.id },
            data: { customerId, documentType: receipt.documentType },
          });
          await tx.tableSession.update({
            where: { id: session.id },
            data: { status: "BILL_REQUESTED" },
          });
          return {
            success: true,
            data: {
              state: "register",
              orderId: order.id,
              total: Number(order.total),
              method: "register",
            },
          };
        }
        const shift = await sharedCashShift(tx, user.companyId);
        if (!shift)
          return reject(
            "No hay una caja compartida abierta. Solicita su apertura en caja.",
          );
        if (shift.id !== input.cashShiftId)
          return reject(
            "La caja receptora cambió. Revisa la cuenta antes de confirmar.",
          );
        await tx.$queryRaw`SELECT id FROM "CashShift" WHERE id = ${shift.id} AND status = 'OPEN' FOR UPDATE`;
        const built = buildPayments(
          {
            method: input.method,
            cashShiftId: shift.id,
            cashReceived: input.cashReceived,
            contributions: input.contributions,
            wallet: input.wallet,
          },
          Number(order.total),
          canCollectCash,
        );
        if (!built.success) return reject(built.message);
        const payments = built.data;
        const domainOrder: Order = {
          id: order.id,
          companyId: user.companyId,
          customerId: customerId ?? undefined,
          cashShiftId: shift.id,
          sellerId: user.id,
          documentType: receipt.documentType,
          status: "pending",
          createdAt: order.createdAt,
          total: Number(order.total),
          netTotal: Number(order.netTotal),
          discountAmount: Number(order.discountAmount),
          deliveryFee: order.delivery?.fee.toNumber(),
          payments,
          orderItems: items.map(mapReceiptPrintOrderItem),
        };
        await tx.order.update({
          where: { id: order.id },
          data: { sellerId: user.id, customerId },
        });
        const settled = await settleOrder(tx, {
          user,
          order: domainOrder,
          receipt,
          documentCustomerId: customerId,
          shiftId: shift.id,
          config,
        });
        if (!settled.success) {
          if (settled.reason === "stock")
            return reject(
              `Stock insuficiente: ${settled.productName}. Solicita una revisión en caja.`,
            );
          if (settled.reason === "stock_unverifiable")
            return reject(settled.message);
          return reject(
            "No se pudo generar el comprobante. El pago no fue registrado.",
          );
        }
        const source = session.tableId
          ? "table"
          : order.delivery
            ? "delivery"
            : "takeaway";
        for (const payment of payments)
          await tx.payment.create({
            data: {
              orderId: order.id,
              cashShiftId: shift.id,
              amount: payment.amount,
              method: toPrismaPaymentMethod(payment.method),
              data: paymentRecordData(payment, {
                confirmedById: user.id,
                source,
              }),
            },
          });
        // Entregado y cobrado: el delivery termina, como una mesa liberada.
        if (order.delivery?.status === "DELIVERED")
          await closeServiceSession(tx, session.id, order.id);
        return {
          success: true,
          data: {
            state: "paid",
            orderId: order.id,
            documentId: settled.document.id,
            documentType: receipt.documentType,
            total: Number(order.total),
            method: input.method,
          },
        };
      },
      { isolationLevel: "Serializable", timeout: 15000 },
    );
  } catch (error) {
    if (error instanceof PaymentRejected)
      return {
        success: false,
        message: error.message,
        ...(error.type ? { type: error.type } : {}),
      };
    const code = (error as { code?: string }).code;
    // Cobros simultáneos en la misma caja o serie chocan al serializar. El cobro
    // es idempotente (recupera el comprobante ya emitido), así que se reintenta.
    const transient =
      code === "P2034" ||
      code === "P2002" ||
      (code === "P2010" &&
        (error as { meta?: { code?: string } }).meta?.code === "40001");
    if (transient && attempt < 2) return payTable(user, input, attempt + 1);
    return {
      success: false,
      message:
        code === "P2034"
          ? "La cuenta o la caja cambió durante el cobro. Consulta su estado antes de volver a confirmar."
          : code
            ? "No se pudo registrar el pago. Consulta el estado de la cuenta antes de reintentar."
            : error instanceof Error
              ? error.message
              : "No se pudo registrar el pago. Consulta el estado de la cuenta.",
    };
  }
}
