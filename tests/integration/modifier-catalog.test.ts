import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  findCatalogModifier,
  findManagedModifiersByRefs,
  findSaleModifiers,
  listCatalogModifiers,
} from "@/modifier/db_repository";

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
