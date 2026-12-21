import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import type { response } from "@/lib/types";
import {
  DishProductType,
  PackageProductType,
  ServiceProductType,
  SingleProductType,
} from "@/product/types";
import { createKitchenTickets } from "@/kitchen/use-cases/create-kitchen-tickets";
import type { KitchenTicketContentInput } from "@/printing/create-kitchen-ticket-content";
import { createPrintJob } from "@/printing/jobs/db_repository";
import { findSaleModifiers } from "@/modifier/db_repository";
import {
  isManagedExternally,
  managedMessage,
} from "@/modifier/use-cases/managed";
import { readIntegrationEnv } from "@/integration/env";
import { sendRound } from "./use-cases/send-round";
import type { OrderRoundView, RoundLineInput, SendRoundResult } from "./types";
import {
  canEditFulfillmentProducts,
  leavesActiveProducts,
  NO_LAST_PRODUCT_MESSAGE,
  PRODUCTS_LOCKED_MESSAGE,
} from "@/delivery/use-cases/can-edit-fulfillment-products";
import { toServiceOrderIdentity } from "@/delivery/use-cases/describe-service-order";
import { kitchenTicketOrderLabel } from "@/kitchen/use-cases/kitchen-ticket-order-label";
import { isFulfillmentOrderType } from "@/order/fulfillment-order-types";
import { recalculateOrderTotals } from "@/order/recalculate-order-totals";
import type { CancelRoundItemInput } from "./schema";
import type { OrderItemCancellationResult } from "./use-cases/cancel-round-item";

type Db = Prisma.TransactionClient;

export async function persistRoundItemCancellation(
  input: CancelRoundItemInput & {
    companyId: string;
    userId: string;
    isAdmin: boolean;
  },
  attempt = 0,
): Promise<response<OrderItemCancellationResult>> {
  try {
    return await prisma().$transaction(
      async (db) => {
        const existing = await db.orderItemCancellation.findUnique({
          where: { id: input.cancellationId },
          include: {
            orderRoundItem: {
              include: { orderRound: { include: { order: true } } },
            },
          },
        });
        if (existing) {
          const same =
            existing.orderRoundItemId === input.orderRoundItemId &&
            existing.quantity.equals(input.quantity) &&
            (existing.reason ?? "") === (input.reason ?? "") &&
            existing.orderRoundItem.orderRound.order.companyId ===
              input.companyId;
          if (!same)
            return {
              success: false,
              message: "El identificador de cancelación ya fue utilizado.",
            };
          return {
            success: true,
            data: {
              id: existing.id,
              orderRoundItemId: existing.orderRoundItemId,
              quantity: existing.quantity.toNumber(),
              reason: existing.reason,
            },
          };
        }

        const item = await db.orderRoundItem.findFirst({
          where: {
            id: input.orderRoundItemId,
            orderRound: { order: { companyId: input.companyId } },
          },
          include: {
            orderItem: true,
            cancellations: true,
            orderRound: { include: { order: true } },
          },
        });
        if (!item)
          return { success: false, message: "El plato enviado no existe." };
        await db.$queryRaw`SELECT id FROM "Order" WHERE id = ${item.orderRound.orderId} FOR UPDATE`;
        const locked = await db.orderRoundItem.findUnique({
          where: { id: item.id },
          include: {
            orderItem: true,
            cancellations: true,
            orderRound: { include: { order: true } },
          },
        });
        if (!locked)
          return { success: false, message: "El plato enviado no existe." };
        const recovered = await db.orderItemCancellation.findUnique({
          where: { id: input.cancellationId },
        });
        if (recovered) {
          const same =
            recovered.orderRoundItemId === input.orderRoundItemId &&
            recovered.quantity.equals(input.quantity) &&
            (recovered.reason ?? "") === (input.reason ?? "");
          return same
            ? {
                success: true,
                data: {
                  id: recovered.id,
                  orderRoundItemId: recovered.orderRoundItemId,
                  quantity: recovered.quantity.toNumber(),
                  reason: recovered.reason,
                },
              }
            : {
                success: false,
                message: "El identificador de cancelación ya fue utilizado.",
              };
        }
        if (
          !input.isAdmin &&
          locked.orderRound.responsibleUserId !== input.userId
        )
          return {
            success: false,
            message: "No puedes cancelar platos enviados por otro mozo.",
          };
        if (
          locked.orderRound.order.paymentStatus !== "PENDING" ||
          locked.orderRound.order.status !== "PENDING"
        )
          return {
            success: false,
            message: "Un pedido pagado o cerrado ya no admite cancelaciones.",
          };

        const quantity = new Prisma.Decimal(input.quantity);
        const cancelled = locked.cancellations.reduce(
          (sum, row) => sum.add(row.quantity),
          new Prisma.Decimal(0),
        );
        if (
          quantity.gt(locked.quantity.sub(cancelled)) ||
          quantity.gt(locked.orderItem.quantity)
        )
          return {
            success: false,
            message: "La cantidad supera los platos disponibles.",
          };

        const parentOrder = locked.orderRound.order;
        const isFulfillment = isFulfillmentOrderType(parentOrder.orderType);
        if (isFulfillment) {
          const [delivery, documents, otherItems] = await Promise.all([
            db.delivery.findUnique({
              where: { orderId: parentOrder.id },
              select: { status: true },
            }),
            db.document.count({ where: { orderId: parentOrder.id } }),
            db.orderItem.findMany({
              where: {
                orderId: parentOrder.id,
                id: { not: locked.orderItemId },
              },
              select: { quantity: true },
            }),
          ]);
          if (
            !canEditFulfillmentProducts({
              orderType: parentOrder.orderType as "TAKE_AWAY" | "DELIVERY",
              deliveryStatus: delivery?.status,
              hasDocument: documents > 0,
            })
          )
            return { success: false, message: PRODUCTS_LOCKED_MESSAGE };
          if (
            !leavesActiveProducts([
              locked.orderItem.quantity.sub(quantity).toNumber(),
              ...otherItems.map((item) => item.quantity.toNumber()),
            ])
          )
            return { success: false, message: NO_LAST_PRODUCT_MESSAGE };
        }

        const newQuantity = locked.orderItem.quantity.sub(quantity);
        const netTotal = locked.orderItem.productPrice.mul(newQuantity);
        let discountAmount = new Prisma.Decimal(0);
        if (
          locked.orderItem.discountType === "PERCENT" &&
          locked.orderItem.discountValue
        )
          discountAmount = netTotal
            .mul(locked.orderItem.discountValue)
            .div(100);
        else if (
          locked.orderItem.discountType === "AMOUNT" &&
          locked.orderItem.discountValue
        )
          discountAmount = Prisma.Decimal.min(
            netTotal,
            locked.orderItem.discountValue,
          );
        await db.orderItem.update({
          where: { id: locked.orderItemId },
          data: {
            quantity: newQuantity,
            netTotal,
            discountAmount,
            total: netTotal.sub(discountAmount),
          },
        });
        const cancellation = await db.orderItemCancellation.create({
          data: {
            id: input.cancellationId,
            orderRoundItemId: locked.id,
            quantity,
            reason: input.reason || null,
            userId: input.userId,
          },
        });
        // El stock se descuenta al cobrar, así que retirar antes no lo repone.
        await recalculateOrderTotals(db, locked.orderRound.orderId);
        return {
          success: true,
          data: {
            id: cancellation.id,
            orderRoundItemId: cancellation.orderRoundItemId,
            quantity: cancellation.quantity.toNumber(),
            reason: cancellation.reason,
          },
        };
      },
      { isolationLevel: "Serializable" },
    );
  } catch (error) {
    const code = (error as { code?: string }).code;
    if ((code === "P2034" || code === "P2010") && attempt < 2)
      return persistRoundItemCancellation(input, attempt + 1);
    if (code === "P2002") {
      const recovered = await prisma().orderItemCancellation.findFirst({
        where: {
          id: input.cancellationId,
          orderRoundItem: {
            orderRound: { order: { companyId: input.companyId } },
          },
        },
      });
      if (
        recovered?.orderRoundItemId === input.orderRoundItemId &&
        recovered.quantity.equals(input.quantity) &&
        (recovered.reason ?? "") === (input.reason ?? "")
      )
        return {
          success: true,
          data: {
            id: recovered.id,
            orderRoundItemId: recovered.orderRoundItemId,
            quantity: recovered.quantity.toNumber(),
            reason: recovered.reason,
          },
        };
    }
    return {
      success: false,
      message:
        code === "P2034"
          ? "El pedido cambió. Revisa las cantidades e inténtalo otra vez."
          : "No se pudo cancelar el plato.",
    };
  }
}

const productTypes = {
  DISH: DishProductType,
  PACKAGE_PRODUCT: PackageProductType,
  SERVICE_PRODUCT: ServiceProductType,
  SINGLE_PRODUCT: SingleProductType,
} as const;

const requestHash = (items: RoundLineInput[]) =>
  createHash("sha256").update(JSON.stringify(items)).digest("hex");

const existingRound = async (
  db: Db,
  input: { roundId: string; companyId: string; sessionId?: string },
) => {
  const round = await db.orderRound.findUnique({
    where: {
      id: input.roundId,
      order: { companyId: input.companyId },
      ...(input.sessionId ? { tableSessionId: input.sessionId } : {}),
    },
    include: {
      order: { select: { tableSession: { select: { tableId: true } } } },
      kitchenTickets: { select: { id: true } },
    },
  });
  if (!round) return null;
  const printJobs = await db.printJob.findMany({
    where: {
      sourceType: "KITCHEN_TICKET",
      sourceId: { in: round.kitchenTickets.map((ticket) => ticket.id) },
    },
    select: { id: true, sourceId: true },
    orderBy: { createdAt: "asc" },
  });
  return {
    orderId: round.orderId,
    requestHash: round.requestHash,
    result: {
      orderId: round.orderId,
      roundId: round.id,
      number: round.number,
      tableId: round.order.tableSession?.tableId ?? "",
      printJobIds: round.kitchenTickets.flatMap((ticket) =>
        printJobs
          .filter((job) => job.sourceId === ticket.id)
          .map((job) => job.id),
      ),
    },
  };
};

export async function findExistingOrderRound(input: {
  roundId: string;
  companyId: string;
  sessionId: string;
}): Promise<SendRoundResult | null> {
  return (await existingRound(prisma() as Db, input))?.result ?? null;
}

/** Rechazo de negocio dentro de la transacción del envío: lleva el `type` estable. */
class RoundRejected extends Error {
  constructor(
    readonly type: "OrderLocked" | "SessionChanged",
    message: string,
  ) {
    super(message);
  }
}

export async function submitOrderRound(
  input: {
    companyId: string;
    userId: string;
    roundId: string;
    items: RoundLineInput[];
    tableId?: string;
    sessionId?: string;
    draftRevision?: number;
  },
  attempt = 0,
): Promise<response<SendRoundResult>> {
  try {
    return await prisma().$transaction(
      async (db) => {
        const session = await db.tableSession.findFirst({
          where: {
            companyId: input.companyId,
            current: true,
            ...(input.sessionId
              ? { id: input.sessionId }
              : { tableId: input.tableId }),
          },
          include: {
            table: { select: { number: true, label: true, active: true } },
            order: {
              include: { payments: true, documents: true, delivery: true },
            },
          },
        });
        if (!session?.order || session.table?.active === false) {
          // Only picks the type; no new lock. A closed session is told apart from a missing one.
          const reread = input.sessionId
            ? await db.tableSession.findFirst({
                where: { id: input.sessionId, companyId: input.companyId },
                select: { current: true },
              })
            : null;
          return {
            success: false,
            type:
              reread && !reread.current
                ? "SessionClosed"
                : "SessionUnavailable",
            message: "La mesa ya no está disponible.",
          };
        }

        await db.$queryRaw`SELECT id FROM "Order" WHERE id = ${session.order.id} FOR UPDATE`;
        const order = session.order;
        // Las líneas de un pedido gestionado las escribe solo la integración.
        if (isManagedExternally(order))
          return {
            success: false,
            type: "ManagedExternally",
            message: managedMessage(readIntegrationEnv().name),
          };
        const hash = requestHash(input.items);

        return sendRound(
          {
            companyId: input.companyId,
            orderId: order.id,
            roundId: input.roundId,
            requestHash: hash,
            items: input.items,
          },
          {
            findExisting: (roundId) =>
              existingRound(db, {
                roundId,
                companyId: input.companyId,
              }),
            findProducts: async (productIds) => {
              const products = await db.product.findMany({
                where: {
                  id: { in: productIds },
                  companyId: input.companyId,
                  hidden: false,
                },
                include: {
                  kitchen: {
                    include: { printer: true },
                  },
                },
              });
              return products
                .filter(
                  (product) =>
                    !product.kitchen || product.kitchen.status === "ACTIVE",
                )
                .map((product) => ({
                  id: product.id,
                  name: product.name,
                  price: product.price.toNumber(),
                  type: productTypes[product.productType],
                  kitchenId: product.kitchenId,
                }));
            },
            findSaleModifiers: (productIds) =>
              findSaleModifiers(input.companyId, productIds, db),
            persist: async (lines) => {
              if (
                session.status !== "OPEN" ||
                order.status !== "PENDING" ||
                order.payments.length ||
                order.documents.length
              )
                throw new RoundRejected(
                  "OrderLocked",
                  "Esta mesa ya no admite cambios en el pedido.",
                );
              if (order.delivery && order.delivery.status !== "PENDING")
                throw new Error(PRODUCTS_LOCKED_MESSAGE);
              if (
                input.sessionId &&
                (input.draftRevision === undefined ||
                  session.draftRevision !== input.draftRevision)
              )
                throw new RoundRejected(
                  "SessionChanged",
                  "La mesa cambió en otro dispositivo. Revisa el pedido antes de continuar.",
                );

              const highest = await db.orderRound.aggregate({
                where: { orderId: order.id },
                _max: { number: true },
              });
              const number = (highest._max.number ?? 0) + 1;
              const round = await db.orderRound.create({
                data: {
                  id: input.roundId,
                  orderId: order.id,
                  number,
                  responsibleUserId: input.userId,
                  requestHash: hash,
                  tableSessionId: input.sessionId ?? null,
                  draftRevision: input.draftRevision ?? null,
                },
              });

              for (const line of lines) {
                const amount = new Prisma.Decimal(line.productPrice).mul(
                  line.quantity,
                );
                const orderItem = await db.orderItem.create({
                  data: {
                    orderId: order.id,
                    productId: line.productId,
                    productPrice: line.productPrice,
                    basePrice: line.basePrice,
                    priceSource: "CATALOG",
                    modifiersKey: line.modifiersKey,
                    quantity: line.quantity,
                    notes: line.notes,
                    discountAmount: 0,
                    netTotal: amount,
                    total: amount,
                    ...(line.modifiers.length
                      ? {
                          modifiers: {
                            createMany: {
                              data: line.modifiers.map((modifier) => ({
                                ...modifier,
                                companyId: input.companyId,
                              })),
                            },
                          },
                        }
                      : {}),
                  },
                });
                await db.orderRoundItem.create({
                  data: {
                    orderRoundId: round.id,
                    orderItemId: orderItem.id,
                    productId: line.productId,
                    productName: line.productName,
                    quantity: line.quantity,
                    notes: line.notes,
                    kitchenId: line.kitchenId,
                  },
                });
              }

              await recalculateOrderTotals(db, order.id);

              const kitchenIds = [
                ...new Set(
                  lines.flatMap((line) =>
                    line.kitchenId ? [line.kitchenId] : [],
                  ),
                ),
              ];
              const kitchens = await db.kitchen.findMany({
                where: {
                  id: { in: kitchenIds },
                  companyId: input.companyId,
                  status: "ACTIVE",
                },
                include: { printer: true },
              });
              if (kitchens.length !== kitchenIds.length)
                throw new Error(
                  "Una Kitchen ya no está activa o pertenece a otra empresa.",
                );

              const responsible = await db.user.findFirst({
                where: {
                  id: input.userId,
                  companyId: input.companyId,
                  active: true,
                },
                select: { name: true, email: true },
              });
              if (!responsible)
                throw new Error("El responsable ya no está activo.");

              const printJobIds = await createKitchenTickets(
                kitchens,
                async (kitchen) => {
                  const ticket = await db.kitchenTicket.create({
                    data: { orderRoundId: round.id, kitchenId: kitchen.id },
                  });
                  if (!kitchen.printer || kitchen.printer.status !== "ACTIVE")
                    return null;
                  const snapshot: KitchenTicketContentInput = {
                    ticketId: ticket.id,
                    createdAt: round.createdAt,
                    kitchenName: kitchen.name,
                    orderType: order.orderType,
                    orderLabel: kitchenTicketOrderLabel({
                      table: session.table,
                      identity: toServiceOrderIdentity({
                        orderType: order.orderType,
                        sessionCustomerName: session.customerName,
                        delivery: order.delivery,
                        openedAt: session.openedAt,
                      }),
                    }),
                    responsibleName: responsible.name || responsible.email,
                    items: lines
                      .filter((line) => line.kitchenId === kitchen.id)
                      .map((line) => ({
                        productName: line.productName,
                        quantity: line.quantity,
                        notes: line.notes,
                        modifiers: line.modifiers.map((modifier) => ({
                          modifierName: modifier.modifierName,
                          optionName: modifier.optionName,
                          quantity: modifier.quantity,
                        })),
                      })),
                  };
                  const job = await createPrintJob(db, {
                    companyId: input.companyId,
                    sourceType: "KITCHEN_TICKET",
                    sourceId: ticket.id,
                    printerId: kitchen.printer.id,
                    requestedById: input.userId,
                    snapshot,
                  });
                  return job.id;
                },
              );

              if (input.sessionId) {
                const cleared = await db.tableSession.updateMany({
                  where: {
                    id: input.sessionId,
                    companyId: input.companyId,
                    current: true,
                    draftRevision: input.draftRevision,
                  },
                  data: { draft: [], draftRevision: { increment: 1 } },
                });
                if (cleared.count !== 1)
                  throw new RoundRejected(
                    "SessionChanged",
                    "La mesa cambió en otro dispositivo.",
                  );
              }

              return {
                orderId: order.id,
                roundId: round.id,
                number,
                tableId: session.tableId,
                printJobIds,
              };
            },
          },
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    const code = (error as { code?: string }).code;
    const transient =
      code === "P2034" ||
      (code === "P2010" &&
        (error as { meta?: { code?: string } }).meta?.code === "40001");
    if (transient && attempt < 2) return submitOrderRound(input, attempt + 1);
    if (error instanceof RoundRejected)
      return { success: false, type: error.type, message: error.message };
    if (code === "P2002" || transient)
      return {
        success: false,
        type: "RoundConflict",
        message:
          "Otro envío cambió el pedido. Actualiza la mesa y vuelve a intentarlo.",
      };
    console.error("submitOrderRound failed", error);
    return {
      success: false,
      message:
        error instanceof Error ? error.message : "No se pudo enviar la ronda.",
    };
  }
}

export async function findOrderRounds(
  orderId: string,
  companyId: string,
): Promise<OrderRoundView[]> {
  const rounds = await prisma().orderRound.findMany({
    where: { orderId, order: { companyId } },
    include: {
      responsibleUser: { select: { id: true, name: true } },
      items: {
        include: {
          kitchen: { select: { id: true, name: true } },
          cancellations: { select: { quantity: true } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { number: "asc" },
  });
  return rounds.map((round) => ({
    id: round.id,
    number: round.number,
    responsible: round.responsibleUser,
    createdAt: round.createdAt,
    items: round.items.map((item) => {
      const cancelledQuantity = item.cancellations.reduce(
        (sum, cancellation) => sum + cancellation.quantity.toNumber(),
        0,
      );
      return {
        id: item.id,
        productName: item.productName,
        quantity: item.quantity.toNumber(),
        cancelledQuantity,
        currentQuantity: item.quantity.toNumber() - cancelledQuantity,
        notes: item.notes,
        kitchen: item.kitchen,
      };
    }),
  }));
}
