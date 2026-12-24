import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import prisma from "@/lib/prisma";
import { submitOrderRound } from "@/order/rounds/db_repository";
import { persistRoundItemCancellation } from "@/order/rounds/db_repository";
import { updateTableDraft } from "@/table/draft-repository";

const suffix = randomUUID();
const ids = {
  company: randomUUID(),
  user: randomUUID(),
  zone: randomUUID(),
  table: randomUUID(),
  session: randomUUID(),
  order: randomUUID(),
  client: randomUUID(),
  printer: randomUUID(),
  kitchen: randomUUID(),
  dish: randomUUID(),
  service: randomUUID(),
  burger: randomUUID(),
  lemonade: randomUUID(),
  cheese: randomUUID(),
  cheeseOption: randomUUID(),
  aji: randomUUID(),
  ajiOption: randomUUID(),
  sauces: randomUUID(),
  ice: randomUUID(),
  mint: randomUUID(),
  otherCompany: randomUUID(),
  otherModifier: randomUUID(),
  otherOption: randomUUID(),
};

beforeAll(async () => {
  const db = prisma();
  await db.company.create({ data: { id: ids.company, address: "QA" } });
  await db.user.create({
    data: {
      id: ids.user,
      companyId: ids.company,
      email: `round-${suffix}@example.test`,
      password: "test",
      name: "Ana",
      role: "WAITER",
    },
  });
  await db.zone.create({
    data: { id: ids.zone, companyId: ids.company, name: "Salón" },
  });
  await db.table.create({
    data: {
      id: ids.table,
      companyId: ids.company,
      zoneId: ids.zone,
      number: 7,
    },
  });
  await db.tableSession.create({
    data: {
      id: ids.session,
      companyId: ids.company,
      tableId: ids.table,
      waiterId: ids.user,
    },
  });
  await db.order.create({
    data: {
      id: ids.order,
      companyId: ids.company,
      tableSessionId: ids.session,
      orderType: "DINE_IN",
      status: "PENDING",
      discountAmount: 0,
      netTotal: 0,
      total: 0,
    },
  });
  await db.printClient.create({
    data: {
      id: ids.client,
      companyId: ids.company,
      machineName: "QA",
      credentialHash: suffix,
      lastSeenAt: new Date(),
    },
  });
  await db.printer.create({
    data: {
      id: ids.printer,
      companyId: ids.company,
      printClientId: ids.client,
      localName: "QA printer",
      lastDetectedAt: new Date(),
    },
  });
  await db.kitchen.create({
    data: {
      id: ids.kitchen,
      companyId: ids.company,
      name: "Cocina",
      printerId: ids.printer,
    },
  });
  await db.product.createMany({
    data: [
      {
        id: ids.dish,
        companyId: ids.company,
        name: "Lomo",
        description: "",
        price: 25,
        productType: "DISH",
        kitchenId: ids.kitchen,
      },
      {
        id: ids.service,
        companyId: ids.company,
        name: "Cubierto",
        description: "",
        price: 2,
        productType: "SERVICE_PRODUCT",
      },
      {
        id: ids.burger,
        companyId: ids.company,
        name: "Hamburguesa clásica",
        description: "",
        price: 25,
        productType: "SINGLE_PRODUCT",
        kitchenId: ids.kitchen,
      },
      {
        id: ids.lemonade,
        companyId: ids.company,
        name: "Limonada",
        description: "",
        price: 8,
        productType: "SERVICE_PRODUCT",
      },
    ],
  });
  // Datos ficticios: «Extra queso» +4.50 y «Ají» +0.00 (opciones implícitas),
  // «Salsas» con dos opciones; un modificador de otra empresa.
  await db.modifier.createMany({
    data: [
      {
        id: ids.cheese,
        companyId: ids.company,
        name: "Extra queso",
        maxSelect: 1,
      },
      { id: ids.aji, companyId: ids.company, name: "Ají", maxSelect: 1 },
      { id: ids.sauces, companyId: ids.company, name: "Salsas", maxSelect: 2 },
    ],
  });
  await db.modifierOption.createMany({
    data: [
      {
        id: ids.cheeseOption,
        companyId: ids.company,
        modifierId: ids.cheese,
        name: "Extra queso",
        cost: 4.5,
        implicit: true,
      },
      {
        id: ids.ajiOption,
        companyId: ids.company,
        modifierId: ids.aji,
        name: "Ají",
        cost: 0,
        implicit: true,
      },
      {
        id: ids.ice,
        companyId: ids.company,
        modifierId: ids.sauces,
        name: "Hielo",
        cost: 0.5,
        sortOrder: 0,
      },
      {
        id: ids.mint,
        companyId: ids.company,
        modifierId: ids.sauces,
        name: "Menta",
        cost: 1,
        sortOrder: 1,
      },
    ],
  });
  await db.productModifier.createMany({
    data: [
      { productId: ids.burger, modifierId: ids.cheese, companyId: ids.company },
      {
        productId: ids.burger,
        modifierId: ids.aji,
        companyId: ids.company,
        sortOrder: 1,
      },
      {
        productId: ids.lemonade,
        modifierId: ids.sauces,
        companyId: ids.company,
      },
    ],
  });
  await db.company.create({ data: { id: ids.otherCompany, address: "QA" } });
  await db.modifier.create({
    data: { id: ids.otherModifier, companyId: ids.otherCompany, name: "Ajeno" },
  });
  await db.modifierOption.create({
    data: {
      id: ids.otherOption,
      companyId: ids.otherCompany,
      modifierId: ids.otherModifier,
      name: "Ajeno",
      implicit: true,
    },
  });
  await db.productModifier.create({
    data: {
      productId: ids.burger,
      modifierId: ids.otherModifier,
      companyId: ids.otherCompany,
    },
  });
});

afterAll(async () => {
  const db = prisma();
  await db.printJob.deleteMany({
    where: { companyId: ids.company },
  });
  await db.kitchenTicket.deleteMany({
    where: { orderRound: { orderId: ids.order } },
  });
  await db.orderItemCancellation.deleteMany({
    where: { orderRoundItem: { orderRound: { orderId: ids.order } } },
  });
  await db.orderRoundItem.deleteMany({
    where: { orderRound: { orderId: ids.order } },
  });
  await db.orderItem.deleteMany({ where: { orderId: ids.order } });
  await db.orderRound.deleteMany({ where: { orderId: ids.order } });
  await db.order.delete({ where: { id: ids.order } });
  await db.tableSession.delete({ where: { id: ids.session } });
  await db.product.deleteMany({ where: { companyId: ids.company } });
  await db.modifierOption.deleteMany({
    where: { companyId: { in: [ids.company, ids.otherCompany] } },
  });
  await db.modifier.deleteMany({
    where: { companyId: { in: [ids.company, ids.otherCompany] } },
  });
  await db.company.delete({ where: { id: ids.otherCompany } });
  await db.kitchen.delete({ where: { id: ids.kitchen } });
  await db.printer.delete({ where: { id: ids.printer } });
  await db.printClient.delete({ where: { id: ids.client } });
  await db.table.delete({ where: { id: ids.table } });
  await db.zone.delete({ where: { id: ids.zone } });
  await db.user.delete({ where: { id: ids.user } });
  await db.company.delete({ where: { id: ids.company } });
});

describe("submitOrderRound PostgreSQL integration", () => {
  test("persists separate dishes, snapshots, a ticket, immutable bytes and an idempotent retry", async () => {
    const roundId = randomUUID();
    const request = {
      companyId: ids.company,
      userId: ids.user,
      tableId: ids.table,
      roundId,
      items: [
        { productId: ids.dish, quantity: 2, notes: "Sin cebolla" },
        { productId: ids.dish, quantity: 1, notes: "Término medio" },
        { productId: ids.service, quantity: 1 },
      ],
    };

    const [first, retry] = await Promise.all([
      submitOrderRound(request),
      submitOrderRound(request),
    ]);
    expect(first.success && retry.success).toBe(true);
    if (!first.success || !retry.success) return;
    expect(first.data).toEqual(retry.data);

    const persisted = await prisma().orderRound.findUniqueOrThrow({
      where: { id: roundId },
      include: {
        items: true,
        kitchenTickets: true,
      },
    });
    const printJobs = await prisma().printJob.findMany({
      where: {
        sourceType: "KITCHEN_TICKET",
        sourceId: { in: persisted.kitchenTickets.map((ticket) => ticket.id) },
      },
    });
    expect(persisted.items).toHaveLength(3);
    expect(
      persisted.items.filter((item) => item.productId === ids.dish),
    ).toHaveLength(2);
    expect(persisted.kitchenTickets).toHaveLength(1);
    expect(printJobs).toHaveLength(1);
    expect(printJobs[0]).toMatchObject({
      sourceId: persisted.kitchenTickets[0].id,
      printerId: ids.printer,
      requestedById: ids.user,
      isReprint: false,
      status: "PENDING",
      attempts: 0,
    });
    expect(printJobs[0].snapshot).not.toBeNull();
  });

  test("serializes different concurrent sends with consecutive numbers", async () => {
    const results = await Promise.all([
      submitOrderRound({
        companyId: ids.company,
        userId: ids.user,
        tableId: ids.table,
        roundId: randomUUID(),
        items: [{ productId: ids.service, quantity: 1 }],
      }),
      submitOrderRound({
        companyId: ids.company,
        userId: ids.user,
        tableId: ids.table,
        roundId: randomUUID(),
        items: [{ productId: ids.service, quantity: 2 }],
      }),
    ]);
    expect(results.every((result) => result.success)).toBe(true);
    expect(
      results.map((result) => (result.success ? result.data.number : 0)).sort(),
    ).toEqual([2, 3]);
  });

  test("serializes concurrent cancellations and recovers the same id", async () => {
    const roundId = randomUUID();
    const sent = await submitOrderRound({
      companyId: ids.company,
      userId: ids.user,
      tableId: ids.table,
      roundId,
      items: [{ productId: ids.service, quantity: 3 }],
    });
    expect(sent.success).toBe(true);
    const item = await prisma().orderRoundItem.findFirstOrThrow({
      where: { orderRoundId: roundId },
    });
    const cancellationId = randomUUID();
    const request = {
      cancellationId,
      orderRoundItemId: item.id,
      quantity: 1,
      reason: "",
      companyId: ids.company,
      userId: ids.user,
      isAdmin: false,
    };
    const duplicate = await Promise.all([
      persistRoundItemCancellation(request),
      persistRoundItemCancellation(request),
    ]);
    expect(
      duplicate.every((result) => result.success),
      JSON.stringify(duplicate),
    ).toBe(true);

    const competing = await Promise.all([
      persistRoundItemCancellation({
        ...request,
        cancellationId: randomUUID(),
        quantity: 2,
      }),
      persistRoundItemCancellation({
        ...request,
        cancellationId: randomUUID(),
        quantity: 2,
      }),
    ]);
    expect(competing.filter((result) => result.success)).toHaveLength(1);
    expect(
      (
        await prisma().orderItem.findUniqueOrThrow({
          where: { id: item.orderItemId },
        })
      ).quantity.toNumber(),
    ).toBe(0);
  });

  test("un envío concurrente responde RoundConflict", async () => {
    const transaction = vi
      .spyOn(prisma(), "$transaction")
      .mockRejectedValue(
        Object.assign(new Error("conflict"), { code: "P2034" }),
      );
    try {
      expect(
        await submitOrderRound({
          companyId: ids.company,
          userId: ids.user,
          tableId: ids.table,
          roundId: randomUUID(),
          items: [{ productId: ids.service, quantity: 1 }],
        }),
      ).toMatchObject({ success: false, type: "RoundConflict" });
      expect(transaction).toHaveBeenCalledTimes(3);
    } finally {
      transaction.mockRestore();
    }
  });

  test("un envío con revisión de borrador vieja responde SessionChanged", async () => {
    const current = await prisma().tableSession.findUniqueOrThrow({
      where: { id: ids.session },
    });
    expect(
      await submitOrderRound({
        companyId: ids.company,
        userId: ids.user,
        sessionId: ids.session,
        draftRevision: current.draftRevision + 1,
        roundId: randomUUID(),
        items: [{ productId: ids.service, quantity: 1 }],
      }),
    ).toMatchObject({ success: false, type: "SessionChanged" });
  });

  test("la ronda guarda las copias de modificadores y la comanda las lleva [P13]", async () => {
    const roundId = randomUUID();
    const sent = await submitOrderRound({
      companyId: ids.company,
      userId: ids.user,
      tableId: ids.table,
      roundId,
      items: [
        {
          productId: ids.burger,
          quantity: 2,
          notes: "bien cocida",
          modifiers: [{ modifierId: ids.cheese, quantity: 1 }],
        },
      ],
    });
    expect(sent.success, JSON.stringify(sent)).toBe(true);

    const roundItem = await prisma().orderRoundItem.findFirstOrThrow({
      where: { orderRoundId: roundId },
      include: { orderItem: { include: { modifiers: true } } },
    });
    expect(roundItem.orderItem).toMatchObject({
      priceSource: "CATALOG",
      modifiersKey: `${ids.cheeseOption}:1`,
      notes: "bien cocida",
    });
    expect(roundItem.orderItem.basePrice?.toNumber()).toBe(25);
    expect(roundItem.orderItem.productPrice.toNumber()).toBe(29.5);
    expect(roundItem.orderItem.netTotal.toNumber()).toBe(59);
    expect(roundItem.orderItem.modifiers).toEqual([
      expect.objectContaining({
        companyId: ids.company,
        modifierId: ids.cheese,
        optionId: ids.cheeseOption,
        modifierName: "Extra queso",
        optionName: null,
        quantity: 1,
        sortOrder: 0,
      }),
    ]);
    expect(roundItem.orderItem.modifiers[0].cost.toNumber()).toBe(4.5);

    const ticket = await prisma().kitchenTicket.findFirstOrThrow({
      where: { orderRoundId: roundId },
    });
    const job = await prisma().printJob.findFirstOrThrow({
      where: { sourceType: "KITCHEN_TICKET", sourceId: ticket.id },
    });
    expect(
      (job.snapshot as { items: Array<Record<string, unknown>> }).items,
    ).toEqual([
      expect.objectContaining({
        productName: "Hamburguesa clásica",
        modifiers: [
          { modifierName: "Extra queso", optionName: null, quantity: 1 },
        ],
      }),
    ]);

    // Cancelar 1 de 2 de una línea a 29.50 deja netTotal = 29.50.
    const cancelled = await persistRoundItemCancellation({
      cancellationId: randomUUID(),
      orderRoundItemId: roundItem.id,
      quantity: 1,
      reason: "",
      companyId: ids.company,
      userId: ids.user,
      isAdmin: false,
    });
    expect(cancelled.success, JSON.stringify(cancelled)).toBe(true);
    const after = await prisma().orderItem.findUniqueOrThrow({
      where: { id: roundItem.orderItemId },
    });
    expect(after.netTotal.toNumber()).toBe(29.5);
    expect(after.total.toNumber()).toBe(29.5);
  });

  test("una línea igual en una ronda posterior crea su propio OrderItem con el precio de ese momento", async () => {
    const line = {
      productId: ids.lemonade,
      quantity: 1,
      modifiers: [{ modifierId: ids.sauces, optionId: ids.ice, quantity: 1 }],
    };
    const first = randomUUID();
    const second = randomUUID();
    await submitOrderRound({
      companyId: ids.company,
      userId: ids.user,
      tableId: ids.table,
      roundId: first,
      items: [line],
    });
    await prisma().modifierOption.update({
      where: { id: ids.ice },
      data: { cost: 1.5 },
    });
    try {
      const sent = await submitOrderRound({
        companyId: ids.company,
        userId: ids.user,
        tableId: ids.table,
        roundId: second,
        items: [line],
      });
      expect(sent.success, JSON.stringify(sent)).toBe(true);
    } finally {
      await prisma().modifierOption.update({
        where: { id: ids.ice },
        data: { cost: 0.5 },
      });
    }

    const items = await prisma().orderRoundItem.findMany({
      where: { orderRoundId: { in: [first, second] } },
      include: { orderItem: true },
      orderBy: { createdAt: "asc" },
    });
    expect(items).toHaveLength(2);
    expect(items[0].orderItemId).not.toBe(items[1].orderItemId);
    expect(items.map((item) => item.orderItem.productPrice.toNumber())).toEqual(
      [8.5, 9.5],
    );
    expect(items[0].orderItem.modifiersKey).toBe(
      items[1].orderItem.modifiersKey,
    );
  });

  test("una opción desactivada rechaza la ronda, no escribe nada y deja el borrador igual [P18]", async () => {
    await prisma().modifier.update({
      where: { id: ids.aji },
      data: { active: false },
    });
    try {
      const session = await prisma().tableSession.findUniqueOrThrow({
        where: { id: ids.session },
      });
      const saved = await updateTableDraft({
        companyId: ids.company,
        userId: ids.user,
        sessionId: ids.session,
        revision: session.draftRevision,
        operation: "save",
        items: [{ productId: ids.service, quantity: 1 }],
      });
      expect(saved.success, JSON.stringify(saved)).toBe(true);
      const before = await prisma().tableSession.findUniqueOrThrow({
        where: { id: ids.session },
      });
      const rounds = await prisma().orderRound.count({
        where: { orderId: ids.order },
      });

      const result = await submitOrderRound({
        companyId: ids.company,
        userId: ids.user,
        sessionId: ids.session,
        draftRevision: before.draftRevision,
        roundId: randomUUID(),
        items: [
          { productId: ids.service, quantity: 1 },
          {
            productId: ids.burger,
            quantity: 1,
            modifiers: [{ modifierId: ids.aji, quantity: 1 }],
          },
        ],
      });

      expect(result).toMatchObject({
        success: false,
        type: "LineRejected",
        lineIndex: 1,
        message: "El modificador «Ají» ya no está disponible. Edita la línea",
      });
      expect(
        await prisma().orderRound.count({ where: { orderId: ids.order } }),
      ).toBe(rounds);
      const after = await prisma().tableSession.findUniqueOrThrow({
        where: { id: ids.session },
      });
      expect(after.draftRevision).toBe(before.draftRevision);
      expect(after.draft).toEqual(before.draft);
    } finally {
      await prisma().modifier.update({
        where: { id: ids.aji },
        data: { active: true },
      });
    }
  });

  test("una ronda con un modificador de otra empresa se rechaza", async () => {
    const rounds = await prisma().orderRound.count({
      where: { orderId: ids.order },
    });
    const result = await submitOrderRound({
      companyId: ids.company,
      userId: ids.user,
      tableId: ids.table,
      roundId: randomUUID(),
      items: [
        {
          productId: ids.burger,
          quantity: 1,
          modifiers: [{ modifierId: ids.otherModifier, quantity: 1 }],
        },
      ],
    });
    expect(result).toMatchObject({
      success: false,
      type: "LineRejected",
      lineIndex: 0,
    });
    expect(
      await prisma().orderRound.count({ where: { orderId: ids.order } }),
    ).toBe(rounds);
  });

  test("un borrador viejo sin modifiers se lee y se envía; uno nuevo guarda precio y copia [P13]", async () => {
    const draftBase = {
      companyId: ids.company,
      userId: ids.user,
      sessionId: ids.session,
    };
    const current = await prisma().tableSession.update({
      where: { id: ids.session },
      data: {
        draft: [
          {
            productId: ids.service,
            productName: "Cubierto",
            productPrice: 2,
            quantity: 1,
            notes: "",
          },
        ],
        draftRevision: { increment: 1 },
      },
    });
    const read = await updateTableDraft({
      ...draftBase,
      revision: current.draftRevision,
      operation: "read",
    });
    expect(read.success, JSON.stringify(read)).toBe(true);
    const sent = await submitOrderRound({
      ...draftBase,
      draftRevision: current.draftRevision,
      roundId: randomUUID(),
      items: read.success ? read.data.items ?? [] : [],
    });
    expect(sent.success, JSON.stringify(sent)).toBe(true);

    const fresh = await prisma().tableSession.findUniqueOrThrow({
      where: { id: ids.session },
    });
    const saved = await updateTableDraft({
      ...draftBase,
      revision: fresh.draftRevision,
      operation: "save",
      items: [
        {
          productId: ids.burger,
          quantity: 1,
          modifiers: [{ modifierId: ids.cheese, quantity: 1 }],
        },
      ],
    });
    expect(saved.success, JSON.stringify(saved)).toBe(true);
    const stored = (
      await prisma().tableSession.findUniqueOrThrow({
        where: { id: ids.session },
      })
    ).draft as Array<Record<string, unknown>>;
    expect(stored).toEqual([
      expect.objectContaining({
        productPrice: 29.5,
        modifiersKey: `${ids.cheeseOption}:1`,
        selections: [{ modifierId: ids.cheese, quantity: 1 }],
      }),
    ]);
    await prisma().tableSession.update({
      where: { id: ids.session },
      data: { draft: [], draftRevision: { increment: 1 } },
    });
  });
});
