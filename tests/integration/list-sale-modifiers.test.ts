import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getSession: mocks.getSession }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import prisma from "@/lib/prisma";
import { listSaleModifiers } from "@/modifier/sale-actions";
import {
  createFixture,
  type RestaurantFixture,
} from "./helpers/restaurant-fixture";

let f: RestaurantFixture;
const db = () => prisma();

const otherCompany = randomUUID();
const ids = {
  punto: randomUUID(),
  jugoso: randomUUID(),
  cocido: randomUUID(),
  cubiertos: randomUUID(),
  cubiertosOpt: randomUUID(),
  salsas: randomUUID(),
  mayo: randomUUID(),
  aji: randomUUID(),
  inactivo: randomUUID(),
  inactivoOpt: randomUUID(),
  ajeno: randomUUID(),
  ajenoOpt: randomUUID(),
};

async function modifier(
  id: string,
  companyId: string,
  data: { name: string; minSelect?: number; maxSelect?: number | null; active?: boolean },
  options: { id: string; name: string; cost: number; implicit?: boolean; active?: boolean; sortOrder?: number }[],
) {
  await db().modifier.create({ data: { id, companyId, ...data } });
  for (const option of options) {
    await db().modifierOption.create({
      data: { companyId, modifierId: id, sortOrder: 0, ...option },
    });
  }
}

beforeAll(async () => {
  f = await createFixture("list-sale-modifiers");
  await db().company.create({
    data: { id: otherCompany, address: "QA", active: true },
  });
  await modifier(ids.punto, f.ids.company, { name: "Punto de cocción", minSelect: 1, maxSelect: 1 }, [
    { id: ids.jugoso, name: "Jugoso", cost: 0, sortOrder: 0 },
    { id: ids.cocido, name: "Bien cocido", cost: 0, sortOrder: 1 },
  ]);
  await modifier(ids.cubiertos, f.ids.company, { name: "Cubiertos", minSelect: 1, maxSelect: 1 }, [
    { id: ids.cubiertosOpt, name: "Cubiertos", cost: 0.5, implicit: true },
  ]);
  await modifier(ids.salsas, f.ids.company, { name: "Salsas", minSelect: 0, maxSelect: 2 }, [
    { id: ids.mayo, name: "Mayonesa", cost: 1, sortOrder: 0 },
    { id: ids.aji, name: "Ají", cost: 1.5, sortOrder: 1, active: false },
  ]);
  await modifier(ids.inactivo, f.ids.company, { name: "Inactivo", active: false }, [
    { id: ids.inactivoOpt, name: "Inactivo", cost: 1, implicit: true },
  ]);
  await modifier(ids.ajeno, otherCompany, { name: "Ajeno" }, [
    { id: ids.ajenoOpt, name: "Ajeno", cost: 1, implicit: true },
  ]);

  const assign = (productId: string, modifierId: string, sortOrder: number, companyId = f.ids.company) =>
    db().productModifier.create({ data: { companyId, productId, modifierId, sortOrder } });
  // Producto A: punto, luego salsas (el orden de la ficha). Producto B: solo cubiertos.
  await assign(f.ids.productA, ids.salsas, 1);
  await assign(f.ids.productA, ids.punto, 0);
  await assign(f.ids.productB, ids.cubiertos, 0);
  await assign(f.ids.productB, ids.inactivo, 1);
  await assign(f.ids.productA, ids.ajeno, 2, otherCompany);
});

afterAll(async () => {
  await db().productModifier.deleteMany({ where: { companyId: { in: [f.ids.company, otherCompany] } } });
  await db().modifierOption.deleteMany({ where: { companyId: { in: [f.ids.company, otherCompany] } } });
  await db().modifier.deleteMany({ where: { companyId: { in: [f.ids.company, otherCompany] } } });
  await db().company.delete({ where: { id: otherCompany } });
  await f.destroy();
});

beforeEach(() => {
  mocks.getSession.mockResolvedValue({ user: f.user("waiter") });
});

describe("listSaleModifiers", () => {
  test("cada modificador activo viaja con sus opciones activas y el orden de la ficha", async () => {
    const result = await listSaleModifiers();
    if (!result.success) throw new Error(result.message);
    const { modifiers, products } = result.data;

    expect(products[f.ids.productA].modifierIds).toEqual([ids.punto, ids.salsas]);
    expect(modifiers[ids.punto].options.map((o) => o.name)).toEqual(["Jugoso", "Bien cocido"]);
    // La opción inactiva no viaja.
    expect(modifiers[ids.salsas].options.map((o) => o.name)).toEqual(["Mayonesa"]);
    expect(modifiers[ids.salsas]).toMatchObject({ minSelect: 0, maxSelect: 2 });
    expect(modifiers[ids.punto].options[0].cost).toBe(0);
  });

  test("un producto con solo «Siempre incluido» no necesita el selector", async () => {
    const result = await listSaleModifiers();
    if (!result.success) throw new Error(result.message);
    const { products, modifiers } = result.data;

    expect(products[f.ids.productA].needsSelector).toBe(true);
    expect(products[f.ids.productB]).toEqual({
      modifierIds: [ids.cubiertos],
      needsSelector: false,
    });
    expect(modifiers[ids.cubiertos].options[0]).toMatchObject({ implicit: true, cost: 0.5 });
    expect(products[f.ids.productC]).toBeUndefined();
  });

  test("no lista modificadores inactivos ni de otra empresa", async () => {
    const result = await listSaleModifiers();
    if (!result.success) throw new Error(result.message);
    expect(Object.keys(result.data.modifiers).sort()).toEqual(
      [ids.punto, ids.salsas, ids.cubiertos].sort(),
    );
  });

  test("desactivar y reactivar un modificador conserva sus asignaciones", async () => {
    await db().modifier.update({ where: { id: ids.punto }, data: { active: false } });
    const hidden = await listSaleModifiers();
    if (!hidden.success) throw new Error(hidden.message);
    expect(hidden.data.products[f.ids.productA].modifierIds).toEqual([ids.salsas]);

    await db().modifier.update({ where: { id: ids.punto }, data: { active: true } });
    const back = await listSaleModifiers();
    if (!back.success) throw new Error(back.message);
    expect(back.data.products[f.ids.productA].modifierIds).toEqual([ids.punto, ids.salsas]);
  });

  test("listSaleModifiers envía cada modificador una sola vez aunque esté asignado a varios productos", async () => {
    await db().productModifier.create({
      data: {
        companyId: f.ids.company,
        productId: f.ids.productB,
        modifierId: ids.punto,
        sortOrder: 5,
      },
    });
    try {
      const result = await listSaleModifiers();
      if (!result.success) throw new Error(result.message);
      const { modifiers, products } = result.data;
      expect(Object.keys(modifiers).filter((id) => id === ids.punto)).toHaveLength(1);
      expect(products[f.ids.productA].modifierIds).toContain(ids.punto);
      expect(products[f.ids.productB].modifierIds).toContain(ids.punto);
    } finally {
      await db().productModifier.delete({
        where: {
          productId_modifierId: {
            productId: f.ids.productB,
            modifierId: ids.punto,
          },
        },
      });
    }
  });

  test("un rol sin products:read no recibe el catálogo", async () => {
    mocks.getSession.mockResolvedValue({
      user: { ...f.user("waiter"), role: "KITCHEN" },
    });
    const result = await listSaleModifiers();
    expect(result).toMatchObject({ success: false, type: "AuthorizationError" });
  });

  test("sin sesión no entrega nada", async () => {
    mocks.getSession.mockResolvedValue(null);
    const result = await listSaleModifiers();
    expect(result.success).toBe(false);
  });
});
