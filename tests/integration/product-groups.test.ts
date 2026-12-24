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
vi.mock("@/authorization/server", async () => {
  const { hasPermission } = await import("@/authorization/helpers");
  const allowed = (guard: { resource: never; action: never }) =>
    hasPermission(session.user.role as never, guard.resource, guard.action);
  const forbidden = {
    success: false,
    type: "AuthorizationError",
    message: "No tienes permiso para realizar esta accion",
  };
  return {
    protectedAction:
      (
        guard: { resource: never; action: never },
        fn: (user: unknown, ...args: unknown[]) => unknown,
      ) =>
      async (...args: unknown[]) =>
        allowed(guard) ? fn(session.user, ...args) : forbidden,
    protectedRoute:
      (
        guard: { resource: never; action: never },
        fn: (req: Request, user: unknown) => unknown,
      ) =>
      async (req: Request) =>
        allowed(guard)
          ? fn(req, session.user)
          : Response.json(forbidden, { status: 403 }),
  };
});

import { DELETE, PUT } from "@/app/api/products/[id]/route";
import { hideProduct, unhideProduct } from "@/product/actions";
import { deleteProduct, find, update } from "@/product/db_repository";
import { SingleProductType, UNIT_UNIT_TYPE } from "@/product/types";
import {
  deleteProductGroupAction,
  getProductGroupAction,
  saveProductGroupAction,
  setProductGroupHiddenAction,
  ungroupProductsAction,
} from "@/product/groups/actions";
import {
  saveProductGroup,
  setProductGroupHidden,
} from "@/product/groups/db_repository";
import {
  addOption,
  buildSaveInput,
  chooseCurrentRow,
  createDraft,
  linkExisting,
  liveRows,
  orderedRows,
  type Edit,
  type EditorDraft,
} from "@/product/groups/use-cases/variant-draft";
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
  await db().packageItem.deleteMany({
    where: { parentProduct: { companyId } },
  });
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

  const looseProduct = (extra: Record<string, unknown> = {}) => {
    const id = randomUUID();
    return db()
      .product.create({
        data: {
          id,
          companyId,
          name: `Suelto ${id.slice(0, 6)}`,
          price: 150,
          stock: 2,
          unitType: "UNIT",
          description: "Propia",
          ...extra,
        },
      })
      .then((row) => row.id);
  };
  const modifierIdsOf = async (productId: string) =>
    (await db().productModifier.findMany({ where: { productId } }))
      .map((row) => row.modifierId)
      .sort();

  describe("vincular un producto existente", () => {
    let linkedSku = "";
    const linkedData = async (
      base: Record<string, unknown>,
      linked: string,
      extra: Record<string, unknown> = {},
    ) => {
      // El vinculado se crea antes: el orden de la base no decide cuál es el producto de la ficha.
      linkedSku = `LINK${randomUUID().replace(/-/g, "").slice(0, 8)}`;
      const original = await looseProduct(base);
      const data = input({
        options: [
          { ...color, values: [{ id: rojo, name: "Rojo" }] },
          { ...talla, values: options()[1].values },
        ],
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
          {
            kind: "existing",
            productId: linked,
            valueIds: [rojo, t41],
            sku: linkedSku,
            price: 175,
            purchasePrice: null,
            hidden: false,
          },
        ],
        ...extra,
      });
      return { original, data };
    };

    test("el vinculado toma el destino y los modificadores del producto de la ficha y conserva su stock, precio y código", async () => {
      const [kitchenA, kitchenB] = await Promise.all(
        ["A", "B"].map((name) =>
          db().kitchen.create({
            data: { companyId, name: `Cocina ${name} ${randomUUID()}` },
          }),
        ),
      );
      const [modA, modB] = await Promise.all(
        ["A", "B"].map((name) =>
          db().modifier.create({
            data: {
              id: randomUUID(),
              companyId,
              name: `${name} ${randomUUID()}`,
            },
          }),
        ),
      );
      const linked = await looseProduct({
        kitchenId: kitchenB.id,
        sku: `LK${randomUUID().slice(0, 6)}`,
        stock: 2,
        name: "Adidas F50 Club rojo 41",
      });
      await db().productModifier.create({
        data: { productId: linked, modifierId: modB.id, companyId },
      });
      const { original, data } = await linkedData(
        { kitchenId: kitchenA.id },
        linked,
      );
      await db().productModifier.create({
        data: { productId: original, modifierId: modA.id, companyId },
      });
      const category = await db().category.create({
        data: { companyId, name: `Calzado ${randomUUID()}` },
      });
      // Sin destino ni lista de modificadores en la entrada.
      const result = await saved({
        ...data,
        categoryIds: [category.id],
      } as never);
      expect(result).toMatchObject({ linked: 2 });
      const row = await db().product.findUnique({
        where: { id: linked },
        include: { categories: true },
      });
      expect(row).toMatchObject({
        name: "Adidas F50 Club - Rojo / 41",
        groupId: data.groupId,
        kitchenId: kitchenA.id,
        description: data.description,
        sku: linkedSku,
      });
      expect(Number(row?.stock)).toBe(2);
      expect(Number(row?.price)).toBe(175);
      expect(row?.categories.map((c) => c.id)).toEqual([category.id]);
      expect(await modifierIdsOf(linked)).toEqual([modA.id]);
      expect(await modifierIdsOf(original)).toEqual([modA.id]);
    });

    test("con la lista de modificadores de la ficha, el vinculado la recibe tal cual", async () => {
      const modifier = await db().modifier.create({
        data: { id: randomUUID(), companyId, name: `Lista ${randomUUID()}` },
      });
      const linked = await looseProduct();
      const { data } = await linkedData({}, linked, {
        modifierIds: [modifier.id],
      });
      await saved(data);
      expect(await modifierIdsOf(linked)).toEqual([modifier.id]);
    });

    test("el producto de la ficha es la referencia aunque la fila vinculada vaya antes en la tabla", async () => {
      const [kitchenA, kitchenB] = await Promise.all(
        ["A", "B"].map((name) =>
          db().kitchen.create({
            data: { companyId, name: `Orden ${name} ${randomUUID()}` },
          }),
        ),
      );
      const [modA, modB] = await Promise.all(
        ["A", "B"].map((name) =>
          db().modifier.create({
            data: {
              id: randomUUID(),
              companyId,
              name: `O${name} ${randomUUID()}`,
            },
          }),
        ),
      );
      for (const withList of [false, true]) {
        const linked = await looseProduct({ kitchenId: kitchenB.id });
        await db().productModifier.create({
          data: { productId: linked, modifierId: modB.id, companyId },
        });
        const original = await looseProduct({ kitchenId: kitchenA.id });
        await db().productModifier.create({
          data: { productId: original, modifierId: modA.id, companyId },
        });
        const step = (edit: Edit): EditorDraft => {
          if (!edit.success) throw new Error(edit.error.code);
          return edit.data;
        };
        let draft = createDraft(
          { sku: null, price: 180, purchasePrice: null, stock: 2 },
          { productId: original },
        );
        draft = step(
          addOption(draft, {
            id: randomUUID(),
            name: "Color",
            values: [{ id: randomUUID(), name: "Rojo" }],
          }),
        );
        draft = step(
          addOption(draft, {
            id: randomUUID(),
            name: "Talla",
            values: ["40", "41", "42"].map((name) => ({
              id: randomUUID(),
              name,
            })),
          }),
        );
        const rows = orderedRows(draft);
        // El producto actual pasa a la última combinación y se vincula la primera.
        draft = chooseCurrentRow(draft, rows[2].ref);
        draft = step(
          linkExisting(draft, rows[0].ref, {
            id: linked,
            price: 175,
            purchasePrice: null,
            stock: 1,
            sku: null,
          }),
        );
        expect(liveRows(draft)[0].productId).toBe(linked);
        const data = buildSaveInput(draft, {
          groupId: randomUUID(),
          name: "Orden F50",
          description: "Ficha",
          categoryIds: [],
          ...(withList ? { modifierIds: [modA.id] } : {}),
        });
        const result = await saved(data as never);
        expect(result).toMatchObject({ linked: 2, created: 1 });
        const products = await productsOf(data.groupId);
        expect(products).toHaveLength(3);
        for (const product of products) {
          expect(product.kitchenId).toBe(kitchenA.id);
          expect(product.modifiers.map((m) => m.modifierId)).toEqual([modA.id]);
        }
        expect(products.some((p) => p.id === original)).toBe(true);
      }
    });

    test("rechaza vincular un producto que ya es variante, con el nombre de su producto", async () => {
      const { data } = await linkedData({}, ids.variant);
      const res = await saveProductGroupAction(data);
      expect(res).toMatchObject({
        success: false,
        type: "ProductGroupInvalid",
      });
      expect(!res.success && res.rows?.[0]).toMatchObject({
        productId: ids.variant,
        message: "Este producto ya es variante de Adidas F50 Club",
      });
    });
  });

  describe("ciclo de vida del producto con variantes", () => {
    const created = async (extra: Record<string, unknown> = {}) => {
      const data = input(extra);
      const result = await saved(data);
      return { data, result };
    };
    const rowsOf = (groupId: string) =>
      db().product.findMany({ where: { groupId } });
    const pack = async (childId: string) => {
      const parent = await looseProduct({ name: `Pack ${randomUUID()}` });
      await db().packageItem.create({
        data: { parentProductId: parent, childProductId: childId, quantity: 1 },
      });
      return parent;
    };

    test("ocultar el producto oculta todas las variantes y desocultar las muestra todas, también las ocultas una por una", async () => {
      const { data } = await created();
      await db().product.update({
        where: { id: data.variants[0].productId },
        data: { hidden: true },
      });
      expect(await setProductGroupHiddenAction(data.groupId, true)).toEqual({
        success: true,
        data: { groupId: data.groupId },
      });
      expect((await rowsOf(data.groupId)).every((r) => r.hidden)).toBe(true);
      await setProductGroupHiddenAction(data.groupId, false);
      expect((await rowsOf(data.groupId)).every((r) => !r.hidden)).toBe(true);
    });

    test("no oculta el producto si una variante está en un pack y dice cuál", async () => {
      const { data } = await created();
      const parent = await pack(data.variants[1].productId);
      const res = await setProductGroupHiddenAction(data.groupId, true);
      expect(res).toMatchObject({
        success: false,
        type: "ProductGroupInvalid",
      });
      expect(!res.success && res.rows?.[0]).toMatchObject({
        productId: data.variants[1].productId,
        field: "hidden",
      });
      expect((await rowsOf(data.groupId)).some((r) => r.hidden)).toBe(false);
      await db().packageItem.deleteMany({ where: { parentProductId: parent } });
    });

    test("desocultar valida el destino y acepta uno nuevo", async () => {
      const kitchen = await db().kitchen.create({
        data: { companyId, name: `Cocina ${randomUUID()}` },
      });
      const { data } = await created();
      await db().product.updateMany({
        where: { groupId: data.groupId },
        data: { kitchenId: kitchen.id },
      });
      await setProductGroupHiddenAction(data.groupId, true);
      await db().kitchen.update({
        where: { id: kitchen.id },
        data: { status: "INACTIVE" },
      });
      const blocked = await setProductGroupHiddenAction(data.groupId, false);
      expect(blocked).toMatchObject({
        success: false,
        type: "KitchenConfigurationRequired",
      });
      expect((await rowsOf(data.groupId)).every((r) => r.hidden)).toBe(true);
      const free = await setProductGroupHidden(
        companyId,
        data.groupId,
        false,
        null,
      );
      expect(free.success).toBe(true);
      expect((await rowsOf(data.groupId)).every((r) => !r.hidden)).toBe(true);
    });

    test("desocultar una variante con su destino desactivado se rechaza y no escribe nada", async () => {
      const kitchen = await db().kitchen.create({
        data: { companyId, name: `Cocina ${randomUUID()}` },
      });
      const { data, result } = await created();
      await db().product.updateMany({
        where: { groupId: data.groupId },
        data: { kitchenId: kitchen.id, hidden: true },
      });
      await db().kitchen.update({
        where: { id: kitchen.id },
        data: { status: "INACTIVE" },
      });
      const before = await rowsOf(data.groupId);
      const res = await saveProductGroupAction({
        ...data,
        expectedUpdatedAt: result.updatedAt.toISOString(),
        variants: data.variants.map((v, index) => ({
          ...v,
          kind: "existing" as const,
          hidden: index !== 0,
        })),
      });
      expect(res).toMatchObject({
        success: false,
        type: "KitchenConfigurationRequired",
      });
      expect(!res.success && res.rows?.[0]).toMatchObject({
        productId: data.variants[0].productId,
        field: "product",
      });
      const after = await rowsOf(data.groupId);
      expect(after.every((r) => r.hidden)).toBe(true);
      expect(after.map((r) => r.updatedAt)).toEqual(
        before.map((r) => r.updatedAt),
      );
    });

    describe("el destino con el que termina cada variante visible se valida una vez", () => {
      const t42 = randomUUID();
      const cases = [
        "nueva",
        "vinculada",
        "desocultada",
        "destino cambiado",
      ] as const;
      for (const kind of cases) {
        for (const active of [true, false]) {
          test(`${kind} con destino final ${active ? "activo" : "inactivo"}`, async () => {
            const kitchen = await db().kitchen.create({
              data: { companyId, name: `Tabla ${randomUUID()}` },
            });
            const { data, result } = await created();
            const hiddenStart = kind === "desocultada";
            // El grupo ya está en su destino; el destino cambiado es otro.
            const groupKitchen =
              kind === "destino cambiado" ? null : kitchen.id;
            await db().product.updateMany({
              where: { groupId: data.groupId },
              data: { kitchenId: groupKitchen, hidden: hiddenStart },
            });
            if (!active)
              await db().kitchen.update({
                where: { id: kitchen.id },
                data: { status: "INACTIVE" },
              });
            const loose = kind === "vinculada" ? await looseProduct() : null;
            const withValue = kind === "nueva" || kind === "vinculada";
            const options = withValue
              ? [
                  data.options[0],
                  {
                    ...data.options[1],
                    values: [
                      ...data.options[1].values,
                      { id: t42, name: "42" },
                    ],
                  },
                ]
              : data.options;
            const existing = data.variants.map((v, index) => ({
              ...v,
              kind: "existing" as const,
              hidden: hiddenStart ? index !== 0 : false,
            }));
            const extra = !withValue
              ? []
              : [
                  kind === "nueva"
                    ? variant(rojo, t42)
                    : {
                        kind: "existing" as const,
                        productId: loose!,
                        valueIds: [rojo, t42],
                        sku: null,
                        price: 150,
                        purchasePrice: null,
                        hidden: false,
                      },
                ];
            const before = {
              rows: await rowsOf(data.groupId),
              group: await db().productGroup.findUnique({
                where: { id: data.groupId },
              }),
              loose: loose
                ? await db().product.findUnique({ where: { id: loose } })
                : null,
            };
            const res = await saveProductGroup(companyId, {
              ...data,
              options,
              expectedUpdatedAt: result.updatedAt.toISOString(),
              variants: [...existing, ...extra],
              ...(kind === "destino cambiado" ? { kitchenId: kitchen.id } : {}),
            } as never);
            if (active) {
              expect(res.success).toBe(true);
              return;
            }
            expect(res).toMatchObject({
              success: false,
              type: "KitchenConfigurationRequired",
            });
            expect(!res.success && res.rows?.length).toBeGreaterThan(0);
            expect(await rowsOf(data.groupId)).toEqual(before.rows);
            expect(
              await db().productGroup.findUnique({
                where: { id: data.groupId },
              }),
            ).toEqual(before.group);
            if (loose)
              expect(
                await db().product.findUnique({ where: { id: loose } }),
              ).toEqual(before.loose);
          });
        }
      }
    });

    test("al eliminar todas las variantes guardadas y vincular, los vinculados toman el destino y los modificadores del grupo", async () => {
      const [kitchenA, kitchenB] = await Promise.all(
        ["A", "B"].map((name) =>
          db().kitchen.create({
            data: { companyId, name: `Ref ${name} ${randomUUID()}` },
          }),
        ),
      );
      const modifier = await db().modifier.create({
        data: { id: randomUUID(), companyId, name: `Ref ${randomUUID()}` },
      });
      const { data, result } = await created();
      await db().product.updateMany({
        where: { groupId: data.groupId },
        data: { kitchenId: kitchenA.id },
      });
      await db().productModifier.createMany({
        data: data.variants.map((v) => ({
          productId: v.productId,
          modifierId: modifier.id,
          companyId,
        })),
      });
      const linked = await Promise.all(
        [1, 2].map(() => looseProduct({ kitchenId: kitchenB.id })),
      );
      const res = await saveProductGroup(companyId, {
        ...data,
        expectedUpdatedAt: result.updatedAt.toISOString(),
        options: [
          { ...color, values: [{ id: rojo, name: "Rojo" }] },
          { ...talla, values: options()[1].values },
        ],
        variants: linked.map((id, index) => ({
          kind: "existing" as const,
          productId: id,
          valueIds: [rojo, index === 0 ? t40 : t41],
          sku: null,
          price: 150,
          purchasePrice: null,
          hidden: false,
        })),
        deletedProductIds: data.variants.map((v) => v.productId),
      } as never);
      expect(res.success).toBe(true);
      for (const id of linked) {
        expect(
          (await db().product.findUnique({ where: { id } }))?.kitchenId,
        ).toBe(kitchenA.id);
        expect(await modifierIdsOf(id)).toEqual([modifier.id]);
      }
    });

    test("una ficha abierta antes de ocultar el producto recibe el aviso de cambio", async () => {
      const { data, result } = await created();
      await setProductGroupHiddenAction(data.groupId, true);
      const stale = await saveProductGroupAction({
        ...data,
        expectedUpdatedAt: result.updatedAt.toISOString(),
        variants: data.variants.map((v) => ({
          ...v,
          kind: "existing" as const,
        })),
      });
      expect(stale).toMatchObject({
        success: false,
        type: "ProductGroupChanged",
      });
    });

    test("separar las variantes conserva nombre, stock, código y ventas", async () => {
      const data = input({
        variants: [
          variant(rojo, t40, {
            initialStock: 3,
            sku: `SEP${randomUUID().slice(0, 6)}`,
          }),
          variant(rojo, t41, { initialStock: 1 }),
          variant(negro, t40),
          variant(negro, t41),
        ],
      });
      await saved(data);
      await sell(data.variants[0].productId);
      const before = await rowsOf(data.groupId);
      const res = await ungroupProductsAction(data.groupId);
      expect(res).toMatchObject({ success: true });
      const after = await db().product.findMany({
        where: { id: { in: before.map((r) => r.id) } },
      });
      expect(after).toHaveLength(4);
      for (const row of after) {
        const old = before.find((r) => r.id === row.id)!;
        expect(row).toMatchObject({
          groupId: null,
          variantKey: null,
          name: old.name,
          sku: old.sku,
        });
        expect(Number(row.stock)).toBe(Number(old.stock));
      }
      expect(
        await db().orderItem.count({
          where: { productId: data.variants[0].productId },
        }),
      ).toBe(1);
      expect(
        await db().productGroup.findUnique({ where: { id: data.groupId } }),
      ).toBeNull();
    });

    test("no separa ni elimina un producto de otra empresa ni uno que no existe", async () => {
      const { data } = await created();
      const previous = session.user.companyId;
      session.user.companyId = randomUUID();
      try {
        expect((await ungroupProductsAction(data.groupId)).success).toBe(false);
        expect((await deleteProductGroupAction(data.groupId)).success).toBe(
          false,
        );
        expect(
          (await setProductGroupHiddenAction(data.groupId, true)).success,
        ).toBe(false);
      } finally {
        session.user.companyId = previous;
      }
      expect(await rowsOf(data.groupId)).toHaveLength(4);
      expect((await ungroupProductsAction(randomUUID())).success).toBe(false);
    });

    test("elimina el producto y todas sus variantes cuando ninguna lo impide", async () => {
      const { data } = await created();
      const res = await deleteProductGroupAction(data.groupId);
      expect(res.success).toBe(true);
      expect(await rowsOf(data.groupId)).toHaveLength(0);
      expect(
        await db().productGroup.findUnique({ where: { id: data.groupId } }),
      ).toBeNull();
    });

    test("no elimina el producto si una variante tiene ventas, stock o está en un pack, y dice cuáles", async () => {
      const data = input({
        variants: [
          variant(rojo, t40),
          variant(rojo, t41, { initialStock: 2 }),
          variant(negro, t40),
          variant(negro, t41),
        ],
      });
      await saved(data);
      await sell(data.variants[0].productId);
      await pack(data.variants[2].productId);
      const res = await deleteProductGroupAction(data.groupId);
      expect(res).toMatchObject({
        success: false,
        type: "ProductGroupInvalid",
      });
      const rows = (!res.success && res.rows) || [];
      expect(rows.map((r) => [r.productId, r.field]).sort()).toEqual(
        [
          [data.variants[0].productId, "delete"],
          [data.variants[1].productId, "delete"],
          [data.variants[2].productId, "delete"],
        ].sort(),
      );
      expect(
        rows.find((r) => r.productId === data.variants[0].productId)?.message,
      ).toBe("Rojo / 40 ya tiene ventas. Puedes ocultarla");
      expect(await rowsOf(data.groupId)).toHaveLength(4);
    });

    test("quitar un valor guardado elimina sus variantes cuando cada una se puede eliminar", async () => {
      const { data, result } = await created();
      const keep = data.variants.filter((v) => v.valueIds[0] === rojo);
      const drop = data.variants.filter((v) => v.valueIds[0] === negro);
      const res = await saveProductGroupAction({
        ...data,
        expectedUpdatedAt: result.updatedAt.toISOString(),
        options: [
          { ...color, values: [{ id: rojo, name: "Rojo" }] },
          data.options[1],
        ],
        variants: keep.map((v) => ({ ...v, kind: "existing" as const })),
        deletedProductIds: drop.map((v) => v.productId),
      });
      expect(res).toMatchObject({ success: true, data: { deleted: 2 } });
      const group = await findProductGroupOptions(data.groupId);
      expect(group[0].values.map((v: { name: string }) => v.name)).toEqual([
        "Rojo",
      ]);
    });

    test("quitar un valor guardado con una variante vendida rechaza todo y marca la fila", async () => {
      const { data, result } = await created();
      await sell(data.variants[2].productId);
      const keep = data.variants.filter((v) => v.valueIds[0] === rojo);
      const drop = data.variants.filter((v) => v.valueIds[0] === negro);
      const res = await saveProductGroupAction({
        ...data,
        expectedUpdatedAt: result.updatedAt.toISOString(),
        options: [
          { ...color, values: [{ id: rojo, name: "Rojo" }] },
          data.options[1],
        ],
        variants: keep.map((v) => ({ ...v, kind: "existing" as const })),
        deletedProductIds: drop.map((v) => v.productId),
      });
      expect(res).toMatchObject({
        success: false,
        type: "ProductGroupInvalid",
      });
      expect(!res.success && res.rows).toEqual([
        {
          productId: data.variants[2].productId,
          field: "delete",
          message: "Negro / 40 ya tiene ventas. Puedes ocultarla",
        },
      ]);
      expect(await rowsOf(data.groupId)).toHaveLength(4);
    });

    test("un cajero separa, oculta y elimina; un vendedor no", async () => {
      const [a, b, c] = await Promise.all([created(), created(), created()]);
      session.user.role = "CASHIER";
      try {
        expect(
          (await setProductGroupHiddenAction(a.data.groupId, true)).success,
        ).toBe(true);
        expect((await ungroupProductsAction(b.data.groupId)).success).toBe(
          true,
        );
        expect((await deleteProductGroupAction(c.data.groupId)).success).toBe(
          true,
        );
        session.user.role = "SELLER";
        for (const run of [
          () => setProductGroupHiddenAction(a.data.groupId, false),
          () => ungroupProductsAction(a.data.groupId),
          () => deleteProductGroupAction(a.data.groupId),
        ])
          expect(await run()).toMatchObject({
            success: false,
            type: "AuthorizationError",
          });
      } finally {
        session.user.role = "ADMIN";
      }
    });
  });
});

const findProductGroupOptions = async (groupId: string) =>
  (await db().productGroup.findUniqueOrThrow({ where: { id: groupId } }))
    .options as { values: { name: string }[] }[];

describe("eliminar un producto suelto", () => {
  test("no elimina una variante ni un producto de otra empresa", async () => {
    const before = await db().product.findUnique({
      where: { id: ids.variant },
    });
    const grouped = await find(ids.variant, companyId);
    if (!grouped.success) throw new Error(grouped.message);
    expect((await deleteProduct(grouped.data)).success).toBe(false);
    expect(
      await db().product.findUnique({ where: { id: ids.variant } }),
    ).toEqual(before);

    const loose = await find(ids.gorra, companyId);
    if (!loose.success) throw new Error(loose.message);
    expect(
      (await deleteProduct({ ...loose.data, companyId: randomUUID() })).success,
    ).toBe(false);
    expect(
      await db().product.findUnique({ where: { id: ids.gorra } }),
    ).not.toBeNull();
  });
});
