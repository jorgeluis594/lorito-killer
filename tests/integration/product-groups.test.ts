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
  await db().product.deleteMany({ where: { companyId } });
  await db().productGroup.deleteMany({ where: { companyId } });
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
