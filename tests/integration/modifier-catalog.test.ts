import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { saveModifier } from "@/modifier/actions";
import { create, update } from "@/product/db_repository";
import {
  DishProductType,
  PackageProductType,
  SingleProductType,
  UNIT_UNIT_TYPE,
  type DishProduct,
  type PackageProduct,
  type SingleProduct,
} from "@/product/types";
import {
  findProductModifierIds,
  saveCatalogModifier,
  setProductModifiers,
} from "@/modifier/db_repository";
import {
  findCatalogModifier,
  findManagedModifiersByRefs,
  findSaleModifiers,
  listCatalogModifiers,
} from "@/modifier/db_repository";

const session = vi.hoisted(() => ({
  user: { id: "u", name: "U", email: "u@x.test", companyId: "", role: "ADMIN", active: true },
}));

// Las acciones de sesión: se prueba la acción real con un usuario fijo.
vi.mock("@/authorization/server", () => ({
  protectedAction:
    (_guard: unknown, fn: (user: unknown, ...args: unknown[]) => unknown) =>
    (...args: unknown[]) =>
      fn(session.user, ...args),
}));

const db = () => prisma();
const ids = {
  company: randomUUID(),
  other: randomUUID(),
  productA: randomUUID(),
  productB: randomUUID(),
  otherProduct: randomUUID(),
};
const companyIds = [ids.company, ids.other];

async function createModifier(
  companyId: string,
  name: string,
  extra: Partial<Prisma.ModifierUncheckedCreateInput> = {},
) {
  return db().modifier.create({
    data: { id: randomUUID(), companyId, name, ...extra },
  });
}

const createOption = (
  companyId: string,
  modifierId: string,
  extra: Partial<Prisma.ModifierOptionUncheckedCreateInput> = {},
) =>
  db().modifierOption.create({
    data: { id: randomUUID(), companyId, modifierId, name: "Opción", ...extra },
  });

const uniqueViolation = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (e) => e,
  );
  expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  expect((error as Prisma.PrismaClientKnownRequestError).code).toBe("P2002");
};

beforeAll(async () => {
  await db().company.createMany({
    data: companyIds.map((id) => ({ id, address: "QA" })),
  });
  await db().product.createMany({
    data: [
      [ids.productA, ids.company, "Producto A"],
      [ids.productB, ids.company, "Producto B"],
      [ids.otherProduct, ids.other, "Producto ajeno"],
    ].map(([id, companyId, name]) => ({
      id,
      companyId,
      name,
      description: "",
      price: 10,
    })),
  });
});

afterAll(async () => {
  // Las opciones tienen Restrict hacia su modificador: se borran primero.
  await db().modifierOption.deleteMany({
    where: { companyId: { in: companyIds } },
  });
  await db().company.deleteMany({ where: { id: { in: companyIds } } });
});

describe("restricciones del catálogo de modificadores", () => {
  test("el índice parcial impide dos opciones implícitas activas en un modificador", async () => {
    const modifier = await createModifier(
      ids.company,
      "Extra queso (implícita)",
    );
    await createOption(ids.company, modifier.id, {
      implicit: true,
      cost: 3,
    });

    await uniqueViolation(
      createOption(ids.company, modifier.id, { implicit: true, cost: 4 }),
    );
    // Una implícita inactiva, o una opción normal, no chocan.
    await createOption(ids.company, modifier.id, {
      implicit: true,
      active: false,
    });
    await createOption(ids.company, modifier.id, { implicit: false });
    // Otro modificador puede tener su propia implícita activa.
    const second = await createModifier(ids.company, "Sin papas (implícita)");
    await createOption(ids.company, second.id, { implicit: true, cost: -2 });
  });

  test("dos modificadores activos del ERP con el mismo nombre, sin distinguir mayúsculas, fallan por el índice parcial", async () => {
    await createModifier(ids.company, "Salsas");
    await uniqueViolation(createModifier(ids.company, "SALSAS"));
  });

  test("el nombre repetido es válido si uno está inactivo, es gestionado o es de otra empresa", async () => {
    await createModifier(ids.company, "Término", { active: false });
    await createModifier(ids.company, "término");
    await createModifier(ids.company, "TÉRMINO-x");
    await createModifier(ids.company, "Término", {
      externalRef: `ref-${randomUUID()}`,
    });
    await createModifier(ids.other, "Término");
    // Reactivar el inactivo choca con el activo del mismo nombre.
    const inactive = await createModifier(ids.company, "Guarnición", {
      active: false,
    });
    await createModifier(ids.company, "Guarnición");
    await uniqueViolation(
      db().modifier.update({
        where: { id: inactive.id },
        data: { active: true },
      }),
    );
  });

  test("la referencia externa de un modificador es única por empresa y la de una opción por modificador", async () => {
    const ref = `ref-${randomUUID()}`;
    const modifier = await createModifier(ids.company, "Gestionado 1", {
      externalRef: ref,
    });
    await uniqueViolation(
      createModifier(ids.company, "Gestionado 2", { externalRef: ref }),
    );
    await createModifier(ids.other, "Gestionado 1", { externalRef: ref });

    await createOption(ids.company, modifier.id, { externalRef: "opt-1" });
    await uniqueViolation(
      createOption(ids.company, modifier.id, { externalRef: "opt-1" }),
    );
    const another = await createModifier(ids.company, "Gestionado 3", {
      externalRef: `ref-${randomUUID()}`,
    });
    await createOption(ids.company, another.id, { externalRef: "opt-1" });
  });
});

describe("lecturas del catálogo de modificadores", () => {
  test("findSaleModifiers conserva el orden de la ficha y trae las opciones, también las inactivas", async () => {
    const first = await createModifier(ids.company, "Lectura primero");
    const second = await createModifier(ids.company, "Lectura segundo", {
      minSelect: 1,
      maxSelect: 1,
    });
    await createOption(ids.company, second.id, {
      name: "B",
      sortOrder: 2,
      cost: 1.5,
    });
    await createOption(ids.company, second.id, { name: "A", sortOrder: 1 });
    await createOption(ids.company, second.id, {
      name: "Inactiva",
      sortOrder: 3,
      active: false,
    });
    // Se asignan al revés del orden de creación.
    await db().productModifier.createMany({
      data: [
        {
          productId: ids.productA,
          modifierId: second.id,
          companyId: ids.company,
          sortOrder: 0,
        },
        {
          productId: ids.productA,
          modifierId: first.id,
          companyId: ids.company,
          sortOrder: 1,
        },
        {
          productId: ids.productB,
          modifierId: second.id,
          companyId: ids.company,
          sortOrder: 0,
        },
      ],
    });

    const result = await findSaleModifiers(ids.company, [
      ids.productA,
      ids.productB,
      ids.productA,
    ]);

    const ofA = result.filter((m) => m.productId === ids.productA);
    expect(ofA.map((m) => m.name)).toEqual([
      "Lectura segundo",
      "Lectura primero",
    ]);
    const secondOfA = ofA[0];
    expect(secondOfA.minSelect).toBe(1);
    expect(secondOfA.maxSelect).toBe(1);
    expect(secondOfA.options.map((o) => [o.name, o.active])).toEqual([
      ["A", true],
      ["B", true],
      ["Inactiva", false],
    ]);
    expect(secondOfA.options[1].cost.toString()).toBe("1.5");
    expect(result.filter((m) => m.productId === ids.productB)).toHaveLength(1);
  });

  test("findSaleModifiers no devuelve nada de otra empresa ni sin productos", async () => {
    expect(await findSaleModifiers(ids.company, [])).toEqual([]);
    expect(await findSaleModifiers(ids.other, [ids.productA])).toEqual([]);
  });

  test("findManagedModifiersByRefs devuelve solo los gestionados de la empresa con sus productos", async () => {
    const ref = `ref-${randomUUID()}`;
    const managed = await createModifier(ids.company, "Gestionado lectura", {
      externalRef: ref,
    });
    const erp = await createModifier(ids.company, "Del ERP lectura");
    await db().productModifier.createMany({
      data: [ids.productB, ids.productA].map((productId, index) => ({
        productId,
        modifierId: managed.id,
        companyId: ids.company,
        sortOrder: index,
      })),
    });

    const found = await findManagedModifiersByRefs(ids.company, [
      ref,
      ref,
      "no-existe",
    ]);
    expect(found).toHaveLength(1);
    expect(found[0].id).toBe(managed.id);
    expect(found[0].externalRef).toBe(ref);
    expect(found[0].productIds).toEqual([ids.productB, ids.productA]);
    expect(await findManagedModifiersByRefs(ids.other, [ref])).toEqual([]);
    expect(await findManagedModifiersByRefs(ids.company, [])).toEqual([]);
    expect(erp.externalRef).toBeNull();
  });

  test("listCatalogModifiers cuenta productos y findCatalogModifier acota por empresa", async () => {
    const modifier = await createModifier(ids.other, "Catálogo ajeno");
    await db().productModifier.create({
      data: {
        productId: ids.otherProduct,
        modifierId: modifier.id,
        companyId: ids.other,
      },
    });

    const catalog = await listCatalogModifiers(ids.other);
    const row = catalog.find((m) => m.id === modifier.id);
    expect(row?.productCount).toBe(1);
    expect(row?.updatedAt).toBeInstanceOf(Date);
    expect(catalog.every((m) => m.id !== undefined)).toBe(true);
    const ownCatalog = await listCatalogModifiers(ids.company);
    expect(ownCatalog.find((m) => m.id === modifier.id)).toBeUndefined();

    expect((await findCatalogModifier(ids.other, modifier.id))?.name).toBe(
      "Catálogo ajeno",
    );
    expect(await findCatalogModifier(ids.company, modifier.id)).toBeNull();
  });

  test("asignar a un producto un modificador de otra empresa no aparece en su lectura", async () => {
    const foreign = await createModifier(ids.other, "Ajeno asignado");
    await db().productModifier.create({
      data: {
        productId: ids.productA,
        modifierId: foreign.id,
        companyId: ids.other,
      },
    });
    const result = await findSaleModifiers(ids.company, [ids.productA]);
    expect(result.find((m) => m.id === foreign.id)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// T11: escrituras de sesión del catálogo y asignación desde la ficha.
// ---------------------------------------------------------------------------

const session11 = {
  company: randomUUID(),
  other: randomUUID(),
};
const sessionCompanies = [session11.company, session11.other];
const sessionProducts: string[] = [];

const form = (overrides: Record<string, unknown> = {}) => ({
  name: "Extra queso",
  kind: "single" as const,
  cost: "3.00",
  options: [],
  minSelect: 0,
  maxSelect: 1,
  active: true,
  ...overrides,
});

const optionsForm = (overrides: Record<string, unknown> = {}) =>
  form({
    name: "Salsas",
    kind: "options",
    cost: undefined,
    options: [
      { name: "Mayonesa", cost: "1.00", active: true },
      { name: "Ají", cost: "1.50", active: true },
    ],
    minSelect: 0,
    maxSelect: 2,
    ...overrides,
  });

const modifierRow = (id: string) =>
  db().modifier.findUniqueOrThrow({ where: { id }, include: { options: true } });

async function newProduct(companyId: string, name: string) {
  const id = randomUUID();
  await db().product.create({
    data: { id, companyId, name, description: "", price: 10 },
  });
  if (companyId === session11.company) sessionProducts.push(id);
  return id;
}

const assignmentsOf = (productId: string) =>
  db().productModifier.findMany({
    where: { productId },
    orderBy: [{ sortOrder: "asc" }, { modifierId: "asc" }],
  });

beforeAll(async () => {
  session.user.companyId = session11.company;
  await db().company.createMany({
    data: sessionCompanies.map((id) => ({ id, address: "QA" })),
  });
});

afterAll(async () => {
  await db().orderItemModifier.deleteMany({
    where: { companyId: { in: sessionCompanies } },
  });
  await db().orderItem.deleteMany({
    where: { order: { companyId: { in: sessionCompanies } } },
  });
  await db().order.deleteMany({
    where: { companyId: { in: sessionCompanies } },
  });
  await db().modifierOption.deleteMany({
    where: { companyId: { in: sessionCompanies } },
  });
  await db().productModifier.deleteMany({
    where: { product: { companyId: { in: sessionCompanies } } },
  });
  await db().product.deleteMany({ where: { companyId: { in: sessionCompanies } } });
  await db().kitchen.deleteMany({ where: { companyId: { in: sessionCompanies } } });
  await db().company.deleteMany({ where: { id: { in: sessionCompanies } } });
});


describe("catálogo de modificadores: escrituras de sesión", () => {
  test("crea un costo único y un modificador con opciones y los lista con su conteo", async () => {
    const queso = await saveModifier(form({ name: "Queso listado" }));
    const salsas = await saveModifier(optionsForm({ name: "Salsas listadas" }));
    expect(queso.success && salsas.success).toBe(true);
    if (!queso.success || !salsas.success) return;

    expect(queso.data).toMatchObject({ kind: "single", cost: "3.00", productCount: 0 });
    expect(salsas.data.kind).toBe("options");
    expect(salsas.data.options.map((o) => o.name)).toEqual(["Mayonesa", "Ají"]);
    const listed = await findCatalogModifier(session11.company, queso.data.id);
    expect(listed?.options.filter((o) => o.implicit)).toHaveLength(1);
  });

  test("rechaza un segundo modificador activo con el mismo nombre", async () => {
    await saveModifier(form({ name: "Repetido" }));
    const second = await saveModifier(form({ name: "  repetido " }));
    expect(second).toMatchObject({
      success: false,
      message: "Ya hay un modificador con ese nombre",
      field: "name",
    });
    const rows = await db().modifier.count({
      where: { companyId: session11.company, name: { equals: "Repetido", mode: "insensitive" } },
    });
    expect(rows).toBe(1);
  });

  test("dos guardados simultáneos con el mismo nombre dejan uno y el otro recibe el mensaje de nombre repetido", async () => {
    const results = await Promise.all(
      [1, 2, 3].map(() => saveModifier(form({ name: "Carrera de nombres" }))),
    );
    expect(results.filter((r) => r.success)).toHaveLength(1);
    for (const failed of results.filter((r) => !r.success)) {
      expect(failed).toMatchObject({
        message: "Ya hay un modificador con ese nombre",
        field: "name",
      });
    }
    const rows = await db().modifier.count({
      where: { companyId: session11.company, name: "Carrera de nombres" },
    });
    expect(rows).toBe(1);
  });

  test("exige al menos dos opciones activas y no guarda nada", async () => {
    const result = await saveModifier(
      optionsForm({
        name: "Una sola",
        options: [{ name: "Única", cost: "0", active: true }],
      }),
    );
    expect(result).toMatchObject({
      success: false,
      message: "Agrega al menos dos opciones",
      field: "options",
    });
    expect(
      await db().modifier.count({ where: { companyId: session11.company, name: "Una sola" } }),
    ).toBe(0);
  });

  test("rechaza desactivar una opción que deja el mínimo por encima de las activas", async () => {
    const created = await saveModifier(
      optionsForm({
        name: "Punto de cocción",
        options: [
          { name: "Jugoso", cost: "0", active: true },
          { name: "Medio", cost: "0", active: true },
          { name: "Bien cocido", cost: "0", active: true },
        ],
        minSelect: 3,
        maxSelect: null,
      }),
    );
    if (!created.success) throw new Error(created.message);
    const result = await saveModifier(
      optionsForm({
        id: created.data.id,
        expectedUpdatedAt: created.data.updatedAt,
        name: "Punto de cocción",
        options: created.data.options.map((o, i) => ({
          id: o.id,
          name: o.name,
          cost: o.cost,
          active: i !== 2,
        })),
        minSelect: 3,
        maxSelect: null,
      }),
    );
    expect(result).toMatchObject({
      success: false,
      field: "minSelect",
      message:
        "El mínimo (3) no puede superar las opciones activas (2). Baja el mínimo o reactiva una opción",
    });
    const row = await modifierRow(created.data.id);
    expect(row.options.every((o) => o.active)).toBe(true);
  });

  test("guardar con una versión vieja responde ModifierChanged y no guarda nada", async () => {
    const created = await saveModifier(form({ name: "Versionado" }));
    if (!created.success) throw new Error(created.message);
    const first = await saveModifier(
      form({ id: created.data.id, expectedUpdatedAt: created.data.updatedAt, name: "Versionado", cost: "4.00" }),
    );
    expect(first.success).toBe(true);

    const stale = await saveModifier(
      form({ id: created.data.id, expectedUpdatedAt: created.data.updatedAt, name: "Versionado", cost: "9.00" }),
    );
    expect(stale).toMatchObject({
      success: false,
      type: "ModifierChanged",
      message:
        "Este modificador cambió mientras lo editabas. Recarga para ver la versión actual y vuelve a aplicar tus cambios",
    });
    const row = await modifierRow(created.data.id);
    expect(row.options.find((o) => o.implicit)?.cost.toString()).toBe("4");
  });

  test("cada guardado toca updatedAt aunque nada cambie", async () => {
    const created = await saveModifier(form({ name: "Sin cambios" }));
    if (!created.success) throw new Error(created.message);
    await new Promise((resolve) => setTimeout(resolve, 15));
    const again = await saveModifier(
      form({ id: created.data.id, expectedUpdatedAt: created.data.updatedAt, name: "Sin cambios" }),
    );
    if (!again.success) throw new Error(again.message);
    expect(again.data.updatedAt).not.toBe(created.data.updatedAt);
    expect(again.data.options).toEqual(created.data.options);
  });

  test("★ pasar un modificador de sin opciones a con opciones no altera pedidos ya vendidos", async () => {
    const created = await saveModifier(form({ name: "Extra vendido" }));
    if (!created.success) throw new Error(created.message);
    const productId = await newProduct(session11.company, "Producto vendido");
    const implicit = (await modifierRow(created.data.id)).options.find((o) => o.implicit)!;

    const order = await db().order.create({
      data: {
        companyId: session11.company,
        discountAmount: 0,
        netTotal: 13,
        total: 13,
        status: "COMPLETED",
        orderItems: {
          create: {
            productId,
            quantity: 1,
            discountAmount: 0,
            netTotal: 13,
            total: 13,
            productPrice: 13,
            modifiers: {
              create: {
                companyId: session11.company,
                modifierId: created.data.id,
                optionId: implicit.id,
                modifierName: "Extra vendido",
                optionName: null,
                quantity: 1,
                cost: 3,
              },
            },
          },
        },
      },
      include: { orderItems: { include: { modifiers: true } } },
    });
    const before = order.orderItems[0].modifiers[0];

    const changed = await saveModifier(
      optionsForm({
        id: created.data.id,
        expectedUpdatedAt: created.data.updatedAt,
        name: "Extra vendido",
      }),
    );
    expect(changed.success).toBe(true);

    const after = await db().orderItemModifier.findUniqueOrThrow({ where: { id: before.id } });
    expect(after).toEqual(before);
    const row = await modifierRow(created.data.id);
    expect(row.options.find((o) => o.implicit)?.active).toBe(false);
  });

  test("★ un modificador gestionado por un cliente no se edita desde acciones de sesión", async () => {
    const managed = await createModifier(session11.company, "Salsas de la tienda", {
      externalRef: "ext-salsas",
    });
    const implicit = await createOption(session11.company, managed.id, {
      name: "Salsas de la tienda",
      implicit: true,
      cost: 2,
    });
    const before = await modifierRow(managed.id);

    process.env["INTEGRATION_NAME"] = "Tienda Web";
    try {
      const result = await saveModifier(
        form({
          id: managed.id,
          expectedUpdatedAt: managed.updatedAt.toISOString(),
          name: "Renombrado",
          cost: "9.00",
          active: false,
        }),
      );
      expect(result).toMatchObject({
        success: false,
        type: "ManagedExternally",
        message: "Lo administra una integración externa (Tienda Web)",
      });
      delete process.env["INTEGRATION_NAME"];
      const withoutName = await saveModifier(
        form({ id: managed.id, expectedUpdatedAt: managed.updatedAt.toISOString(), name: "x" }),
      );
      expect(withoutName).toMatchObject({
        type: "ManagedExternally",
        message: "Lo administra una integración externa",
      });
    } finally {
      delete process.env["INTEGRATION_NAME"];
    }

    const after = await modifierRow(managed.id);
    expect(after).toEqual(before);
    expect(after.options[0].cost.toString()).toBe(implicit.cost.toString());
  });

  test("un modificador de otra empresa no se edita", async () => {
    const foreign = await createModifier(session11.other, "Ajeno editable");
    const result = await saveModifier(
      form({ id: foreign.id, expectedUpdatedAt: foreign.updatedAt.toISOString(), name: "Robado" }),
    );
    expect(result.success).toBe(false);
    expect((await modifierRow(foreign.id)).name).toBe("Ajeno editable");
  });

  test("saveCatalogModifier no borra: las opciones que ya no vienen quedan inactivas", async () => {
    const created = await saveModifier(optionsForm({ name: "Sin borrar" }));
    if (!created.success) throw new Error(created.message);
    const [mayo, aji] = created.data.options;
    const edited = await saveModifier(
      optionsForm({
        id: created.data.id,
        expectedUpdatedAt: created.data.updatedAt,
        name: "Sin borrar",
        options: [
          { id: aji.id, name: aji.name, cost: aji.cost, active: true },
          { name: "Chimichurri", cost: "2", active: true },
        ],
        maxSelect: 2,
      }),
    );
    expect(edited.success).toBe(true);
    const row = await modifierRow(created.data.id);
    expect(row.options.find((o) => o.id === mayo.id)?.active).toBe(false);
    expect(row.options.filter((o) => o.active).map((o) => o.name).sort()).toEqual(["Ají", "Chimichurri"]);
  });
});

describe("asignación de modificadores a un producto", () => {
  const modifiers: Record<string, string> = {};

  beforeAll(async () => {
    for (const name of ["Punto", "Queso", "Papas", "Bebida"]) {
      modifiers[name] = (await createModifier(session11.company, `Asignable ${name}`)).id;
    }
  });

  test("el orden de las asignaciones se conserva al reabrir la ficha", async () => {
    const productId = await newProduct(session11.company, "Producto ordenado");
    const wanted = [modifiers["Papas"], modifiers["Punto"], modifiers["Queso"]];
    const result = await db().$transaction((tx) =>
      setProductModifiers(session11.company, productId, wanted, tx),
    );
    expect(result).toMatchObject({ success: true, data: { modifierIds: wanted } });
    expect(await findProductModifierIds(session11.company, productId)).toEqual(wanted);

    const reordered = [modifiers["Queso"], modifiers["Papas"]];
    await db().$transaction((tx) => setProductModifiers(session11.company, productId, reordered, tx));
    expect(await findProductModifierIds(session11.company, productId)).toEqual(reordered);
  });

  test("las asignaciones gestionadas van primero, con candado y sin quitar", async () => {
    const productId = await newProduct(session11.company, "Producto con gestionado");
    const managed = await createModifier(session11.company, "Gestionado fijo", {
      externalRef: "ext-fijo",
      sortOrder: 5,
    });
    await db().productModifier.create({
      data: { productId, modifierId: managed.id, companyId: session11.company, sortOrder: 5 },
    });

    await db().$transaction((tx) =>
      setProductModifiers(session11.company, productId, [modifiers["Queso"], modifiers["Punto"]], tx),
    );
    expect(await findProductModifierIds(session11.company, productId)).toEqual([
      managed.id,
      modifiers["Queso"],
      modifiers["Punto"],
    ]);

    // Vaciar la lista del ERP conserva lo gestionado, aunque el cliente lo incluya o no.
    await db().$transaction((tx) => setProductModifiers(session11.company, productId, [], tx));
    expect(await findProductModifierIds(session11.company, productId)).toEqual([managed.id]);
    await db().$transaction((tx) =>
      setProductModifiers(session11.company, productId, [managed.id, modifiers["Papas"]], tx),
    );
    expect(await findProductModifierIds(session11.company, productId)).toEqual([
      managed.id,
      modifiers["Papas"],
    ]);
  });

  test("desactivar y reactivar un modificador conserva sus asignaciones", async () => {
    const created = await saveModifier(form({ name: "Se apaga y se prende" }));
    if (!created.success) throw new Error(created.message);
    const productId = await newProduct(session11.company, "Producto con apagado");
    await db().$transaction((tx) =>
      setProductModifiers(session11.company, productId, [created.data.id], tx),
    );

    const off = await saveModifier(
      form({ id: created.data.id, expectedUpdatedAt: created.data.updatedAt, name: "Se apaga y se prende", active: false }),
    );
    if (!off.success) throw new Error(off.message);
    expect(await findProductModifierIds(session11.company, productId)).toEqual([created.data.id]);

    // Guardar la ficha con la asignación inactiva ya existente no la rechaza.
    const kept = await db().$transaction((tx) =>
      setProductModifiers(session11.company, productId, [created.data.id], tx),
    );
    expect(kept.success).toBe(true);

    const on = await saveModifier(
      form({ id: created.data.id, expectedUpdatedAt: off.data.updatedAt, name: "Se apaga y se prende", active: true }),
    );
    expect(on.success).toBe(true);
    expect(await findProductModifierIds(session11.company, productId)).toEqual([created.data.id]);
  });

  test("rechaza un modificador nuevo inactivo, gestionado o de otra empresa sin guardar nada", async () => {
    const productId = await newProduct(session11.company, "Producto rechazos");
    const inactive = await createModifier(session11.company, "Inactivo nuevo", { active: false });
    const managed = await createModifier(session11.company, "Gestionado nuevo", { externalRef: "ext-nuevo" });
    const foreign = await createModifier(session11.other, "Ajeno nuevo");

    const result = await db().$transaction((tx) =>
      setProductModifiers(
        session11.company,
        productId,
        [modifiers["Queso"], inactive.id, managed.id, foreign.id],
        tx,
      ),
    );
    expect(result).toMatchObject({
      success: false,
      type: "ModifierUnavailable",
      message: "Este modificador ya no se puede asignar",
    });
    if (result.success || result.type !== "ModifierUnavailable") return;
    expect([...result.modifierIds].sort()).toEqual([inactive.id, managed.id, foreign.id].sort());
    expect(await assignmentsOf(productId)).toHaveLength(0);
  });

  test("guardar un producto con dos modificadores del mismo nombre no guarda nada", async () => {
    const productId = await newProduct(session11.company, "Producto con nombre repetido");
    const managed = await createModifier(session11.company, "Salsas", { externalRef: "ext-salsas-dup" });
    await db().productModifier.create({
      data: { productId, modifierId: managed.id, companyId: session11.company, sortOrder: 0 },
    });
    const erp = await createModifier(session11.company, "SALSAS");

    const result = await db().$transaction((tx) =>
      setProductModifiers(session11.company, productId, [modifiers["Queso"], erp.id], tx),
    );
    expect(result).toMatchObject({
      success: false,
      type: "DuplicateModifierName",
      message: "Este producto ya tiene un modificador llamado «SALSAS». Cambia el nombre de uno de los dos",
    });
    expect(await findProductModifierIds(session11.company, productId)).toEqual([managed.id]);
  });
});

describe("producto con asignaciones en una sola transacción", () => {
  const single = (overrides: Partial<SingleProduct> = {}): SingleProduct => ({
    companyId: session11.company,
    type: SingleProductType,
    name: "Hamburguesa clásica",
    price: 25,
    purchasePrice: 10,
    unitType: UNIT_UNIT_TYPE,
    stock: 5,
    description: "",
    photos: [],
    categories: [],
    hidden: false,
    ...overrides,
  });

  test("crea el producto con sus asignaciones en orden", async () => {
    const a = (await createModifier(session11.company, "Crea A")).id;
    const b = (await createModifier(session11.company, "Crea B")).id;
    const result = await create(single({ name: "Creado con modificadores", modifierIds: [b, a] }));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(await findProductModifierIds(session11.company, result.data.id!)).toEqual([b, a]);
      });

  test("una falla de setProductModifiers al crear no deja el producto, sus ítems de paquete ni asignaciones", async () => {
    const child = await newProduct(session11.company, "Hijo del paquete");
    const good = (await createModifier(session11.company, "Crea bueno")).id;
    const bad = (await createModifier(session11.company, "Crea inactivo", { active: false })).id;
    const packageId = randomUUID();
    const pack: PackageProduct = {
      companyId: session11.company,
      type: PackageProductType,
      id: packageId,
      name: "Paquete que no se crea",
      price: 40,
      description: "",
      photos: [],
      categories: [],
      hidden: false,
      productItems: [
        { id: randomUUID(), productId: child, productName: "Hijo", quantity: 2 },
      ],
      modifierIds: [good, bad],
    };

    const result = await create(pack);
    expect(result).toMatchObject({ success: false, type: "ModifierUnavailable", modifierIds: [bad] });
    expect(await db().product.count({ where: { companyId: session11.company, name: "Paquete que no se crea" } })).toBe(0);
    expect(await db().packageItem.count({ where: { parentProductId: packageId } })).toBe(0);
    expect(await db().productModifier.count({ where: { modifierId: { in: [good, bad] } } })).toBe(0);
  });

  test("al editar, una falla deja el producto como estaba", async () => {
    const created = await create(single({ name: "Antes de editar", modifierIds: [] }));
    if (!created.success) throw new Error(created.message);
    const productId = created.data.id!;
    const bad = (await createModifier(session11.company, "Edita inactivo", { active: false })).id;

    const result = await update({
      ...(created.data as SingleProduct),
      name: "Después de editar",
      price: 99,
      modifierIds: [bad],
    });
    expect(result).toMatchObject({ success: false, type: "ModifierUnavailable" });
    const row = await db().product.findUniqueOrThrow({ where: { id: productId } });
    expect(row.name).toBe("Antes de editar");
    expect(row.price.toString()).toBe("25");
  });

  test("editar con modifierIds ausente no toca las asignaciones y con lista vacía solo quita las del ERP", async () => {
    const m = (await createModifier(session11.company, "Edita ausente")).id;
    const created = await create(single({ name: "Editable", modifierIds: [m] }));
    if (!created.success) throw new Error(created.message);
    const productId = created.data.id!;
    const base = { ...(created.data as SingleProduct), modifierIds: undefined };

    expect((await update({ ...base, name: "Editable 2" })).success).toBe(true);
    expect(await findProductModifierIds(session11.company, productId)).toEqual([m]);

    expect((await update({ ...base, name: "Editable 3", modifierIds: [] })).success).toBe(true);
    expect(await findProductModifierIds(session11.company, productId)).toEqual([]);
  });

  test("un modificador de otra empresa no se asigna al crear ni al editar", async () => {
    const foreign = (await createModifier(session11.other, "Ajeno al crear")).id;
    const result = await create(single({ name: "Con ajeno", modifierIds: [foreign] }));
    expect(result).toMatchObject({ success: false, type: "ModifierUnavailable" });
    expect(await db().product.count({ where: { companyId: session11.company, name: "Con ajeno" } })).toBe(0);
  });

  test("un plato con modificadores se crea en la transacción Serializable con su cocina activa", async () => {
    const kitchen = await db().kitchen.create({
      data: { companyId: session11.company, name: `Cocina ${randomUUID()}`, status: "ACTIVE" },
    });
    const m = (await createModifier(session11.company, "Plato activo")).id;
    const dish: DishProduct = {
      companyId: session11.company,
      type: DishProductType,
      name: "Plato con modificador",
      price: 30,
      description: "",
      photos: [],
      categories: [],
      hidden: false,
      kitchenId: kitchen.id,
      modifierIds: [m],
    };

    const result = await create(dish);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(await findProductModifierIds(session11.company, result.data.id!)).toEqual([m]);
  });

  test("un plato con un modificador inactivo no deja el producto", async () => {
    const kitchen = await db().kitchen.create({
      data: { companyId: session11.company, name: `Cocina ${randomUUID()}`, status: "ACTIVE" },
    });
    const bad = (await createModifier(session11.company, "Plato inactivo", { active: false })).id;
    const result = await create({
      companyId: session11.company,
      type: DishProductType,
      name: "Plato que no se crea",
      price: 30,
      description: "",
      photos: [],
      categories: [],
      hidden: false,
      kitchenId: kitchen.id,
      modifierIds: [bad],
    } satisfies DishProduct);

    expect(result).toMatchObject({ success: false, type: "ModifierUnavailable", modifierIds: [bad] });
    expect(await db().product.count({ where: { companyId: session11.company, name: "Plato que no se crea" } })).toBe(0);
    expect(await db().productModifier.count({ where: { modifierId: bad } })).toBe(0);
  });

  test("sin modifierIds, create y update siguen como hoy", async () => {
    const created = await create(single({ name: "Como hoy" }));
    expect(created.success).toBe(true);
    if (!created.success) return;
    const updated = await update({ ...(created.data as SingleProduct), name: "Como hoy 2" });
    expect(updated.success).toBe(true);
  });
});
