import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, test, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import prisma from "@/lib/prisma";
import { find as findOrder } from "@/order/db_repository";
import { buildDocumentLines } from "@/document/document-lines";
import { kitchenTicketPrintStrategy } from "@/kitchen/print-strategy";
import { kitchenTicketLines } from "@/printing/create-kitchen-ticket-content";
import {
  buildPreBillCommands,
  preBillPrintStrategy,
} from "@/table/print-strategy";

const suffix = randomUUID();
const ids = {
  company: randomUUID(),
  user: randomUUID(),
  zone: randomUUID(),
  table: randomUUID(),
  session: randomUUID(),
  order: randomUUID(),
  kitchen: randomUUID(),
  burger: randomUUID(),
  lemonade: randomUUID(),
  lomo: randomUUID(),
  round1: randomUUID(),
  round2: randomUUID(),
  ticket1: randomUUID(),
  ticket2: randomUUID(),
  burgerItem: randomUUID(),
  lemonade1: randomUUID(),
  lemonade2: randomUUID(),
  lomo1: randomUUID(),
  lomo2: randomUUID(),
};
const db = () => prisma();

const item = (
  id: string,
  productId: string,
  productPrice: number,
  createdAt: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  orderId: ids.order,
  productId,
  quantity: 1,
  productPrice,
  basePrice: productPrice,
  discountAmount: 0,
  netTotal: productPrice,
  total: productPrice,
  createdAt: new Date(createdAt),
  ...extra,
});

beforeAll(async () => {
  await db().company.create({ data: { id: ids.company, address: "QA" } });
  await db().user.create({
    data: {
      id: ids.user,
      companyId: ids.company,
      email: `doc-mod-${suffix}@example.test`,
      password: "test",
      name: "Ana",
      role: "WAITER",
    },
  });
  await db().zone.create({
    data: { id: ids.zone, companyId: ids.company, name: "Salón" },
  });
  await db().table.create({
    data: { id: ids.table, companyId: ids.company, zoneId: ids.zone, number: 7 },
  });
  await db().tableSession.create({
    data: {
      id: ids.session,
      companyId: ids.company,
      tableId: ids.table,
      waiterId: ids.user,
    },
  });
  await db().order.create({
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
  await db().kitchen.create({
    data: { id: ids.kitchen, companyId: ids.company, name: "Cocina" },
  });
  await db().product.createMany({
    data: [
      ["burger", "Hamburguesa clásica", 25, "SINGLE_PRODUCT"],
      ["lemonade", "Limonada", 5, "SINGLE_PRODUCT"],
      ["lomo", "Lomo", 30, "DISH"],
    ].map(([key, name, price, productType]) => ({
      id: ids[key as "burger"],
      companyId: ids.company,
      name: name as string,
      description: "",
      price: price as number,
      productType: productType as "DISH",
      kitchenId: ids.kitchen,
    })),
  });
  await db().orderItem.createMany({
    data: [
      item(ids.burgerItem, ids.burger, 28, "2026-12-20T10:00:00Z", {
        modifiersKey: "k1",
        notes: "sin cebolla",
      }),
      item(ids.lemonade1, ids.lemonade, 5, "2026-12-20T10:00:01Z"),
      item(ids.lemonade2, ids.lemonade, 5, "2026-12-20T10:30:00Z"),
      item(ids.lomo1, ids.lomo, 30, "2026-12-20T10:00:02Z"),
      item(ids.lomo2, ids.lomo, 30, "2026-12-20T10:30:01Z"),
    ],
  });
  await db().orderItemModifier.createMany({
    data: [
      {
        orderItemId: ids.burgerItem,
        companyId: ids.company,
        modifierName: "Punto de cocción",
        optionName: "Jugoso",
        cost: 0,
        sortOrder: 0,
      },
      {
        orderItemId: ids.burgerItem,
        companyId: ids.company,
        modifierName: "Extra queso",
        optionName: null,
        quantity: 2,
        cost: 1.5,
        sortOrder: 1,
      },
    ],
  });
  await db().orderRound.createMany({
    data: [
      { id: ids.round1, number: 1 },
      { id: ids.round2, number: 2 },
    ].map((round) => ({
      ...round,
      orderId: ids.order,
      responsibleUserId: ids.user,
      requestHash: randomUUID(),
    })),
  });
  await db().kitchenTicket.createMany({
    data: [
      { id: ids.ticket1, orderRoundId: ids.round1, kitchenId: ids.kitchen },
      { id: ids.ticket2, orderRoundId: ids.round2, kitchenId: ids.kitchen },
    ],
  });
  await db().orderRoundItem.createMany({
    data: [
      [ids.round1, ids.burgerItem, ids.burger, "Hamburguesa clásica", "sin cebolla"],
      [ids.round1, ids.lemonade1, ids.lemonade, "Limonada", null],
      [ids.round2, ids.lemonade2, ids.lemonade, "Limonada", "poco hielo"],
    ].map(([orderRoundId, orderItemId, productId, productName, notes]) => ({
      orderRoundId: orderRoundId as string,
      orderItemId: orderItemId as string,
      productId: productId as string,
      productName: productName as string,
      quantity: 1,
      notes: notes as string | null,
      kitchenId: ids.kitchen,
    })),
  });
});


describe("documentos, precuenta y comanda con modificadores (Postgres real)", () => {
  test("el pedido leído da un ítem por grupo, con sublíneas, y los platos no se agrupan", async () => {
    const found = await findOrder(ids.order, ids.company);
    expect(found.success).toBe(true);
    if (!found.success) return;
    const lines = buildDocumentLines(found.data);
    expect(lines.filter((l) => l.productId === ids.lemonade)).toHaveLength(1);
    expect(lines.find((l) => l.productId === ids.lemonade)).toMatchObject({
      quantity: 2,
      total: 10,
    });
    expect(lines.filter((l) => l.productId === ids.lomo)).toHaveLength(2);
    const burger = lines.find((l) => l.productId === ids.burger)!;
    expect(burger.modifiers.map((m) => m.text)).toEqual([
      "Punto de cocción: Jugoso",
      "Extra queso ×2",
    ]);
    expect(burger.modifiers[1].cost).toMatch(/\+ S\/\s3\.00/);
  });

  test("la precuenta lee lo mismo que el ticket", async () => {
    const snapshot = await preBillPrintStrategy.buildSnapshot(
      db() as never,
      ids.company,
      ids.session,
    );
    expect(snapshot.items.filter((i) => i.name === "Limonada")).toEqual([
      expect.objectContaining({ quantity: 2, unitPrice: 5, netTotal: 10 }),
    ]);
    expect(snapshot.items.filter((i) => i.name === "Lomo")).toHaveLength(2);
    const text = buildPreBillCommands(snapshot, 48)
      .map((c) => (c.type === "text" ? c.value : ""))
      .join("\n");
    expect(text).toContain("· Punto de cocción: Jugoso");
    expect(text).toMatch(/· Extra queso ×2\s+\+ S\/ 3\.00/);
  });

  test("cada comanda conserva su línea, sus modificadores sin costos y su nota", async () => {
    const first = await kitchenTicketPrintStrategy.buildSnapshot(
      db() as never,
      ids.company,
      ids.ticket1,
    );
    const lines = kitchenTicketLines({
      ...first,
      createdAt: new Date(first.createdAt),
    }).map((l) => (l === "rule" ? "---" : l.text));
    expect(lines).toEqual(
      expect.arrayContaining([
        "1 x Hamburguesa clásica",
        "  · Punto de cocción: Jugoso",
        "  · Extra queso ×2",
        "  Obs: sin cebolla",
        "1 x Limonada",
      ]),
    );
    expect(lines.join("\n")).not.toMatch(/S\/|\+ \d/);

    const second = await kitchenTicketPrintStrategy.buildSnapshot(
      db() as never,
      ids.company,
      ids.ticket2,
    );
    expect(second.items).toEqual([
      expect.objectContaining({
        productName: "Limonada",
        quantity: 1,
        notes: "poco hielo",
        modifiers: [],
      }),
    ]);
  });

  test("una comanda vieja, sin copias de modificadores, se reimprime igual", async () => {
    const reprint = await kitchenTicketPrintStrategy.buildSnapshot(
      db() as never,
      ids.company,
      ids.ticket2,
      { isReprint: true },
    );
    const lines = kitchenTicketLines({
      ...reprint,
      createdAt: new Date(reprint.createdAt),
    }).map((l) => (l === "rule" ? "---" : l.text));
    expect(lines).toContain("1 x Limonada");
    expect(lines).toContain("  Obs: poco hielo");
    expect(lines.join("\n")).not.toContain("·");
  });
});
