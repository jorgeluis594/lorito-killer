import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import prisma from "@/lib/prisma";

const authMock = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getSession: authMock.getSession }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/document/tax-dispatch-outbox", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/document/tax-dispatch-outbox")>()),
  enqueueDocumentTaxDispatch: vi.fn(),
}));

const session = vi.hoisted(() => ({
  user: {
    id: "u",
    name: "U",
    email: "u@x.test",
    companyId: "",
    role: "ADMIN",
    active: true,
  },
}));

vi.mock("@/authorization/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/authorization/server")>()),
  protectedRoute:
    (_guard: unknown, fn: (req: Request, user: unknown) => unknown) =>
    (req: Request) =>
      fn(req, session.user),
}));

import { GET } from "@/app/api/products/catalog/route";
import {
  getCatalogEntries,
  getCatalogTotal,
} from "@/product/groups/catalog-repository";
import { getMany } from "@/product/db_repository";
import type { CatalogEntry } from "@/product/groups/types";
import { create } from "@/order/actions";
import type { Order } from "@/order/types";
import {
  createFixture,
  type RestaurantFixture,
} from "./helpers/restaurant-fixture";

const db = () => prisma();
const companyId = randomUUID();
const otherCompanyId = randomUUID();
const categoryId = randomUUID();

const colorId = randomUUID();
const sizeId = randomUUID();
const colors = [
  { id: randomUUID(), name: "Rojo" },
  { id: randomUUID(), name: "Negro" },
];
const sizes = [
  { id: randomUUID(), name: "40" },
  { id: randomUUID(), name: "41" },
  { id: randomUUID(), name: "42" },
];
const options = [
  { id: colorId, name: "Color", values: colors },
  { id: sizeId, name: "Talla", values: sizes },
];

const groupId = randomUUID();
const hiddenGroupId = randomUUID();
const brokenGroupId = randomUUID();

const base = { unitType: "UNIT" as const, description: "" };
const looseNames = Array.from(
  { length: 10 },
  (_, i) => `Suelto ${String(i).padStart(2, "0")}`,
);

const keyOf = (entry: CatalogEntry) =>
  entry.kind === "group" ? entry.group.id : entry.product.id!;

const allKeys = async (limit: number, extra = {}) => {
  const keys: string[] = [];
  for (let page = 1; page < 50; page++) {
    const res = await getCatalogEntries({
      companyId,
      limit,
      pageNumber: page,
      ...extra,
    });
    if (!res.success) throw new Error(res.message);
    if (res.data.length === 0) break;
    keys.push(...res.data.map(keyOf));
  }
  return keys;
};

beforeAll(async () => {
  session.user.companyId = companyId;
  await db().company.createMany({
    data: [
      { id: companyId, address: "QA", name: `CAT-T2 ${randomUUID()}` },
      { id: otherCompanyId, address: "QA", name: `CAT-T2o ${randomUUID()}` },
    ],
  });
  await db().category.create({
    data: { id: categoryId, name: "Calzado", companyId },
  });

  // 10 productos sueltos, con 5 unidades cada uno.
  for (const [i, name] of looseNames.entries()) {
    await db().product.create({
      data: {
        companyId,
        name,
        price: 10 + i,
        stock: 5,
        sku: `S${i}`,
        ...base,
      },
    });
  }

  // Un producto con seis variantes: Rojo / 40 = 3 unidades, Negro / 42 = 0, el resto 1.
  await db().productGroup.create({
    data: { id: groupId, companyId, name: "Adidas F50 Club", options },
  });
  for (const [ci, color] of colors.entries()) {
    for (const [si, size] of sizes.entries()) {
      const stock = ci === 0 && si === 0 ? 3 : ci === 1 && si === 2 ? 0 : 1;
      await db().product.create({
        data: {
          companyId,
          name: `Adidas F50 Club - ${color.name} / ${size.name}`,
          price: 189 + ci * 10 + si,
          purchasePrice: 100,
          stock,
          sku: ci === 0 && si === 0 ? "F50R40" : null,
          groupId,
          variantKey: [color.id, size.id].sort().join("|"),
          categories: { connect: { id: categoryId } },
          ...base,
        },
      });
    }
  }

  // Un grupo con todas sus variantes ocultas.
  await db().productGroup.create({
    data: {
      id: hiddenGroupId,
      companyId,
      name: "Oculto Total",
      options: [{ id: colorId, name: "Color", values: [colors[0]] }],
    },
  });
  await db().product.create({
    data: {
      companyId,
      name: "Oculto Total - Rojo",
      price: 5,
      stock: 1,
      hidden: true,
      groupId: hiddenGroupId,
      variantKey: colors[0].id,
      ...base,
    },
  });

  // Un grupo cuyas opciones guardadas no pasan el esquema.
  await db().productGroup.create({
    data: { id: brokenGroupId, companyId, name: "Roto", options: { x: 1 } },
  });
  await db().product.create({
    data: {
      companyId,
      name: "Roto - A",
      price: 5,
      stock: 1,
      groupId: brokenGroupId,
      variantKey: "a",
      ...base,
    },
  });

  // Otra empresa: nunca aparece. Sus «Zapato» sirven para probar el paso de búsqueda.
  await db().product.createMany({
    data: ["Zapato", "Zapatos A", "Zapatos B"].map((name) => ({
      companyId: otherCompanyId,
      name,
      price: 1,
      stock: 1,
      ...base,
    })),
  });
  await db().product.create({
    data: {
      companyId: otherCompanyId,
      name: "Adidas ajeno",
      price: 1,
      stock: 1,
      ...base,
    },
  });
});

afterAll(async () => {
  await db().product.deleteMany({
    where: { companyId: { in: [companyId, otherCompanyId] } },
  });
  await db().productGroup.deleteMany({ where: { companyId } });
  await db().category.deleteMany({ where: { companyId } });
  await db().company.deleteMany({
    where: { id: { in: [companyId, otherCompanyId] } },
  });
  await db().$disconnect();
});

describe("catálogo agrupado", () => {
  test("cuenta y pagina un producto con variantes como una sola fila", async () => {
    // 10 sueltos + Adidas + Roto (sus productos salen sueltos) = 12; «Oculto Total» no cuenta.
    const total = await getCatalogTotal({ companyId });
    expect(total).toEqual({ success: true, data: 12 });

    const first = await getCatalogEntries({
      companyId,
      limit: 10,
      pageNumber: 1,
    });
    const second = await getCatalogEntries({
      companyId,
      limit: 10,
      pageNumber: 2,
    });
    if (!first.success || !second.success) throw new Error("falló");
    expect(first.data).toHaveLength(10);
    expect(second.data).toHaveLength(2);

    const group = [...first.data, ...second.data].find(
      (entry) => entry.kind === "group",
    );
    if (group?.kind !== "group") throw new Error("falta el grupo");
    expect(group.group.name).toBe("Adidas F50 Club");
    expect(group.variants).toHaveLength(6);
    expect(group.variants.map((v) => v.name)).toEqual([
      "Adidas F50 Club - Rojo / 40",
      "Adidas F50 Club - Rojo / 41",
      "Adidas F50 Club - Rojo / 42",
      "Adidas F50 Club - Negro / 40",
      "Adidas F50 Club - Negro / 41",
      "Adidas F50 Club - Negro / 42",
    ]);
    expect(group.variants[0]).toMatchObject({
      stock: 3,
      sku: "F50R40",
      price: 189,
    });
  });

  test("no repite ni omite filas al recorrer las páginas", async () => {
    for (const sortBy of [
      undefined,
      { name: "asc" as const },
      { stock: "asc" as const },
      { createdAt: "desc" as const },
    ]) {
      const whole = await getCatalogEntries({
        companyId,
        sortBy: sortBy && { ...sortBy },
      });
      if (!whole.success) throw new Error(whole.message);
      const expected = whole.data.map(keyOf);
      expect(new Set(expected).size).toBe(expected.length);

      // Los productos con opciones inválidas salen sueltos y pueden dar varias filas por clave.
      const paged = await allKeys(1, { sortBy });
      expect(paged).toEqual(expected);
      const byThree = await allKeys(3, { sortBy });
      expect(byThree).toEqual(expected);
    }
  });

  test("ordena por el nombre del producto con variantes y por su stock total", async () => {
    const byName = await getCatalogEntries({
      companyId,
      sortBy: { name: "asc" },
    });
    if (!byName.success) throw new Error(byName.message);
    const names = byName.data.map((entry) =>
      entry.kind === "group" ? entry.group.name : entry.product.name,
    );
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(names.indexOf("Adidas F50 Club")).toBe(0);

    const byStock = await getCatalogEntries({
      companyId,
      sortBy: { stock: "desc" },
    });
    if (!byStock.success) throw new Error(byStock.message);
    // Adidas suma 3 + 1 + 1 + 1 + 1 + 0 = 7, más que los 5 de cada suelto.
    expect(byStock.data[0]).toMatchObject({ kind: "group" });
  });

  test("encuentra el producto por el código de una variante y trae todas sus variantes", async () => {
    for (const q of ["F50R40", "rojo", "Adidas"]) {
      const res = await getCatalogEntries({ companyId, q });
      const total = await getCatalogTotal({ companyId, q });
      if (!res.success) throw new Error(res.message);
      expect(total).toEqual({ success: true, data: 1 });
      expect(res.data).toHaveLength(1);
      const entry = res.data[0];
      if (entry.kind !== "group") throw new Error("debía ser grupo");
      expect(entry.variants).toHaveLength(6);
    }
  });

  test("busca por prefijo y por texto parcial como la lista de siempre", async () => {
    const prefix = await getCatalogEntries({ companyId, q: "adid" });
    if (!prefix.success) throw new Error(prefix.message);
    expect(prefix.data.map((e) => e.kind)).toEqual(["group"]);

    const partial = await getCatalogEntries({ companyId, q: "uelto 0" });
    const partialTotal = await getCatalogTotal({ companyId, q: "uelto 0" });
    if (!partial.success) throw new Error(partial.message);
    expect(partial.data).toHaveLength(10);
    expect(partialTotal).toEqual({ success: true, data: 10 });

    const none = await getCatalogEntries({ companyId, q: "%" });
    expect(none).toEqual({ success: true, data: [] });
  });

  test("el filtro sin stock se aplica también con texto en el paso de búsqueda completa", async () => {
    // «Suelto» da resultados en el primer paso; ninguno de esos productos está en cero.
    const res = await getCatalogEntries({
      companyId,
      q: "Suelto",
      stock: "zero",
    });
    expect(res).toEqual({ success: true, data: [] });
    expect(
      await getCatalogTotal({ companyId, q: "Suelto", stock: "zero" }),
    ).toEqual({ success: true, data: 0 });

    const group = await getCatalogEntries({
      companyId,
      q: "Adidas",
      stock: "zero",
    });
    if (!group.success) throw new Error(group.message);
    expect(group.data.map((e) => e.kind)).toEqual(["group"]);
  });

  test("una página después del último resultado devuelve vacío y no pasa al paso siguiente", async () => {
    // «zapato» coincide con 1 producto en el primer paso y con 3 por prefijo.
    const params = { companyId: otherCompanyId, q: "zapato", limit: 1 };
    const first = await getCatalogEntries({ ...params, pageNumber: 1 });
    const second = await getCatalogEntries({ ...params, pageNumber: 2 });
    if (!first.success) throw new Error(first.message);
    expect(first.data).toHaveLength(1);
    expect(second).toEqual({ success: true, data: [] });
    expect(
      await getCatalogTotal({ companyId: otherCompanyId, q: "zapato" }),
    ).toEqual({ success: true, data: 1 });
  });

  test("filtra por categoría", async () => {
    const res = await getCatalogEntries({ companyId, categoryId });
    if (!res.success) throw new Error(res.message);
    expect(res.data.map((e) => e.kind)).toEqual(["group"]);
    expect(await getCatalogTotal({ companyId, categoryId })).toEqual({
      success: true,
      data: 1,
    });
  });

  test("el filtro sin stock incluye el producto con una variante en cero", async () => {
    const res = await getCatalogEntries({ companyId, stock: "zero" });
    if (!res.success) throw new Error(res.message);
    expect(res.data).toHaveLength(1);
    const entry = res.data[0];
    if (entry.kind !== "group") throw new Error("debía ser grupo");
    expect(entry.variants).toHaveLength(6);
    expect(await getCatalogTotal({ companyId, stock: "zero" })).toEqual({
      success: true,
      data: 1,
    });
  });

  test("con los ocultos incluidos muestra el grupo oculto y sus variantes ocultas", async () => {
    const res = await getCatalogEntries({ companyId, includeHidden: true });
    if (!res.success) throw new Error(res.message);
    const hidden = res.data.find(
      (e) => e.kind === "group" && e.group.id === hiddenGroupId,
    );
    expect(hidden).toBeDefined();
    expect(await getCatalogTotal({ companyId, includeHidden: true })).toEqual({
      success: true,
      data: 13,
    });
  });

  test("devuelve sueltos los productos de un grupo con opciones inválidas", async () => {
    const res = await getCatalogEntries({ companyId, q: "Roto" });
    if (!res.success) throw new Error(res.message);
    expect(res.data).toHaveLength(1);
    expect(res.data[0]).toMatchObject({
      kind: "product",
      product: { name: "Roto - A" },
    });
  });

  test("no devuelve variantes ocultas en la venta", async () => {
    const hidden = await db().product.findFirstOrThrow({
      where: { companyId, name: "Adidas F50 Club - Negro / 41" },
    });
    await db().product.update({
      where: { id: hidden.id },
      data: { hidden: true },
    });
    try {
      const res = await GET(
        new Request("http://localhost/api/products/catalog?q=Adidas"),
      );
      const body = await res.json();
      expect(res.status).toBe(200);
      expect(body.data).toHaveLength(1);
      expect(body.data[0].kind).toBe("group");
      const names = body.data[0].variants.map((v: { name: string }) => v.name);
      expect(names).toHaveLength(5);
      expect(names).not.toContain("Adidas F50 Club - Negro / 41");

      const all = await GET(
        new Request("http://localhost/api/products/catalog"),
      );
      const allBody = await all.json();
      expect(JSON.stringify(allBody)).not.toContain("Oculto Total");
    } finally {
      await db().product.update({
        where: { id: hidden.id },
        data: { hidden: false },
      });
    }
  });

  test("la ruta respeta limit, categoryId y el orden pedido", async () => {
    const limited = await GET(
      new Request(
        "http://localhost/api/products/catalog?limit=3&sortBy=name_asc",
      ),
    );
    const body = await limited.json();
    expect(body.data).toHaveLength(3);
    expect(body.data[0].kind).toBe("group");

    const byCategory = await GET(
      new Request(
        `http://localhost/api/products/catalog?categoryId=${categoryId}`,
      ),
    );
    expect((await byCategory.json()).data).toHaveLength(1);
  });

  test("no devuelve productos de otra empresa", async () => {
    const res = await getCatalogEntries({ companyId, q: "ajeno" });
    expect(res).toEqual({ success: true, data: [] });
  });

  test("la lista sin agrupar sigue devolviendo cada variante", async () => {
    const res = await getMany({ companyId });
    if (!res.success) throw new Error(res.message);
    // 10 sueltos + 6 variantes + 1 de «Roto»; el oculto no sale.
    expect(res.data).toHaveLength(17);
  });
});

describe("empresa sin grupos", () => {
  const plainCompanyId = randomUUID();
  const plain = [
    ["Camisa azul", 7],
    ["Camisa roja", 3],
    ["Camisa verde", 11],
    ["Pantalón azul", 5],
    ["Zapato negro", 1],
  ] as const;

  beforeAll(async () => {
    await db().company.create({
      data: {
        id: plainCompanyId,
        address: "QA",
        name: `CAT-plain ${randomUUID()}`,
      },
    });
    await db().product.createMany({
      data: plain.map(([name, stock]) => ({
        companyId: plainCompanyId,
        name,
        price: 10,
        stock,
        ...base,
      })),
    });
    // Un oculto: ninguna de las dos lecturas lo devuelve.
    await db().product.create({
      data: {
        companyId: plainCompanyId,
        name: "Camisa oculta",
        price: 10,
        stock: 2,
        hidden: true,
        ...base,
      },
    });
  });

  afterAll(async () => {
    await db().product.deleteMany({ where: { companyId: plainCompanyId } });
    await db().company.delete({ where: { id: plainCompanyId } });
  });

  test("el catálogo devuelve los mismos productos y en el mismo orden que la lista sin agrupar", async () => {
    const cases = [
      { sortBy: { name: "asc" as const } },
      { sortBy: { stock: "asc" as const } },
      { sortBy: { name: "asc" as const }, q: "camisa" },
      { sortBy: { stock: "asc" as const }, q: "azul" },
    ];
    for (const params of cases) {
      const flat = await getMany({ companyId: plainCompanyId, ...params });
      const catalog = await getCatalogEntries({
        companyId: plainCompanyId,
        ...params,
      });
      if (!flat.success || !catalog.success) throw new Error("falló");
      expect(flat.data.length).toBeGreaterThan(0);
      expect(flat.data.map((p) => p.name)).not.toContain("Camisa oculta");
      expect(catalog.data.every((entry) => entry.kind === "product")).toBe(
        true,
      );
      expect(catalog.data.map(keyOf)).toEqual(flat.data.map((p) => p.id));
    }
  });
});

describe("venta de una variante", () => {
  let f: RestaurantFixture;
  const saleGroupId = randomUUID();
  const redId = randomUUID();
  const blackId = randomUUID();
  const variantIds = { red: randomUUID(), black: randomUUID() };

  beforeAll(async () => {
    f = await createFixture("catalog-sale");
    authMock.getSession.mockResolvedValue({ user: f.user("cashier") });
    await db().productGroup.create({
      data: {
        id: saleGroupId,
        companyId: f.ids.company,
        name: "Gorra Nike",
        options: [
          {
            id: randomUUID(),
            name: "Color",
            values: [
              { id: redId, name: "Rojo" },
              { id: blackId, name: "Negro" },
            ],
          },
        ],
      },
    });
    await db().product.createMany({
      data: [
        { id: variantIds.red, name: "Gorra Nike - Rojo", valueId: redId },
        { id: variantIds.black, name: "Gorra Nike - Negro", valueId: blackId },
      ].map(({ id, name, valueId }) => ({
        id,
        name,
        companyId: f.ids.company,
        price: 50,
        purchasePrice: 20,
        stock: 5,
        groupId: saleGroupId,
        variantKey: valueId,
        ...base,
      })),
    });
  });

  afterAll(async () => {
    await f.destroy();
  });

  test("vender una variante descuenta solo su stock y el comprobante lleva su nombre completo", async () => {
    const order: Order = {
      companyId: f.ids.company,
      cashShiftId: f.ids.cashShift,
      orderItems: [
        {
          id: randomUUID(),
          productId: variantIds.red,
          productName: "Gorra Nike - Rojo",
          productPrice: 50,
          quantity: 2,
          unitType: "unit",
          netTotal: 100,
          discountAmount: 0,
          total: 100,
        },
      ],
      netTotal: 100,
      discountAmount: 0,
      total: 100,
      status: "completed",
      documentType: "receipt",
      payments: [
        { cashShiftId: f.ids.cashShift, amount: 100, method: "credit_card" },
      ],
      createdAt: new Date(),
    };
    const result = await create(f.ids.cashier, order);
    expect(result.success, JSON.stringify(result)).toBe(true);
    if (!result.success) return;
    f.orderIds.push(result.data.order.id!);

    const stocks = await db().product.findMany({
      where: { id: { in: Object.values(variantIds) } },
      select: { id: true, stock: true },
    });
    expect(
      Object.fromEntries(stocks.map((p) => [p.id, p.stock?.toNumber()])),
    ).toEqual({ [variantIds.red]: 3, [variantIds.black]: 5 });

    const document = await f.documentFor(result.data.order.id!);
    const { result: sent, bodies } = await f.sendToFactpro(document.id);
    expect(sent.success).toBe(true);
    expect(bodies[0].items[0].descripcion).toBe("Gorra Nike - Rojo");
  });
});
