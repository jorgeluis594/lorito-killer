import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import prisma from "@/lib/prisma";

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

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/authorization/server", () => ({
  protectedAction:
    (_guard: unknown, fn: (user: unknown, ...args: unknown[]) => unknown) =>
    (...args: unknown[]) =>
      fn(session.user, ...args),
  protectedRoute:
    (_guard: unknown, fn: (req: Request, user: unknown) => unknown) =>
    (req: Request) =>
      fn(req, session.user),
}));

import { DELETE, PUT } from "@/app/api/products/[id]/route";
import { hideProduct, unhideProduct } from "@/product/actions";
import { find, update } from "@/product/db_repository";
import { SingleProductType, UNIT_UNIT_TYPE } from "@/product/types";
import {
  getProductGroupAction,
  saveProductGroupAction,
} from "@/product/groups/actions";
import { saveProductGroup } from "@/product/groups/db_repository";
import { variantKey } from "@/product/groups/use-cases/variant-identity";

const db = () => prisma();
const companyId = randomUUID();
const ids = { gorra: randomUUID(), group: randomUUID(), variant: randomUUID() };

beforeAll(async () => {
  session.user.companyId = companyId;
  await db().company.create({
    data: { id: companyId, address: "QA", name: `GRP-T0 ${randomUUID()}` },
  });
  await db().product.create({
    data: {
      id: ids.gorra,
      companyId,
      name: "Gorra Nike",
      price: 30,
      stock: 5,
      unitType: "UNIT",
      description: "",
    },
  });
  await db().productGroup.create({
    data: {
      id: ids.group,
      companyId,
      name: "Adidas F50 Club",
      options: [
        { id: "o1", name: "Talla", values: [{ id: "v1", name: "40" }] },
      ],
    },
  });
  await db().product.create({
    data: {
      id: ids.variant,
      companyId,
      name: "Adidas F50 Club - 40",
      price: 200,
      stock: 3,
      unitType: "UNIT",
      description: "",
      groupId: ids.group,
      variantKey: "v1",
    },
  });
});

afterAll(async () => {
  await db().order.deleteMany({ where: { companyId } });
  await db().product.deleteMany({ where: { companyId } });
  await db().productGroup.deleteMany({ where: { companyId } });
  await db().kitchen.deleteMany({ where: { companyId } });
  await db().company.deleteMany({ where: { id: companyId } });
  await db().$disconnect();
});

const request = (method: string, id: string, body?: unknown) =>
  new Request(`http://localhost/api/products/${id}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe("producto suelto", () => {
  test("editar, ocultar y desocultar un producto suelto sigue funcionando", async () => {
    const loaded = await find(ids.gorra, companyId);
    if (!loaded.success) throw new Error(loaded.message);
    // `find` devuelve el producto leído de la base, con groupId y variantKey en null.
    expect(loaded.data.groupId).toBeNull();

    const edited = await update({
      ...loaded.data,
      price: 35,
      name: "Gorra Nike Pro",
    });
    expect(edited.success).toBe(true);
    expect(
      await db().product.findUnique({ where: { id: ids.gorra } }),
    ).toMatchObject({
      name: "Gorra Nike Pro",
      hidden: false,
    });

    expect((await hideProduct(ids.gorra)).success).toBe(true);
    expect(
      (await db().product.findUnique({ where: { id: ids.gorra } }))?.hidden,
    ).toBe(true);
    expect((await unhideProduct(ids.gorra)).success).toBe(true);
    const row = await db().product.findUnique({ where: { id: ids.gorra } });
    expect(row).toMatchObject({
      hidden: false,
      groupId: null,
      variantKey: null,
    });
    expect(Number(row?.price)).toBe(35);
  });
});

describe("variante por la ruta de producto suelto", () => {
  test("rechaza editar o eliminar una variante por la ruta de producto suelto", async () => {
    const before = await db().product.findUnique({
      where: { id: ids.variant },
    });
    const body = {
      type: SingleProductType,
      name: "Otro nombre",
      price: 1,
      purchasePrice: 0,
      stock: 99,
      unitType: UNIT_UNIT_TYPE,
      description: "",
      categories: [],
      hidden: false,
    };

    const put = await PUT(request("PUT", ids.variant, body));
    expect(put.status).toBe(409);
    expect(await put.json()).toMatchObject({
      success: false,
      type: "ProductGrouped",
    });

    const del = await DELETE(request("DELETE", ids.variant));
    expect(del.status).toBe(409);
    expect(await del.json()).toMatchObject({ type: "ProductGrouped" });

    expect(
      await db().product.findUnique({ where: { id: ids.variant } }),
    ).toEqual(before);
  });

  test("hideProduct y la escritura del repositorio no tocan una variante", async () => {
    const before = await db().product.findUnique({
      where: { id: ids.variant },
    });
    const hidden = await hideProduct(ids.variant);
    expect(hidden).toMatchObject({ success: false, type: "ProductGrouped" });
    expect(
      await db().product.findUnique({ where: { id: ids.variant } }),
    ).toEqual(before);
  });
});

describe("guardar un producto con variantes", () => {
  const color = { id: randomUUID(), name: "Color" };
  const talla = { id: randomUUID(), name: "Talla" };
  const rojo = randomUUID();
  const negro = randomUUID();
  const t40 = randomUUID();
  const t41 = randomUUID();
  const options = () => [
    {
      ...color,
      values: [
        { id: rojo, name: "Rojo" },
        { id: negro, name: "Negro" },
      ],
    },
    {
      ...talla,
      values: [
        { id: t40, name: "40" },
        { id: t41, name: "41" },
      ],
    },
  ];
  const variant = (
    colorId: string,
    tallaId: string,
    extra: Record<string, unknown> = {},
  ) => ({
    kind: "new" as const,
    productId: randomUUID(),
    valueIds: [colorId, tallaId],
    sku: null,
    price: 189,
    purchasePrice: null,
    hidden: false,
    initialStock: 0,
    ...extra,
  });
  const input = (over: Record<string, unknown> = {}) => ({
    groupId: randomUUID(),
    name: "Adidas F50 Club",
    description: "Zapatilla",
    categoryIds: [] as string[],
    options: options(),
    variants: [
      variant(rojo, t40),
      variant(rojo, t41),
      variant(negro, t40),
      variant(negro, t41),
    ],
    deletedProductIds: [] as string[],
    ...over,
  });
  const saved = async (data: ReturnType<typeof input>) => {
    const res = await saveProductGroupAction(data);
    if (!res.success) throw new Error(res.message);
    return res.data;
  };
  const sell = async (productId: string, quantity = 1) => {
    const order = await db().order.create({
      data: {
        companyId,
        discountAmount: 0,
        netTotal: 189,
        total: 189,
        status: "COMPLETED",
      },
    });
    await db().orderItem.create({
      data: {
        orderId: order.id,
        productId,
        quantity,
        productPrice: 189,
        discountAmount: 0,
        netTotal: 189,
        total: 189,
      },
    });
  };
  const productsOf = (groupId: string) =>
    db().product.findMany({
      where: { groupId },
      include: { photos: true, categories: true, modifiers: true },
      orderBy: { name: "asc" },
    });

  test("guarda el grupo con sus variantes, categorías, imagen y modificadores en una sola operación", async () => {
    const category = await db().category.create({
      data: { companyId, name: "Calzado" },
    });
    const modifier = await db().modifier.create({
      data: { id: randomUUID(), companyId, name: `Cordones ${randomUUID()}` },
    });
    const data = input({
      categoryIds: [category.id],
      modifierIds: [modifier.id],
      photo: {
        name: "f50.png",
        size: 10,
        key: "k/f50.png",
        type: "image/png",
        url: "https://example.test/f50.png",
      },
      variants: [
        variant(rojo, t40, { sku: "F50R40", initialStock: 3 }),
        variant(rojo, t41),
        variant(negro, t40),
        variant(negro, t41),
      ],
    });
    const result = await saved(data);
    expect(result.created).toBe(4);

    const rows = await productsOf(data.groupId);
    expect(rows.map((r) => r.name)).toEqual([
      "Adidas F50 Club - Negro / 40",
      "Adidas F50 Club - Negro / 41",
      "Adidas F50 Club - Rojo / 40",
      "Adidas F50 Club - Rojo / 41",
    ]);
    const rojo40 = rows.find((r) => r.sku === "F50R40")!;
    expect(Number(rojo40.stock)).toBe(3);
    expect(rojo40.variantKey).toBe(variantKey([rojo, t40]));
    expect(
      rows.filter((r) => r !== rojo40).every((r) => Number(r.stock) === 0),
    ).toBe(true);
    for (const row of rows) {
      expect(row.categories.map((c) => c.id)).toEqual([category.id]);
      expect(row.photos).toHaveLength(1);
      expect(row.modifiers.map((m) => m.modifierId)).toEqual([modifier.id]);
      expect(row).toMatchObject({
        productType: "SINGLE_PRODUCT",
        unitType: "UNIT",
        description: "Zapatilla",
      });
    }

    const loaded = await getProductGroupAction(data.groupId);
    expect(loaded.success && loaded.data.variants.map((v) => v.name)).toEqual([
      "Adidas F50 Club - Rojo / 40",
      "Adidas F50 Club - Rojo / 41",
      "Adidas F50 Club - Negro / 40",
      "Adidas F50 Club - Negro / 41",
    ]);
  });

  test("no deja ninguna variante guardada cuando falla la asignación de modificadores", async () => {
    const data = input({ modifierIds: [randomUUID()] });
    const res = await saveProductGroupAction(data);
    expect(res.success).toBe(false);
    expect(await productsOf(data.groupId)).toHaveLength(0);
    expect(
      await db().productGroup.findUnique({ where: { id: data.groupId } }),
    ).toBeNull();
  });

  test("convertir un producto conserva su stock y sus ventas", async () => {
    const original = randomUUID();
    await db().product.create({
      data: {
        id: original,
        companyId,
        name: "Adidas F50 Club rojo 40",
        price: 180,
        stock: 4,
        unitType: "UNIT",
        description: "",
        sku: "OLD40",
      },
    });
    await sell(original);
    const data = input({
      options: [
        { ...color, values: [{ id: rojo, name: "Rojo" }] },
        {
          ...talla,
          values: [
            { id: t40, name: "40" },
            { id: t41, name: "41" },
          ],
        },
      ],
      variants: [
        {
          kind: "existing",
          productId: original,
          valueIds: [rojo, t40],
          sku: "OLD40",
          price: 189,
          purchasePrice: null,
          hidden: false,
        },
        variant(rojo, t41),
      ],
    });
    const result = await saved(data);
    expect(result).toMatchObject({ created: 1, linked: 1 });
    const row = await db().product.findUnique({ where: { id: original } });
    expect(row).toMatchObject({
      name: "Adidas F50 Club - Rojo / 40",
      groupId: data.groupId,
    });
    expect(Number(row?.stock)).toBe(4);
    expect(Number(row?.price)).toBe(189);
    expect(await db().orderItem.count({ where: { productId: original } })).toBe(
      1,
    );
  });

  test("una venta durante el guardado conserva su descuento de stock", async () => {
    const data = input({
      variants: [variant(rojo, t40, { initialStock: 3 }), variant(rojo, t41)],
      options: [
        { ...color, values: [{ id: rojo, name: "Rojo" }] },
        { ...talla, values: options()[1].values },
      ],
    });
    const created = await saved(data);
    const [first, second] = data.variants;
    const edit = () => ({
      ...data,
      expectedUpdatedAt: created.updatedAt.toISOString(),
      variants: [
        { ...first, kind: "existing" as const, price: 200 },
        { ...second, kind: "existing" as const },
      ],
    });
    // La venta confirma antes de guardar la ficha abierta con 3 unidades.
    await db().product.update({
      where: { id: first.productId },
      data: { stock: { decrement: 1 } },
    });
    await saved(edit() as unknown as ReturnType<typeof input>);
    expect(
      Number(
        (await db().product.findUnique({ where: { id: first.productId } }))
          ?.stock,
      ),
    ).toBe(2);

    // Y una venta simultánea al guardado también se conserva.
    const current = await db().productGroup.findUnique({
      where: { id: data.groupId },
    });
    await Promise.all([
      saveProductGroupAction({
        ...edit(),
        expectedUpdatedAt: current!.updatedAt.toISOString(),
      }),
      db().product.update({
        where: { id: first.productId },
        data: { stock: { decrement: 1 } },
      }),
    ]);
    expect(
      Number(
        (await db().product.findUnique({ where: { id: first.productId } }))
          ?.stock,
      ),
    ).toBe(1);
  });

  test("dos ediciones simultáneas dejan un guardado y un aviso de cambio", async () => {
    const data = input();
    const created = await saved(data);
    const edit = (price: number) => ({
      ...data,
      expectedUpdatedAt: created.updatedAt.toISOString(),
      variants: data.variants.map((v) => ({
        ...v,
        kind: "existing" as const,
        price,
      })),
    });
    const results = await Promise.all([
      saveProductGroupAction(edit(150)),
      saveProductGroupAction(edit(160)),
    ]);
    expect(results.filter((r) => r.success)).toHaveLength(1);
    const failed = results.find((r) => !r.success);
    expect(failed).toMatchObject({ type: "ProductGroupChanged" });
    const prices = new Set(
      (await productsOf(data.groupId)).map((r) => Number(r.price)),
    );
    expect(prices.size).toBe(1);
  });

  test("dos grupos que vinculan el mismo producto dejan un solo dueño", async () => {
    const shared = randomUUID();
    await db().product.create({
      data: {
        id: shared,
        companyId,
        name: "Suelto compartido",
        price: 10,
        stock: 1,
        unitType: "UNIT",
        description: "",
      },
    });
    const link = () => {
      const o = [
        { ...color, values: [{ id: rojo, name: "Rojo" }] },
        { ...talla, values: [{ id: t40, name: "40" }] },
      ];
      return input({
        options: o,
        variants: [
          {
            kind: "existing",
            productId: shared,
            valueIds: [rojo, t40],
            sku: null,
            price: 10,
            purchasePrice: null,
            hidden: false,
          },
        ],
      });
    };
    const [a, b] = [link(), link()];
    const results = await Promise.all([
      saveProductGroupAction(a),
      saveProductGroupAction(b),
    ]);
    expect(results.filter((r) => r.success)).toHaveLength(1);
    const owner = (await db().product.findUnique({ where: { id: shared } }))!;
    expect([a.groupId, b.groupId]).toContain(owner.groupId);
    const loser = results.find((r) => !r.success);
    expect(loser).toMatchObject({ type: "ProductGroupInvalid" });
  });

  test("no lee ni vincula productos de otra empresa", async () => {
    const other = randomUUID();
    const foreign = randomUUID();
    const foreignGroup = randomUUID();
    await db().company.create({
      data: { id: other, address: "QA", name: `GRP-T1 ${randomUUID()}` },
    });
    try {
      await db().product.create({
        data: {
          id: foreign,
          companyId: other,
          name: "Ajeno",
          price: 10,
          stock: 1,
          unitType: "UNIT",
          description: "",
        },
      });
      await db().productGroup.create({
        data: {
          id: foreignGroup,
          companyId: other,
          name: "Grupo ajeno",
          options: [],
        },
      });
      const o = [
        { ...color, values: [{ id: rojo, name: "Rojo" }] },
        { ...talla, values: [{ id: t40, name: "40" }] },
      ];
      const link = await saveProductGroupAction(
        input({
          options: o,
          variants: [
            {
              kind: "existing",
              productId: foreign,
              valueIds: [rojo, t40],
              sku: null,
              price: 10,
              purchasePrice: null,
              hidden: false,
            },
          ],
        }),
      );
      expect(link).toMatchObject({
        success: false,
        type: "ProductGroupInvalid",
      });
      const clash = await saveProductGroupAction(
        input({
          options: o,
          variants: [variant(rojo, t40, { productId: foreign })],
        }),
      );
      expect(clash).toMatchObject({
        success: false,
        type: "ProductGroupInvalid",
      });
      expect(
        (await db().product.findUnique({ where: { id: foreign } }))?.groupId,
      ).toBeNull();
      expect((await getProductGroupAction(foreignGroup)).success).toBe(false);
      const takeOver = await saveProductGroupAction(
        input({ groupId: foreignGroup }),
      );
      expect(takeOver.success).toBe(false);
      expect(
        (await db().productGroup.findUnique({ where: { id: foreignGroup } }))
          ?.name,
      ).toBe("Grupo ajeno");
    } finally {
      await db().product.deleteMany({ where: { companyId: other } });
      await db().productGroup.deleteMany({ where: { companyId: other } });
      await db().company.deleteMany({ where: { id: other } });
    }
  });

  test("rechaza eliminar una variante que se vendió mientras la ficha estaba abierta", async () => {
    const data = input();
    const created = await saved(data);
    const [first, ...rest] = data.variants;
    await sell(first.productId);
    const res = await saveProductGroupAction({
      ...data,
      expectedUpdatedAt: created.updatedAt.toISOString(),
      variants: rest.map((v) => ({ ...v, kind: "existing" as const })),
      deletedProductIds: [first.productId],
    });
    expect(res).toMatchObject({ success: false, type: "ProductGroupInvalid" });
    expect(!res.success && res.rows?.[0]).toMatchObject({
      productId: first.productId,
      field: "delete",
    });
    expect(await productsOf(data.groupId)).toHaveLength(4);
  });

  test("un cajero guarda variantes sin cambiar el destino y no puede cambiarlo", async () => {
    session.user.role = "CASHIER";
    try {
      const ok = input();
      expect((await saveProductGroupAction(ok)).success).toBe(true);
      const kitchen = await saveProductGroupAction(
        input({ kitchenId: randomUUID() }),
      );
      expect(kitchen).toMatchObject({
        success: false,
        type: "AuthorizationError",
      });
      session.user.role = "SELLER";
      expect(await saveProductGroupAction(input())).toMatchObject({
        success: false,
        type: "AuthorizationError",
      });
    } finally {
      session.user.role = "ADMIN";
    }
  });

  test("guarda 100 variantes con modificadores dentro del tiempo límite", async () => {
    const modifier = await db().modifier.create({
      data: { id: randomUUID(), companyId, name: `Extra ${randomUUID()}` },
    });
    const opts = [5, 5, 4].map((count, n) => ({
      id: randomUUID(),
      name: `Opción ${n}`,
      values: Array.from({ length: count }, (_, i) => ({
        id: randomUUID(),
        name: `V${n}${i}`,
      })),
    }));
    const [a, b, c] = opts;
    const variants = a.values.flatMap((x) =>
      b.values.flatMap((y) =>
        c.values.map((z) => ({
          ...variant(x.id, y.id),
          valueIds: [x.id, y.id, z.id],
        })),
      ),
    );
    expect(variants).toHaveLength(100);
    const data = input({ options: opts, variants, modifierIds: [modifier.id] });
    const started = Date.now();
    const res = await saveProductGroupAction(data);
    expect(res.success).toBe(true);
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(
      await db().productModifier.count({ where: { modifierId: modifier.id } }),
    ).toBe(100);
  }, 40_000);

  const converted = async (extra: Record<string, unknown> = {}) => {
    const original = randomUUID();
    await db().product.create({
      data: {
        id: original,
        companyId,
        name: "Suelto a convertir",
        price: 180,
        stock: 4,
        unitType: "UNIT",
        description: "",
        ...extra,
      },
    });
    const o = [
      { ...color, values: [{ id: rojo, name: "Rojo" }] },
      { ...talla, values: options()[1].values },
    ];
    return {
      original,
      data: input({
        options: o,
        variants: [
          {
            kind: "existing",
            productId: original,
            valueIds: [rojo, t40],
            sku: null,
            price: 180,
            purchasePrice: null,
            hidden: false,
          },
          variant(rojo, t41),
        ],
      }),
    };
  };

  test("convertir sin lista de modificadores conserva los del producto y las variantes nuevas los copian", async () => {
    const modifier = await db().modifier.create({
      data: { id: randomUUID(), companyId, name: `Cordones ${randomUUID()}` },
    });
    const { original, data } = await converted();
    await db().productModifier.create({
      data: { productId: original, modifierId: modifier.id, companyId },
    });
    await saved(data);
    const rows = await productsOf(data.groupId);
    expect(rows).toHaveLength(2);
    for (const row of rows)
      expect(row.modifiers.map((m) => m.modifierId)).toEqual([modifier.id]);
  });

  test("editar sin lista de modificadores no toca las variantes guardadas y las nuevas copian la lista", async () => {
    const modifier = await db().modifier.create({
      data: { id: randomUUID(), companyId, name: `Cordones ${randomUUID()}` },
    });
    const data = input({
      modifierIds: [modifier.id],
      options: [
        { ...color, values: [{ id: rojo, name: "Rojo" }] },
        { ...talla, values: options()[1].values },
      ],
      variants: [variant(rojo, t40)],
    });
    const created = await saved(data);
    const withoutList = input({ options: data.options, groupId: data.groupId });
    const added = variant(rojo, t41);
    await saved({
      ...withoutList,
      expectedUpdatedAt: created.updatedAt.toISOString(),
      variants: [
        { ...data.variants[0], kind: "existing" as const, price: 200 },
        added,
      ],
    } as unknown as ReturnType<typeof input>);
    const rows = await productsOf(data.groupId);
    expect(rows).toHaveLength(2);
    for (const row of rows)
      expect(row.modifiers.map((m) => m.modifierId)).toEqual([modifier.id]);
  });

  test("las variantes nuevas de una conversión toman el destino del producto convertido, también con un cajero", async () => {
    const kitchen = await db().kitchen.create({
      data: { companyId, name: `Bar ${randomUUID()}` },
    });
    session.user.role = "CASHIER";
    try {
      const { data } = await converted({ kitchenId: kitchen.id });
      await saved(data);
      const rows = await productsOf(data.groupId);
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.kitchenId === kitchen.id)).toBe(true);
    } finally {
      session.user.role = "ADMIN";
    }
  });

  test("un doble toque al crear deja un guardado y un aviso de producto ya creado", async () => {
    const data = input();
    const results = await Promise.all([
      saveProductGroupAction(data),
      saveProductGroupAction(data),
    ]);
    expect(results.filter((r) => r.success)).toHaveLength(1);
    expect(results.find((r) => !r.success)).toMatchObject({
      type: "ProductGroupExists",
    });
    expect(await productsOf(data.groupId)).toHaveLength(4);
  });

  test("el repositorio guarda con el mismo resultado que la acción", async () => {
    const data = input();
    const res = await saveProductGroup(companyId, data as never);
    expect(res.success).toBe(true);
    const again = await saveProductGroup(companyId, data as never);
    expect(again).toMatchObject({ success: false, type: "ProductGroupExists" });
  });
});
