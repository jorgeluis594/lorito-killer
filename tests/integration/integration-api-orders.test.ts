import { randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { collectibleState } from "@/order/collectible";
import { POST as createRoute } from "@/app/api/integrations/v1/orders/route";
import { PUT as replaceRoute } from "@/app/api/integrations/v1/orders/[externalRef]/lines/route";

// Todos los datos son ficticios: productos y modificadores genéricos.
const db = () => prisma();
const TOKEN = "token-de-prueba-t3";
const suffix = randomUUID().slice(0, 8);
const ids = {
  company: randomUUID(),
  other: randomUUID(),
  user: randomUUID(),
  cashier: randomUUID(),
  shift: randomUUID(),
  customer: randomUUID(),
  burger: randomUUID(),
  juice: randomUUID(),
  fabric: randomUUID(),
  foreign: randomUUID(),
  modCook: randomUUID(),
  optCookRare: randomUUID(),
  optCookDone: randomUUID(),
  modCheese: randomUUID(),
  optCheese: randomUUID(),
  modNoFries: randomUUID(),
  optNoFries: randomUUID(),
  modOld: randomUUID(),
  optOld: randomUUID(),
};
const ref = (name: string) => `${name}-${suffix}`;
const refs = {
  cook: ref("mod-coccion"),
  rare: ref("coc-jugoso"),
  done: ref("coc-bien"),
  cheese: ref("mod-queso"),
  noFries: ref("mod-sin-papas"),
  old: ref("mod-viejo"),
};

const orderRefs: string[] = [];
const newOrderRef = (label = "ped") => {
  const r = `${label}-${randomUUID().slice(0, 8)}`;
  orderRefs.push(r);
  return r;
};

const call = async (
  handler: "post" | "put",
  externalRef: string | null,
  body: unknown,
  headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` },
) => {
  const request = new Request("https://erp.test/api/integrations/v1/orders", {
    method: handler === "post" ? "POST" : "PUT",
    headers,
    body: JSON.stringify(body),
  });
  const response =
    handler === "post"
      ? await createRoute(request)
      : await replaceRoute(request, {
          params: Promise.resolve({ externalRef: externalRef! }),
        });
  return { status: response.status, body: (await response.json()) as any };
};
const post = (body: unknown) => call("post", null, body);
const put = (externalRef: string, body: unknown) =>
  call("put", externalRef, body);

const line = (over: Record<string, unknown> = {}) => ({
  referenciaExterna: `lin-${randomUUID().slice(0, 8)}`,
  productoId: ids.burger,
  cantidad: 1,
  precioUnitario: "25.00",
  ...over,
});
const cook = (option: "rare" | "done") => ({
  modificadorReferencia: refs.cook,
  opcionReferencia: refs[option],
  cantidad: 1,
});
const orderBody = (over: Record<string, unknown> = {}) => ({
  referenciaExterna: newOrderRef(),
  total: "25.00",
  lineas: [line()],
  ...over,
});
const revision = (n: number, over: Record<string, unknown> = {}) => ({
  revisionReferencia: `rev-${n}`,
  revisionNumero: n,
  total: "25.00",
  lineas: [line()],
  ...over,
});

const dbOrder = (externalRef: string) =>
  db().order.findFirst({
    where: { companyId: ids.company, externalRef },
    include: { orderItems: { include: { modifiers: true } }, payments: true },
  });

beforeAll(async () => {
  vi.stubEnv("INTEGRATION_API_TOKEN", TOKEN);
  vi.stubEnv("INTEGRATION_COMPANY_ID", ids.company);
  await db().company.createMany({
    data: [
      { id: ids.company, address: "QA" },
      { id: ids.other, address: "QA" },
    ],
  });
  await db().user.createMany({
    data: [
      {
        id: ids.user,
        companyId: ids.company,
        email: `v-${suffix}@example.test`,
        password: "x",
        name: "Vendedor",
        role: "SELLER",
      },
      {
        id: ids.cashier,
        companyId: ids.company,
        email: `c-${suffix}@example.test`,
        password: "x",
        name: "Cajera",
        role: "CASHIER",
      },
    ],
  });
  await db().cashShift.create({
    data: {
      id: ids.shift,
      userId: ids.cashier,
      companyId: ids.company,
      initialAmount: 0,
      status: "OPEN",
      openedAt: new Date(),
    },
  });
  await db().customer.create({
    data: {
      id: ids.customer,
      companyId: ids.company,
      legalName: "Cliente de prueba",
    },
  });
  await db().product.createMany({
    data: [
      {
        id: ids.burger,
        companyId: ids.company,
        name: "Hamburguesa",
        description: "",
        price: 25,
        unitType: "UNIT",
      },
      {
        id: ids.juice,
        companyId: ids.company,
        name: "Jugo por peso",
        description: "",
        price: 10,
        unitType: "KG",
      },
      {
        id: ids.fabric,
        companyId: ids.company,
        name: "Servicio oculto",
        description: "",
        price: 33,
        hidden: true,
      },
      {
        id: ids.foreign,
        companyId: ids.other,
        name: "Ajeno",
        description: "",
        price: 1,
      },
    ],
  });
  await db().modifier.createMany({
    data: [
      {
        id: ids.modCook,
        companyId: ids.company,
        name: "Punto",
        externalRef: refs.cook,
        minSelect: 1,
        maxSelect: 1,
      },
      {
        id: ids.modCheese,
        companyId: ids.company,
        name: "Extra queso",
        externalRef: refs.cheese,
      },
      {
        id: ids.modNoFries,
        companyId: ids.company,
        name: "Sin papas",
        externalRef: refs.noFries,
      },
      {
        id: ids.modOld,
        companyId: ids.company,
        name: "Viejo",
        externalRef: refs.old,
      },
    ],
  });
  await db().modifierOption.createMany({
    data: [
      {
        id: ids.optCookRare,
        companyId: ids.company,
        modifierId: ids.modCook,
        name: "Jugoso",
        cost: 0,
        externalRef: refs.rare,
      },
      {
        id: ids.optCookDone,
        companyId: ids.company,
        modifierId: ids.modCook,
        name: "Bien cocido",
        cost: 0,
        externalRef: refs.done,
      },
      {
        id: ids.optCheese,
        companyId: ids.company,
        modifierId: ids.modCheese,
        name: "Extra queso",
        cost: 3,
        implicit: true,
      },
      {
        id: ids.optNoFries,
        companyId: ids.company,
        modifierId: ids.modNoFries,
        name: "Sin papas",
        cost: -2,
        implicit: true,
      },
      {
        id: ids.optOld,
        companyId: ids.company,
        modifierId: ids.modOld,
        name: "Viejo",
        cost: 1,
        implicit: true,
      },
    ],
  });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  const orders = await db().order.findMany({
    where: { companyId: { in: [ids.company, ids.other] } },
    select: { id: true },
  });
  const orderIds = orders.map((o) => o.id);
  await db().document.deleteMany({ where: { orderId: { in: orderIds } } });
  await db().payment.deleteMany({ where: { orderId: { in: orderIds } } });
  await db().order.deleteMany({ where: { id: { in: orderIds } } });
  await db().cashShift.deleteMany({ where: { id: ids.shift } });
  await db().company.deleteMany({
    where: { id: { in: [ids.company, ids.other] } },
  });
});

describe("POST /orders (crear)", () => {
  test("dos líneas del mismo producto con opciones distintas quedan como dos OrderItem PROVIDED con sus copias", async () => {
    const body = orderBody({
      clienteId: ids.customer,
      vendedorId: ids.user,
      total: "84.00",
      lineas: [
        line({
          referenciaExterna: "lin-1",
          cantidad: 2,
          precioUnitario: "29.50",
          notas: "sin cebolla",
          modificadores: [cook("done"), { modificadorReferencia: refs.cheese }],
        }),
        line({
          referenciaExterna: "lin-2",
          cantidad: 1,
          precioUnitario: "25.00",
          modificadores: [cook("rare")],
        }),
      ],
    });
    const res = await post(body);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      reutilizado: false,
      total: "84.00",
      estado: "PENDING",
      estadoPago: "PENDING",
    });
    expect(res.body).not.toHaveProperty("revisionAplicada");
    expect(res.body.lineas.map((l: any) => l.referenciaExterna)).toEqual([
      "lin-1",
      "lin-2",
    ]);
    expect(res.body.lineas[0]).toMatchObject({
      cantidad: 2,
      precioUnitario: "29.50",
      subtotal: "59.00",
      notas: "sin cebolla",
    });
    expect(res.body.lineas[0].modificadores).toEqual([
      {
        modificador: "Punto",
        modificadorReferencia: refs.cook,
        opcion: "Bien cocido",
        opcionReferencia: refs.done,
        cantidad: 1,
        costo: "0.00",
      },
      {
        modificador: "Extra queso",
        modificadorReferencia: refs.cheese,
        opcion: null,
        opcionReferencia: null,
        cantidad: 1,
        costo: "3.00",
      },
    ]);

    const order = await dbOrder(body.referenciaExterna);
    expect(order).toMatchObject({
      orderType: "RETAIL",
      status: "PENDING",
      paymentStatus: "PENDING",
      cashShiftId: null,
      customerId: ids.customer,
      sellerId: ids.user,
      revisedAt: null,
      clientRevision: null,
    });
    expect(order!.total.toString()).toBe("84");
    expect(order!.payments).toHaveLength(0);
    expect(order!.orderItems).toHaveLength(2);
    const first = order!.orderItems.find((i) => i.externalRef === "lin-1")!;
    const second = order!.orderItems.find((i) => i.externalRef === "lin-2")!;
    expect(first).toMatchObject({
      priceSource: "PROVIDED",
      basePrice: null,
      notes: "sin cebolla",
    });
    expect(first.productPrice.toString()).toBe("29.5");
    expect(first.discountAmount.toString()).toBe("0");
    expect(first.modifiers).toHaveLength(2);
    expect(second.modifiers).toHaveLength(1);
    expect(first.modifiersKey).not.toBe(second.modifiersKey);
    expect(first.modifiers[0].companyId).toBe(ids.company);
  });

  test("el mismo POST repetido responde 200 reutilizado sin crear nada ni comparar el cuerpo", async () => {
    const body = orderBody();
    expect((await post(body)).status).toBe(201);
    const again = await post({
      ...body,
      total: "1.00",
      lineas: [line({ precioUnitario: "1.00" })],
    });
    expect(again.status).toBe(200);
    expect(again.body.reutilizado).toBe(true);
    expect(again.body.total).toBe("25.00");
    expect(again.body.lineas[0].referenciaExterna).toBe(
      body.lineas[0].referenciaExterna,
    );
    expect((await dbOrder(body.referenciaExterna))!.orderItems).toHaveLength(1);
  });

  test("dos POST simultáneos con la misma referencia: uno crea (201) y el otro reutiliza (200), con un solo pedido", async () => {
    const body = orderBody();
    const results = await Promise.all([post(body), post(body), post(body)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(results.filter((r) => r.body.reutilizado === false)).toHaveLength(1);
    expect(
      await db().order.count({
        where: { companyId: ids.company, externalRef: body.referenciaExterna },
      }),
    ).toBe(1);
  });

  test("un campo desconocido se ignora y las líneas salen en el orden del cuerpo", async () => {
    const lines = ["z", "a", "m"].map((r) =>
      line({ referenciaExterna: `lin-${r}`, campoNuevo: true }),
    );
    const res = await post({
      ...orderBody({ total: "75.00", lineas: lines }),
      otroCampo: { x: 1 },
    });
    expect(res.status).toBe(201);
    expect(res.body.lineas.map((l: any) => l.referenciaExterna)).toEqual([
      "lin-z",
      "lin-a",
      "lin-m",
    ]);
  });

  test("un precioUnitario negativo responde 422 PRECIO_INVALIDO y una cantidad 0, 422 CANTIDAD_INVALIDA, sin crear nada", async () => {
    const price = orderBody({
      total: "-5.00".slice(1),
      lineas: [line({ precioUnitario: "-5.00" })],
    });
    const r1 = await post(price);
    expect(r1.status).toBe(422);
    expect(r1.body.error).toMatchObject({ codigo: "PRECIO_INVALIDO" });
    expect(r1.body.error.detalle[0].campo).toBe("lineas[0].precioUnitario");

    const qty = orderBody({ lineas: [line({ cantidad: 0 })] });
    const r2 = await post(qty);
    expect(r2.status).toBe(422);
    expect(r2.body.error.codigo).toBe("CANTIDAD_INVALIDA");

    const decimal = await post(
      orderBody({ lineas: [line({ cantidad: 1.5 })] }),
    );
    expect(decimal.body.error.codigo).toBe("CANTIDAD_INVALIDA");
    expect(await dbOrder(price.referenciaExterna)).toBeNull();
    expect(await dbOrder(qty.referenciaExterna)).toBeNull();
  });

  test("un producto por peso admite cantidad decimal y el total es la suma de subtotales redondeados", async () => {
    // 0.333 × 10.00 = 3.33; 0.1005 × 10.00 = 1.005 → 1.01 (mitad hacia arriba)
    const body = orderBody({
      total: "4.34",
      lineas: [
        line({
          productoId: ids.juice,
          cantidad: 0.333,
          precioUnitario: "10.00",
        }),
        line({
          productoId: ids.juice,
          cantidad: 0.1005,
          precioUnitario: "10.00",
        }),
      ],
    });
    const res = await post(body);
    expect(res.status).toBe(201);
    expect(res.body.lineas.map((l: any) => l.subtotal)).toEqual([
      "3.33",
      "1.01",
    ]);
    expect(res.body.total).toBe("4.34");
    const exact = orderBody({ total: "4.335", lineas: body.lineas });
    expect((await post(exact)).status).toBe(400);
  });

  test("un total que no cuadra responde 422 TOTAL_NO_COINCIDE y no cambia nada", async () => {
    const body = orderBody({ total: "24.99" });
    const res = await post(body);
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ codigo: "TOTAL_NO_COINCIDE" });
    expect(await dbOrder(body.referenciaExterna)).toBeNull();
  });

  test("un total negativo responde 400 SOLICITUD_INVALIDA", async () => {
    const res = await post(orderBody({ total: "-25.00" }));
    expect(res.status).toBe(400);
    expect(res.body.error.codigo).toBe("SOLICITUD_INVALIDA");
    expect(res.body.error.detalle[0].campo).toBe("total");
  });

  test("un total 0.00 se crea (línea de precio 0.00)", async () => {
    const res = await post(
      orderBody({ total: "0.00", lineas: [line({ precioUnitario: "0.00" })] }),
    );
    expect(res.status).toBe(201);
    expect(res.body.total).toBe("0.00");
  });

  test("una referenciaExterna de línea repetida responde 400 SOLICITUD_INVALIDA sin tocar la base", async () => {
    const body = orderBody({
      total: "50.00",
      lineas: [
        line({ referenciaExterna: "dup" }),
        line({ referenciaExterna: "dup" }),
      ],
    });
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(res.body.error.codigo).toBe("SOLICITUD_INVALIDA");
    expect(res.body.error.detalle[0].campo).toBe("lineas[1].referenciaExterna");
    expect(await dbOrder(body.referenciaExterna)).toBeNull();
  });

  test("producto, cliente o vendedor inexistentes o de otra empresa responden 404 y no se crea nada", async () => {
    for (const [over, campo] of [
      [{ lineas: [line({ productoId: ids.foreign })] }, "lineas[0].productoId"],
      [
        { lineas: [line({ productoId: randomUUID() })] },
        "lineas[0].productoId",
      ],
      [{ clienteId: randomUUID() }, "clienteId"],
      [{ vendedorId: ids.cashier.replace(/.$/, "0") }, "vendedorId"],
    ] as const) {
      const body = orderBody(over);
      const res = await post(body);
      expect(res.status).toBe(404);
      expect(res.body.error.detalle[0].campo).toBe(campo);
      expect(await dbOrder(body.referenciaExterna)).toBeNull();
    }
  });

  test("las elecciones inválidas se informan todas juntas y no crean nada", async () => {
    const body = orderBody({
      lineas: [
        line({
          modificadores: [
            { modificadorReferencia: "no-existe" },
            { modificadorReferencia: refs.cook },
            { modificadorReferencia: refs.cheese, opcionReferencia: "x" },
          ],
        }),
      ],
    });
    const res = await post(body);
    expect(res.status).toBe(422);
    expect(res.body.error.detalle.map((d: any) => d.campo)).toEqual([
      "lineas[0].modificadores[0].modificadorReferencia",
      "lineas[0].modificadores[1].opcionReferencia",
      "lineas[0].modificadores[2].opcionReferencia",
    ]);
    expect(await dbOrder(body.referenciaExterna)).toBeNull();
  });

  test("sin token responde 401 y con la empresa de otro, 403", async () => {
    expect((await call("post", null, orderBody(), {})).status).toBe(401);
    const res = await post({ ...orderBody(), companyId: ids.other });
    expect(res.status).toBe(403);
  });
});

describe("PUT /orders/{ref}/lines (reemplazar)", () => {
  const seed = async (over: Record<string, unknown> = {}) => {
    const body = orderBody({
      total: "133.00",
      lineas: [
        line({
          referenciaExterna: "lin-1",
          cantidad: 2,
          precioUnitario: "29.50",
          modificadores: [cook("done"), { modificadorReferencia: refs.cheese }],
        }),
        line({
          referenciaExterna: "lin-2",
          precioUnitario: "25.00",
          modificadores: [cook("rare")],
        }),
        line({ referenciaExterna: "lin-3", precioUnitario: "49.00" }),
      ],
      ...over,
    });
    expect((await post(body)).status).toBe(201);
    return body;
  };

  test("la revisión 2 actualiza, agrega y elimina líneas, guarda revisedAt y responde revisionAplicada; repetida responde 200 reutilizado y la 1 después, 409 REVISION_OBSOLETA", async () => {
    const created = await seed();
    const before = (await dbOrder(created.referenciaExterna))!;
    const lin3Id = before.orderItems.find((i) => i.externalRef === "lin-3")!.id;

    const rev2 = revision(2, {
      total: "137.50",
      lineas: [
        line({
          referenciaExterna: "lin-1",
          cantidad: 3,
          precioUnitario: "29.50",
          modificadores: [cook("done"), { modificadorReferencia: refs.cheese }],
        }),
        line({ referenciaExterna: "lin-3", precioUnitario: "49.00" }),
        line({
          referenciaExterna: "lin-4",
          precioUnitario: "0.00",
          modificadores: [cook("rare")],
        }),
      ],
    });
    rev2.total = "137.50";
    const res = await put(created.referenciaExterna, rev2);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      reutilizado: false,
      revisionAplicada: 2,
      total: "137.50",
    });
    expect(res.body.lineas.map((l: any) => l.referenciaExterna)).toEqual([
      "lin-1",
      "lin-3",
      "lin-4",
    ]);
    expect(res.body.lineas[0]).toMatchObject({
      cantidad: 3,
      subtotal: "88.50",
    });

    const after = (await dbOrder(created.referenciaExterna))!;
    expect(after.total.toString()).toBe("137.5");
    expect(after.netTotal.toString()).toBe("137.5");
    expect(after).toMatchObject({
      clientRevision: 2,
      clientRevisionRef: "rev-2",
      paymentStatus: "PENDING",
    });
    expect(after.revisedAt).toBeInstanceOf(Date);
    expect(after.orderItems.map((i) => i.externalRef).sort()).toEqual([
      "lin-1",
      "lin-3",
      "lin-4",
    ]);
    expect(after.orderItems.find((i) => i.externalRef === "lin-3")!.id).toBe(
      lin3Id,
    );
    expect(
      after.orderItems.find((i) => i.externalRef === "lin-1")!.modifiers,
    ).toHaveLength(2);
    expect(
      after.orderItems.find((i) => i.externalRef === "lin-4")!.modifiers,
    ).toHaveLength(1);
    expect(await db().orderItem.count({ where: { orderId: after.id } })).toBe(
      3,
    );

    const replay = await put(created.referenciaExterna, rev2);
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({
      reutilizado: true,
      revisionAplicada: 2,
      total: "137.50",
    });

    const stale = await put(created.referenciaExterna, revision(1));
    expect(stale.status).toBe(409);
    expect(stale.body.error.codigo).toBe("REVISION_OBSOLETA");
    expect((await dbOrder(created.referenciaExterna))!.clientRevision).toBe(2);
  });

  test("una elección distinta rehace las copias de la línea y una igual conserva las existentes", async () => {
    const created = await seed();
    const before = (await dbOrder(created.referenciaExterna))!;
    const keptCopies = before.orderItems
      .find((i) => i.externalRef === "lin-1")!
      .modifiers.map((m) => m.id)
      .sort();

    await put(
      created.referenciaExterna,
      revision(2, {
        total: "133.00",
        lineas: [
          line({
            referenciaExterna: "lin-1",
            cantidad: 2,
            precioUnitario: "29.50",
            modificadores: [
              cook("done"),
              { modificadorReferencia: refs.cheese },
            ],
          }),
          line({
            referenciaExterna: "lin-2",
            precioUnitario: "25.00",
            modificadores: [
              cook("done"),
              { modificadorReferencia: refs.noFries },
            ],
          }),
          line({ referenciaExterna: "lin-3", precioUnitario: "49.00" }),
        ],
      }),
    );
    const after = (await dbOrder(created.referenciaExterna))!;
    expect(
      after.orderItems
        .find((i) => i.externalRef === "lin-1")!
        .modifiers.map((m) => m.id)
        .sort(),
    ).toEqual(keptCopies);
    const changed = after.orderItems.find((i) => i.externalRef === "lin-2")!;
    expect(changed.modifiers.map((m) => m.modifierName).sort()).toEqual([
      "Punto",
      "Sin papas",
    ]);
    expect(
      changed.modifiers
        .find((m) => m.modifierName === "Sin papas")!
        .cost.toString(),
    ).toBe("-2");
  });

  test("mismo total reescribe la fila Order (revisedAt y updatedAt) y la misma referencia con otro número es un conflicto", async () => {
    const created = await seed();
    const first = await put(
      created.referenciaExterna,
      revision(1, { total: "133.00", lineas: created.lineas }),
    );
    expect(first.status).toBe(200);
    const row1 = (await dbOrder(created.referenciaExterna))!;
    const second = await put(
      created.referenciaExterna,
      revision(2, { total: "133.00", lineas: created.lineas }),
    );
    expect(second.status).toBe(200);
    const row2 = (await dbOrder(created.referenciaExterna))!;
    expect(row2.revisedAt!.getTime()).toBeGreaterThan(
      row1.revisedAt!.getTime(),
    );
    expect(row2.updatedAt.getTime()).toBeGreaterThan(row1.updatedAt.getTime());

    const conflict = await put(
      created.referenciaExterna,
      revision(3, {
        revisionReferencia: "rev-2",
        total: "133.00",
        lineas: created.lineas,
      }),
    );
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.codigo).toBe("REVISION_EN_CONFLICTO");
  });

  test("un total que no cuadra responde 422 y no cambia nada (ni líneas ni revisión)", async () => {
    const created = await seed();
    const res = await put(
      created.referenciaExterna,
      revision(2, {
        total: "10.00",
        lineas: [line({ referenciaExterna: "otra" })],
      }),
    );
    expect(res.status).toBe(422);
    expect(res.body.error.codigo).toBe("TOTAL_NO_COINCIDE");
    const row = (await dbOrder(created.referenciaExterna))!;
    expect(row.total.toString()).toBe("133");
    expect(row.clientRevision).toBeNull();
    expect(row.revisedAt).toBeNull();
    expect(row.orderItems.map((i) => i.externalRef).sort()).toEqual([
      "lin-1",
      "lin-2",
      "lin-3",
    ]);
  });

  test("con S/ 400.00 pagados, una revisión a S/ 350.00 se acepta y otra a S/ 500.00 deja saldo 100.00", async () => {
    const created = await seed({
      total: "400.00",
      lineas: [
        line({ referenciaExterna: "u", cantidad: 1, precioUnitario: "400.00" }),
      ],
    });
    const order = (await dbOrder(created.referenciaExterna))!;
    await db().payment.create({
      data: {
        id: randomUUID(),
        cashShiftId: ids.shift,
        orderId: order.id,
        amount: 400,
        method: "CASH",
      },
    });

    const down = await put(
      created.referenciaExterna,
      revision(2, {
        total: "350.00",
        lineas: [line({ referenciaExterna: "u", precioUnitario: "350.00" })],
      }),
    );
    expect(down.status).toBe(200);
    const lower = (await dbOrder(created.referenciaExterna))!;
    expect(lower.paymentStatus).toBe("PENDING");
    const state = (row: typeof lower) =>
      collectibleState({
        total: row.total,
        paid: new Prisma.Decimal(400),
        hasDocument: false,
      });
    expect(state(lower)).toBe("overpaid");

    const up = await put(
      created.referenciaExterna,
      revision(3, {
        total: "500.00",
        lineas: [line({ referenciaExterna: "u", precioUnitario: "500.00" })],
      }),
    );
    expect(up.status).toBe(200);
    const higher = (await dbOrder(created.referenciaExterna))!;
    expect(state(higher)).toBe("partial");
    expect(higher.total.minus(400).toString()).toBe("100");
  });

  test("el reintento de la revisión aplicada responde 200 reutilizado aunque el pedido ya tenga comprobante; otra revisión nueva, 409 PEDIDO_CON_COMPROBANTE", async () => {
    const created = await seed();
    const rev2 = revision(2, { total: "133.00", lineas: created.lineas });
    expect((await put(created.referenciaExterna, rev2)).status).toBe(200);
    const order = (await dbOrder(created.referenciaExterna))!;
    await db().document.create({
      data: {
        orderId: order.id,
        companyId: ids.company,
        netTotal: 133,
        total: 133,
        documentType: "TICKET",
        series: "T001",
        number: 1,
        dateOfIssue: new Date(),
        status: "REGISTERED",
      },
    });

    const replay = await put(created.referenciaExterna, rev2);
    expect(replay.status).toBe(200);
    expect(replay.body.reutilizado).toBe(true);

    const next = await put(
      created.referenciaExterna,
      revision(3, { total: "133.00", lineas: created.lineas }),
    );
    expect(next.status).toBe(409);
    expect(next.body.error.codigo).toBe("PEDIDO_CON_COMPROBANTE");
  });

  test("el reintento de la revisión aplicada devuelve las líneas en el orden del cuerpo", async () => {
    const created = await seed();
    const rev2 = revision(2, {
      total: "133.00",
      lineas: [...created.lineas].reverse(),
    });
    expect((await put(created.referenciaExterna, rev2)).status).toBe(200);
    const replay = await put(created.referenciaExterna, rev2);
    expect(replay.body.reutilizado).toBe(true);
    expect(replay.body.lineas.map((l: any) => l.referenciaExterna)).toEqual([
      "lin-3",
      "lin-2",
      "lin-1",
    ]);
  });

  test("un modificador inactivo se acepta solo en una línea que ya lo tenía", async () => {
    const created = await seed({
      total: "24.00",
      lineas: [
        line({
          referenciaExterna: "con-viejo",
          precioUnitario: "24.00",
          modificadores: [{ modificadorReferencia: refs.old }],
        }),
      ],
    });
    await db().modifier.update({
      where: { id: ids.modOld },
      data: { active: false },
    });
    try {
      const kept = await put(
        created.referenciaExterna,
        revision(2, {
          total: "24.00",
          lineas: [
            line({
              referenciaExterna: "con-viejo",
              precioUnitario: "24.00",
              modificadores: [{ modificadorReferencia: refs.old }],
            }),
          ],
        }),
      );
      expect(kept.status).toBe(200);
      expect(kept.body.lineas[0].modificadores[0].modificador).toBe("Viejo");

      const fresh = await put(
        created.referenciaExterna,
        revision(3, {
          total: "48.00",
          lineas: [
            line({
              referenciaExterna: "con-viejo",
              precioUnitario: "24.00",
              modificadores: [{ modificadorReferencia: refs.old }],
            }),
            line({
              referenciaExterna: "nueva",
              precioUnitario: "24.00",
              modificadores: [{ modificadorReferencia: refs.old }],
            }),
          ],
        }),
      );
      expect(fresh.status).toBe(422);
      expect(fresh.body.error.codigo).toBe("MODIFICADOR_INACTIVO");
      expect(fresh.body.error.detalle[0].campo).toBe(
        "lineas[1].modificadores[0].modificadorReferencia",
      );
    } finally {
      await db().modifier.update({
        where: { id: ids.modOld },
        data: { active: true },
      });
    }
  });

  test("una referencia de línea repetida responde 400 y un pedido inexistente o de otra empresa, 404", async () => {
    const created = await seed();
    const dup = await put(
      created.referenciaExterna,
      revision(2, {
        total: "50.00",
        lineas: [
          line({ referenciaExterna: "d" }),
          line({ referenciaExterna: "d" }),
        ],
      }),
    );
    expect(dup.status).toBe(400);
    expect(
      (await dbOrder(created.referenciaExterna))!.clientRevision,
    ).toBeNull();

    expect((await put("no-existe", revision(1))).status).toBe(404);
    const foreignRef = newOrderRef("ajeno");
    await db().order.create({
      data: {
        id: randomUUID(),
        companyId: ids.other,
        externalRef: foreignRef,
        status: "PENDING",
        discountAmount: 0,
        netTotal: 25,
        total: 25,
      },
    });
    expect((await put(foreignRef, revision(1))).status).toBe(404);
  });

  test("dos revisiones simultáneas de números distintos se aplican en serie: gana la mayor y la menor queda obsoleta o aplicada antes", async () => {
    const created = await seed();
    const results = await Promise.all([
      put(
        created.referenciaExterna,
        revision(2, { total: "133.00", lineas: created.lineas }),
      ),
      put(
        created.referenciaExterna,
        revision(3, { total: "133.00", lineas: created.lineas }),
      ),
    ]);
    expect(results.every((r) => [200, 409].includes(r.status))).toBe(true);
    expect((await dbOrder(created.referenciaExterna))!.clientRevision).toBe(3);
  });
});

describe("carga máxima", () => {
  test("crear y revisar 100 líneas × 20 modificadores termina dentro del timeout de 15 s", async () => {
    const modifierIds = Array.from({ length: 20 }, () => randomUUID());
    const modRefs = modifierIds.map((_, i) => `bulk-${suffix}-${i}`);
    await db().modifier.createMany({
      data: modifierIds.map((id, i) => ({
        id,
        companyId: ids.company,
        name: `Bulk ${i}`,
        externalRef: modRefs[i],
      })),
    });
    await db().modifierOption.createMany({
      data: modifierIds.map((modifierId, i) => ({
        id: randomUUID(),
        companyId: ids.company,
        modifierId,
        name: `Bulk ${i}`,
        cost: 1,
        implicit: true,
      })),
    });
    let bulkRef = "";
    try {
      const lineas = Array.from({ length: 100 }, (_, i) =>
        line({
          referenciaExterna: `b-${i}`,
          precioUnitario: "10.00",
          modificadores: modRefs.map((r) => ({ modificadorReferencia: r })),
        }),
      );
      const body = orderBody({ total: "1000.00", lineas });
      bulkRef = body.referenciaExterna;

      const started = Date.now();
      const created = await post(body);
      const createdMs = Date.now() - started;
      expect(created.status).toBe(201);
      expect(created.body.lineas).toHaveLength(100);
      expect(created.body.lineas[99].modificadores).toHaveLength(20);

      const revisedAt = Date.now();
      const revised = await put(
        body.referenciaExterna,
        revision(2, {
          total: "1100.00",
          lineas: lineas.map((l, i) => ({
            ...l,
            precioUnitario: "11.00",
            modificadores:
              i % 2
                ? (l as any).modificadores.slice(0, 19)
                : (l as any).modificadores,
          })),
        }),
      );
      const revisedMs = Date.now() - revisedAt;
      expect(revised.status).toBe(200);
      expect(createdMs).toBeLessThan(15000);
      expect(revisedMs).toBeLessThan(15000);
      expect(
        await db().orderItemModifier.count({
          where: {
            orderItem: { order: { externalRef: body.referenciaExterna } },
          },
        }),
      ).toBe(50 * 20 + 50 * 19);
    } finally {
      const orderIds = (
        await db().order.findMany({
          where: { companyId: ids.company, externalRef: bulkRef },
          select: { id: true },
        })
      ).map((o) => o.id);
      await db().orderItemModifier.deleteMany({
        where: { orderItem: { orderId: { in: orderIds } } },
      });
      await db().orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
      await db().order.deleteMany({ where: { id: { in: orderIds } } });
      await db().modifierOption.deleteMany({
        where: { modifierId: { in: modifierIds } },
      });
      await db().modifier.deleteMany({ where: { id: { in: modifierIds } } });
    }
  });
});
