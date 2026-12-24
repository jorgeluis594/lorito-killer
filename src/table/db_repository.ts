import prisma from "@/lib/prisma";
import type { response } from "@/lib/types";
import type {
  Zone,
  Table,
  TableSession,
  TableWithSession,
  TableConfiguration,
} from "./types";
import { $Enums, Prisma } from "@prisma/client";
import { CreateTablesSchema } from "./schemas";

// -- Mapper types --

type PrismaSessionResult = {
  draft?: unknown;
  draftRevision?: number;
  id: string;
  companyId: string;
  tableId: string | null;
  waiterId: string;
  status: $Enums.TableSessionStatus;
  current: boolean | null;
  guestCount: number | null;
  notes: string | null;
  cancellationReason: string | null;
  customerName: string | null;
  openedAt: Date;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  waiter?: { id: string; name: string | null } | null;
  order?: {
    id: string;
    orderType?: $Enums.OrderType;
    updatedAt?: Date;
    total?: { toNumber(): number } | number;
    paymentStatus?: $Enums.OrderPaymentStatus;
    delivery?: {
      status: $Enums.DeliveryStatus;
      name: string | null;
      phone: string;
      address: string;
      reference: string | null;
      fee: { toNumber(): number } | number;
      dispatchedAt: Date | null;
    } | null;
    rounds?: Array<{
      id: string;
      number: number;
      createdAt: Date;
      responsibleUser: { id: string; name: string | null };
      items: Array<{
        id: string;
        orderItemId: string;
        quantity: { toNumber(): number } | number;
        cancellations: Array<{ quantity: { toNumber(): number } | number }>;
        kitchen: { id: string; name: string } | null;
      }>;
    }>;
    orderItems: Array<{
      id: string;
      productId: string;
      productPrice: { toNumber(): number } | number;
      quantity: { toNumber(): number } | number;
      total: { toNumber(): number } | number;
      notes: string | null;
      product: { name: string };
      priceSource?: string;
      modifiersKey?: string;
      modifiers?: Array<{
        modifierId: string | null;
        optionId: string | null;
        modifierName: string;
        optionName: string | null;
        quantity: number;
        cost: { toNumber(): number } | number;
        modifierExternalRef: string | null;
        optionExternalRef: string | null;
        sortOrder: number;
      }>;
    }>;
  } | null;
};

/** Nombre del producto y la copia de lo elegido, en el orden de la línea (una sola consulta con la sesión). */
const ORDER_ITEM_READ = {
  product: { select: { name: true } },
  modifiers: { orderBy: [{ sortOrder: "asc" as const }, { id: "asc" as const }] },
};

type PrismaZoneResult = {
  id: string;
  companyId: string;
  name: string;
  order: number;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
};

type PrismaTableResult = {
  id: string;
  companyId: string;
  number: number;
  label: string | null;
  capacity: number;
  zoneId: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  zone?: PrismaZoneResult | null;
  sessions?: PrismaSessionResult[];
};

// -- Mappers --

const SESSION_STATUS_MAPPER: Record<
  $Enums.TableSessionStatus,
  TableSession["status"]
> = {
  OPEN: "OPEN",
  BILL_REQUESTED: "BILL_REQUESTED",
  CLOSED: "CLOSED",
  CANCELLED: "CANCELLED",
};

function mapPrismaSession(s: PrismaSessionResult): TableSession {
  const orderItems = s.order?.orderItems || [];
  const rounds = s.order?.rounds || [];
  const roundByOrderItem = new Map(
    rounds.flatMap((round) =>
      round.items.map((item) => [item.orderItemId, round.number] as const),
    ),
  );
  const maxRound =
    rounds.length > 0 ? Math.max(...rounds.map((round) => round.number)) : 0;

  return {
    // Un borrador viejo no trae huella, copia ni elecciones: se lee como sin modificadores.
    draft: Array.isArray(s.draft)
      ? (s.draft as Array<Partial<import("./types").TableDraftItem>>).map(
          (item) =>
            ({
              ...item,
              notes: item.notes ?? "",
              modifiersKey: item.modifiersKey ?? "",
              modifiers: item.modifiers ?? [],
              selections: item.selections ?? [],
            }) as import("./types").TableDraftItem,
        )
      : [],
    draftRevision: s.draftRevision ?? 0,
    id: s.id,
    companyId: s.companyId,
    tableId: s.tableId,
    waiterId: s.waiterId,
    waiter: s.waiter ? { id: s.waiter.id, name: s.waiter.name } : undefined,
    status: SESSION_STATUS_MAPPER[s.status],
    current: s.current,
    guestCount: s.guestCount,
    notes: s.notes,
    cancellationReason: s.cancellationReason,
    customerName: s.customerName,
    order: s.order
      ? {
          id: s.order.id,
          rounds: s.order.rounds?.map((round) => ({
            id: round.id,
            number: round.number,
            createdAt: round.createdAt,
            responsible: round.responsibleUser,
            items: round.items.map(({ cancellations, ...item }) => ({
              ...item,
              quantity: Number(item.quantity),
              cancelledQuantity: cancellations.reduce(
                (sum, cancellation) => sum + Number(cancellation.quantity),
                0,
              ),
            })),
          })),
          orderItems: s.order.orderItems
            .filter((item) => Number(item.quantity) > 0)
            .map((item) => ({
              id: item.id,
              productId: item.productId,
              productName: item.product.name,
              productPrice: Number(item.productPrice),
              quantity: Number(item.quantity),
              total: Number(item.total),
              notes: item.notes,
              priceSource: (item.priceSource ?? "CATALOG").toLowerCase() as
                | "catalog"
                | "provided",
              modifiersKey: item.modifiersKey ?? "",
              // Solo los campos de la copia: nada de ids de fila ni de empresa.
              modifiers: (item.modifiers ?? []).map((modifier) => ({
                modifierId: modifier.modifierId,
                optionId: modifier.optionId,
                modifierName: modifier.modifierName,
                optionName: modifier.optionName,
                quantity: modifier.quantity,
                cost: Number(modifier.cost),
                modifierExternalRef: modifier.modifierExternalRef,
                optionExternalRef: modifier.optionExternalRef,
                sortOrder: modifier.sortOrder,
              })),
              round: roundByOrderItem.get(item.id) ?? 0,
            })),
        }
      : null,
    orderId: s.order?.id ?? null,
    orderType: s.order?.orderType,
    orderVersion: s.order?.updatedAt?.toISOString(),
    total: s.order?.total === undefined ? undefined : Number(s.order.total),
    paymentStatus: s.order?.paymentStatus,
    delivery: s.order?.delivery
      ? { ...s.order.delivery, fee: Number(s.order.delivery.fee) }
      : null,
    currentRound: maxRound,
    openedAt: s.openedAt,
    closedAt: s.closedAt,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

function mapPrismaZone(z: PrismaZoneResult): Zone {
  return {
    id: z.id,
    companyId: z.companyId,
    name: z.name,
    order: z.order,
    active: z.active,
    createdAt: z.createdAt,
    updatedAt: z.updatedAt,
  };
}

function mapPrismaTable(t: PrismaTableResult): TableWithSession {
  const currentSession = t.sessions?.find((s) => s.current === true);
  return {
    id: t.id,
    companyId: t.companyId,
    number: t.number,
    label: t.label,
    capacity: t.capacity,
    zoneId: t.zoneId,
    zone: t.zone ? mapPrismaZone(t.zone) : undefined,
    active: t.active,
    activeSession: currentSession ? mapPrismaSession(currentSession) : null,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

// -- Zone CRUD --

export async function findZones(companyId: string): Promise<response<Zone[]>> {
  try {
    const zones = await prisma().zone.findMany({
      where: { companyId, active: true },
      orderBy: { order: "asc" },
    });
    return { success: true, data: zones };
  } catch (e: any) {
    console.error("findZones error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function findZone(
  id: string,
  companyId: string,
): Promise<response<Zone>> {
  try {
    const zone = await prisma().zone.findFirst({ where: { id, companyId } });
    if (!zone) return { success: false, message: "Zona no encontrada" };
    return { success: true, data: zone };
  } catch (e: any) {
    console.error("findZone error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function createZone(
  companyId: string,
  data: { name: string; order?: number },
): Promise<response<Zone>> {
  try {
    const zone = await prisma().zone.create({
      data: { companyId, name: data.name, order: data.order ?? 0 },
    });
    return { success: true, data: zone };
  } catch (e: any) {
    if (e.code === "P2002") {
      return { success: false, message: "Ya existe una zona con ese nombre" };
    }
    console.error("createZone error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function updateZone(
  id: string,
  companyId: string,
  data: { name?: string; order?: number },
): Promise<response<Zone>> {
  try {
    const existing = await prisma().zone.findFirst({
      where: { id, companyId },
    });
    if (!existing) return { success: false, message: "Zona no encontrada" };
    const zone = await prisma().zone.update({
      where: { id },
      data: { ...data },
    });
    return { success: true, data: zone };
  } catch (e: any) {
    if (e.code === "P2002") {
      return { success: false, message: "Ya existe una zona con ese nombre" };
    }
    console.error("updateZone error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function deleteZone(
  id: string,
  companyId: string,
): Promise<response<void>> {
  try {
    const existing = await prisma().zone.findFirst({
      where: { id, companyId },
    });
    if (!existing) return { success: false, message: "Zona no encontrada" };
    const activeTables = await prisma().table.count({
      where: { zoneId: id, companyId, active: true },
    });
    if (activeTables > 0) {
      return {
        success: false,
        message: "No se puede eliminar una zona con mesas activas",
      };
    }
    await prisma().zone.update({ where: { id }, data: { active: false } });
    return { success: true, data: undefined };
  } catch (e: any) {
    console.error("deleteZone error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

// -- Table CRUD --

export async function findTableConfiguration(
  companyId: string,
): Promise<response<TableConfiguration>> {
  try {
    const [tables, highest] = await Promise.all([
      prisma().table.findMany({
        where: { companyId, active: true },
        orderBy: { number: "asc" },
        select: {
          id: true,
          number: true,
          label: true,
          sessions: { where: { current: true }, select: { id: true } },
        },
      }),
      prisma().table.aggregate({
        where: { companyId },
        _max: { number: true },
      }),
    ]);
    return {
      success: true,
      data: {
        tables: tables.map(({ sessions, ...table }) => ({
          ...table,
          inService: sessions.length > 0,
        })),
        nextNumber: (highest._max.number ?? 0) + 1,
      },
    };
  } catch (error) {
    console.error("findTableConfiguration error:", error);
    return {
      success: false,
      message: "No se pudieron cargar las mesas. Vuelve a intentarlo.",
    };
  }
}

export async function createTables(
  companyId: string,
  data: { quantity: number; startNumber: number },
): Promise<response<{ firstNumber: number; lastNumber: number }>> {
  const parsed = CreateTablesSchema.safeParse(data);
  if (!parsed.success)
    return { success: false, message: parsed.error.errors[0].message };
  const { quantity, startNumber } = parsed.data;

  try {
    return await prisma().$transaction(
      async (tx) => {
        const highest = await tx.table.aggregate({
          where: { companyId },
          _max: { number: true },
        });
        if ((highest._max.number ?? 0) + 1 !== startNumber) {
          return {
            success: false as const,
            message:
              "Las mesas cambiaron. Actualiza la página y revisa la nueva numeración antes de agregar.",
          };
        }
        const zone =
          (await tx.zone.findFirst({
            where: { companyId, active: true },
            orderBy: [{ order: "asc" }, { createdAt: "asc" }],
          })) ?? (await tx.zone.create({ data: { companyId, name: "Salón" } }));

        await tx.table.createMany({
          data: Array.from({ length: quantity }, (_, index) => ({
            companyId,
            zoneId: zone.id,
            number: startNumber + index,
          })),
        });
        return {
          success: true as const,
          data: {
            firstNumber: startNumber,
            lastNumber: startNumber + quantity - 1,
          },
        };
      },
      { isolationLevel: "Serializable" },
    );
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2002" || code === "P2034") {
      return {
        success: false,
        message:
          "Las mesas cambiaron. Actualiza la página y revisa la numeración antes de intentar de nuevo.",
      };
    }
    console.error("createTables error:", error);
    return {
      success: false,
      message:
        "No se pudieron crear las mesas. Actualiza la página antes de volver a intentarlo.",
    };
  }
}

export async function findTables(
  companyId: string,
  zoneId?: string,
): Promise<response<TableWithSession[]>> {
  try {
    const tables = await prisma().table.findMany({
      where: {
        companyId,
        active: true,
        ...(zoneId ? { zoneId } : {}),
      },
      include: {
        zone: true,
        sessions: {
          where: { current: true },
          include: {
            waiter: { select: { id: true, name: true } },
            order: {
              include: {
                rounds: {
                  include: {
                    responsibleUser: { select: { id: true, name: true } },
                    items: {
                      select: {
                        id: true,
                        orderItemId: true,
                        quantity: true,
                        cancellations: { select: { quantity: true } },
                        kitchen: { select: { id: true, name: true } },
                      },
                    },
                  },
                  orderBy: { number: "asc" },
                },
                orderItems: {
                  include: {
                    ...ORDER_ITEM_READ,
                  },
                  orderBy: { createdAt: "asc" },
                },
              },
            },
          },
        },
      },
      orderBy: { number: "asc" },
    });
    return { success: true, data: tables.map(mapPrismaTable) };
  } catch (e: any) {
    console.error("findTables error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function findTable(
  id: string,
  companyId: string,
): Promise<response<TableWithSession>> {
  try {
    const table = await prisma().table.findFirst({
      where: { id, companyId },
      include: {
        zone: true,
        sessions: {
          where: { current: true },
          include: {
            waiter: { select: { id: true, name: true } },
            order: {
              include: {
                rounds: {
                  include: {
                    responsibleUser: { select: { id: true, name: true } },
                    items: {
                      select: {
                        id: true,
                        orderItemId: true,
                        quantity: true,
                        cancellations: { select: { quantity: true } },
                        kitchen: { select: { id: true, name: true } },
                      },
                    },
                  },
                  orderBy: { number: "asc" },
                },
                orderItems: {
                  include: {
                    product: { include: { photos: true } },
                    modifiers: ORDER_ITEM_READ.modifiers,
                  },
                  orderBy: { createdAt: "asc" },
                },
                payments: true,
              },
            },
          },
        },
      },
    });
    if (!table) return { success: false, message: "Mesa no encontrada" };
    return { success: true, data: mapPrismaTable(table) };
  } catch (e: any) {
    console.error("findTable error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function createTable(
  companyId: string,
  data: { number: number; label?: string; capacity: number; zoneId: string },
): Promise<response<Table>> {
  try {
    // Validate zone belongs to same company
    const zone = await prisma().zone.findFirst({
      where: { id: data.zoneId, companyId },
    });
    if (!zone) return { success: false, message: "Zona no encontrada" };

    const table = await prisma().table.create({
      data: { companyId, ...data, label: data.label || null },
    });
    return { success: true, data: { ...table, activeSession: null } };
  } catch (e: any) {
    if (e.code === "P2002") {
      return { success: false, message: "Ya existe una mesa con ese numero" };
    }
    console.error("createTable error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function updateTable(
  id: string,
  companyId: string,
  data: { number?: number; label?: string; capacity?: number; zoneId?: string },
): Promise<response<Table>> {
  try {
    const existing = await prisma().table.findFirst({
      where: { id, companyId },
    });
    if (!existing) return { success: false, message: "Mesa no encontrada" };

    // Validate zone belongs to same company if zoneId is being updated
    if (data.zoneId) {
      const zone = await prisma().zone.findFirst({
        where: { id: data.zoneId, companyId },
      });
      if (!zone) return { success: false, message: "Zona no encontrada" };
    }

    const updateData: Record<string, any> = {};
    if (data.number !== undefined) updateData.number = data.number;
    if (data.label !== undefined) updateData.label = data.label || null;
    if (data.capacity !== undefined) updateData.capacity = data.capacity;
    if (data.zoneId !== undefined) updateData.zoneId = data.zoneId;

    const table = await prisma().table.update({
      where: { id },
      data: updateData,
    });
    return { success: true, data: { ...table, activeSession: null } };
  } catch (e: any) {
    if (e.code === "P2002") {
      return { success: false, message: "Ya existe una mesa con ese numero" };
    }
    console.error("updateTable error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function deleteTable(
  id: string,
  companyId: string,
): Promise<response<void>> {
  try {
    const existing = await prisma().table.findFirst({
      where: { id, companyId },
    });
    if (!existing) return { success: false, message: "Mesa no encontrada" };
    const activeSessions = await prisma().tableSession.count({
      where: { tableId: id, current: true },
    });
    if (activeSessions > 0) {
      return {
        success: false,
        message: "No se puede eliminar una mesa con sesion activa",
      };
    }
    await prisma().table.update({ where: { id }, data: { active: false } });
    return { success: true, data: undefined };
  } catch (e: any) {
    console.error("deleteTable error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

// -- Table Session --

export async function findActiveSession(
  tableId: string,
  companyId: string,
): Promise<response<TableSession>> {
  try {
    const session = await prisma().tableSession.findFirst({
      where: { tableId, companyId, current: true },
      include: {
        waiter: { select: { id: true, name: true } },
        order: {
          include: {
            orderItems: {
              include: {
                product: true,
              },
              orderBy: { createdAt: "asc" },
            },
            payments: true,
            rounds: {
              include: {
                responsibleUser: { select: { id: true, name: true } },
                items: {
                  select: {
                    id: true,
                    orderItemId: true,
                    quantity: true,
                    cancellations: { select: { quantity: true } },
                    kitchen: { select: { id: true, name: true } },
                  },
                },
              },
              orderBy: { number: "asc" },
            },
          },
        },
      },
    });
    if (!session) return { success: false, message: "No hay sesion activa" };
    return { success: true, data: mapPrismaSession(session) };
  } catch (e: any) {
    console.error("findActiveSession error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function createSession(data: {
  companyId: string;
  tableId: string;
  waiterId: string;
  guestCount?: number;
  notes?: string;
}): Promise<response<TableSession>> {
  try {
    const session = await prisma().tableSession.create({
      data: {
        companyId: data.companyId,
        tableId: data.tableId,
        waiterId: data.waiterId,
        guestCount: data.guestCount ?? null,
        notes: data.notes ?? null,
        current: true,
        status: "OPEN",
      },
      include: {
        waiter: { select: { id: true, name: true } },
      },
    });
    return { success: true, data: mapPrismaSession(session) };
  } catch (e: any) {
    if (e.code === "P2002") {
      return {
        success: false,
        message: "Esta mesa ya tiene una sesion activa",
      };
    }
    console.error("createSession error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function updateSessionStatus(
  sessionId: string,
  companyId: string,
  status: "OPEN" | "BILL_REQUESTED" | "CLOSED" | "CANCELLED",
  cancellationReason?: string,
  takeAwayOnly = false,
): Promise<response<TableSession>> {
  try {
    const existing = await prisma().tableSession.findFirst({
      where: { id: sessionId, companyId },
    });
    if (!existing) return { success: false, message: "Sesion no encontrada" };
    const isClosed = status === "CLOSED" || status === "CANCELLED";
    const session = await prisma().tableSession.update({
      where: {
        id: sessionId,
        companyId,
        current: true,
        status: existing.status,
        ...(takeAwayOnly ? { tableId: null } : {}),
        ...(status === "CLOSED"
          ? {
              order: {
                status: "PENDING",
                paymentStatus: "PAID",
                ...(takeAwayOnly ? { delivery: { is: null } } : {}),
              },
            }
          : {
              OR: [
                { order: null },
                {
                  order: {
                    status: "PENDING",
                    paymentStatus: "PENDING",
                  },
                },
              ],
            }),
        ...(status === "BILL_REQUESTED" ? { draft: { equals: [] } } : {}),
      },
      data: {
        status,
        current: isClosed ? null : true,
        closedAt: isClosed ? new Date() : null,
        cancellationReason: status === "CANCELLED" ? cancellationReason : null,
        ...(status === "CLOSED"
          ? { order: { update: { status: "COMPLETED" } } }
          : {}),
      },
      include: {
        waiter: { select: { id: true, name: true } },
        order: {
          include: {
            rounds: {
              include: {
                responsibleUser: { select: { id: true, name: true } },
                items: {
                  select: {
                    id: true,
                    orderItemId: true,
                    quantity: true,
                    cancellations: { select: { quantity: true } },
                    kitchen: { select: { id: true, name: true } },
                  },
                },
              },
              orderBy: { number: "asc" },
            },
            orderItems: {
              include: {
                ...ORDER_ITEM_READ,
              },
            },
          },
        },
      },
    });
    return { success: true, data: mapPrismaSession(session) };
  } catch (e: any) {
    console.error("updateSessionStatus error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function updateSessionWaiter(
  sessionId: string,
  companyId: string,
  newWaiterId: string,
): Promise<response<TableSession>> {
  try {
    const existing = await prisma().tableSession.findFirst({
      where: { id: sessionId, companyId },
    });
    if (!existing) return { success: false, message: "Sesion no encontrada" };
    const session = await prisma().tableSession.update({
      where: { id: sessionId },
      data: { waiterId: newWaiterId },
      include: {
        waiter: { select: { id: true, name: true } },
        order: {
          include: {
            rounds: {
              include: {
                responsibleUser: { select: { id: true, name: true } },
                items: {
                  select: {
                    id: true,
                    orderItemId: true,
                    quantity: true,
                    cancellations: { select: { quantity: true } },
                    kitchen: { select: { id: true, name: true } },
                  },
                },
              },
              orderBy: { number: "asc" },
            },
            orderItems: {
              include: {
                ...ORDER_ITEM_READ,
              },
            },
          },
        },
      },
    });
    return { success: true, data: mapPrismaSession(session) };
  } catch (e: any) {
    console.error("updateSessionWaiter error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function createDineInOrder(
  sessionId: string,
  companyId: string,
): Promise<response<string>> {
  try {
    const order = await prisma().order.create({
      data: {
        companyId,
        tableSessionId: sessionId,
        orderType: "DINE_IN",
        status: "PENDING",
        discountAmount: 0,
        netTotal: 0,
        total: 0,
      },
    });
    return { success: true, data: order.id };
  } catch (e: any) {
    console.error("createDineInOrder error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function getWaiters(
  companyId: string,
): Promise<response<Array<{ id: string; name: string | null }>>> {
  try {
    const waiters = await prisma().user.findMany({
      where: { companyId, active: true, role: { in: ["WAITER", "CASHIER", "ADMIN"] } },
      select: { id: true, name: true },
    });
    return { success: true, data: waiters };
  } catch (e: any) {
    console.error("getWaiters error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

export async function findUserByIdAndCompany(
  userId: string,
  companyId: string,
): Promise<response<{ id: string; name: string | null }>> {
  try {
    const user = await prisma().user.findFirst({
      where: { id: userId, companyId, active: true },
      select: { id: true, name: true },
    });
    if (!user) return { success: false, message: "Usuario no encontrado" };
    return { success: true, data: user };
  } catch (e: any) {
    console.error("findUserByIdAndCompany error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

// -- Sesiones sin mesa (delivery y para llevar) --

const serviceSessionInclude = {
  waiter: { select: { id: true, name: true } },
  order: {
    include: {
      delivery: true,
      rounds: {
        include: {
          responsibleUser: { select: { id: true, name: true } },
          items: {
            select: {
              id: true,
              orderItemId: true,
              quantity: true,
              cancellations: { select: { quantity: true } },
              kitchen: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: { number: "asc" },
      },
      orderItems: {
        include: { ...ORDER_ITEM_READ },
        orderBy: { createdAt: "asc" },
      },
    },
  },
} satisfies Prisma.TableSessionInclude;

export async function findSessionById(
  sessionId: string,
  companyId: string,
): Promise<response<TableSession>> {
  try {
    const session = await prisma().tableSession.findFirst({
      where: { id: sessionId, companyId },
      include: serviceSessionInclude,
    });
    if (!session) return { success: false, message: "Pedido no encontrado" };
    return { success: true, data: mapPrismaSession(session) };
  } catch (e) {
    console.error("findSessionById error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

/** Deliveries y pedidos para llevar abiertos, del más antiguo al más reciente. */
export async function findServiceSessions(
  companyId: string,
): Promise<response<TableSession[]>> {
  try {
    const sessions = await prisma().tableSession.findMany({
      where: { companyId, tableId: null, current: true },
      include: serviceSessionInclude,
      orderBy: { openedAt: "asc" },
    });
    return { success: true, data: sessions.map(mapPrismaSession) };
  } catch (e) {
    console.error("findServiceSessions error:", e);
    return { success: false, message: "Error interno del servidor" };
  }
}

/** Último envío usado en un delivery, para precargar el siguiente. */
export async function findLastDeliveryFee(companyId: string) {
  try {
    const last = await prisma().delivery.findFirst({
      where: { order: { companyId } },
      orderBy: { createdAt: "desc" },
      select: { fee: true },
    });
    return last ? last.fee.toNumber() : null;
  } catch (e) {
    console.error("findLastDeliveryFee error:", e);
    return null;
  }
}
