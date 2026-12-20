import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { Prisma, PrismaClient } from "@prisma/client";
import prisma from "@/lib/prisma";
import { PUT } from "@/app/api/integrations/v1/modifiers/[externalRef]/route";
import { syncModifier, type SyncModifierRepo } from "@/integration/use-cases/sync-modifier";
import * as repo from "@/modifier/db_repository";
import type { ModifierSyncBody } from "@/integration/schemas";

const db = () => prisma();
const company = randomUUID();
const otherCompany = randomUUID();
const TOKEN = "token-de-prueba-modificadores";
const products: string[] = [];
let foreignProduct = "";

const call = async (ref: string, body: Record<string, unknown>) => {
  const response = await PUT(
    new Request(`https://erp.test/api/integrations/v1/modifiers/${ref}`, {
      method: "PUT",
      headers: { authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ externalRef: ref }) },
  );
  return { status: response.status, json: await response.json() };
};

const withOptions = (overrides: Record<string, unknown> = {}) => ({
  nombre: "Punto de cocción",
  minimo: 1,
  maximo: 1,
  orden: 1,
  productoIds: [products[0], products[1]],
  opciones: [
    { referenciaExterna: "coc-jugoso", nombre: "Jugoso", costo: "0.00", orden: 1 },
    { referenciaExterna: "coc-bien", nombre: "Bien cocido", costo: "0.00", orden: 2 },
  ],
  ...overrides,
});

const withCost = (overrides: Record<string, unknown> = {}) => ({
  nombre: "Extra queso",
  costo: "3.00",
  minimo: 0,
  maximo: 1,
  orden: 2,
  productoIds: [products[0]],
  ...overrides,
});

const modifierRow = (ref: string) =>
  db().modifier.findFirstOrThrow({
    where: { companyId: company, externalRef: ref },
    include: { options: true, products: true },
  });

beforeAll(async () => {
  vi.stubEnv("INTEGRATION_API_TOKEN", TOKEN);
  vi.stubEnv("INTEGRATION_COMPANY_ID", company);
  await db().company.createMany({
    data: [
      { id: company, address: "QA" },
      { id: otherCompany, address: "QA" },
    ],
  });
  for (let i = 0; i < 3; i += 1) {
    const id = randomUUID();
    products.push(id);
    await db().product.createMany({
      data: { id, companyId: company, name: `Producto prueba ${i}`, price: 10, description: "" },
    });
  }
  foreignProduct = randomUUID();
  await db().product.createMany({
    data: { id: foreignProduct, companyId: otherCompany, name: "Ajeno", price: 10, description: "" },
  });
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db().modifier.deleteMany({ where: { companyId: { in: [company, otherCompany] } } }).catch(() => {});
  await db().product.deleteMany({ where: { companyId: { in: [company, otherCompany] } } });
  await db().company.deleteMany({ where: { id: { in: [company, otherCompany] } } });
});

describe("PUT /modifiers/{referenciaExterna}", () => {
  test("★ sincronizar dos veces el mismo modificador no duplica ni cambia nada", async () => {
    const first = await call("mod-prueba-1", withCost());
    expect(first.status).toBe(201);
    expect(first.json).toMatchObject({
      referenciaExterna: "mod-prueba-1",
      creado: true,
      activo: true,
      costo: "3.00",
      opciones: [],
    });
    const before = await modifierRow("mod-prueba-1");

    const second = await call("mod-prueba-1", withCost());
    expect(second.status).toBe(200);
    expect(second.json).toEqual({ ...first.json, creado: false });

    const after = await modifierRow("mod-prueba-1");
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(after.options).toHaveLength(1);
    expect(after.options[0]).toMatchObject({ implicit: true, active: true });
    expect(after.options[0].updatedAt).toEqual(before.options[0].updatedAt);
    expect(after.products).toHaveLength(1);
  });

  test("pasar de costo a opciones desactiva la implícita y un pedido viejo conserva su copia", async () => {
    await call("mod-prueba-2", withCost({ nombre: "Sin papas", costo: "-2.00" }));
    const before = await modifierRow("mod-prueba-2");
    const implicit = before.options[0];
    const orderId = randomUUID();
    const itemId = randomUUID();
    await db().order.create({
      data: { id: orderId, companyId: company, status: "PENDING", discountAmount: 0, netTotal: 8, total: 8, documentType: "ticket" },
    });
    await db().orderItem.create({
      data: { id: itemId, orderId, productId: products[0], quantity: 1, discountAmount: 0, netTotal: 8, total: 8, productPrice: 8 },
    });
    await db().orderItemModifier.create({
      data: {
        companyId: company,
        orderItemId: itemId,
        modifierId: before.id,
        optionId: implicit.id,
        modifierName: "Sin papas",
        optionName: "Sin papas",
        cost: -2,
        quantity: 1,
      },
    });

    const res = await call("mod-prueba-2", withOptions({ nombre: "Sin papas" }));
    expect(res.status).toBe(200);
    expect(res.json.costo).toBeNull();
    expect(res.json.opciones.map((o: { referenciaExterna: string }) => o.referenciaExterna)).toEqual([
      "coc-jugoso",
      "coc-bien",
    ]);

    const after = await modifierRow("mod-prueba-2");
    expect(after.options.find((o) => o.implicit)?.active).toBe(false);
    const copy = await db().orderItemModifier.findFirstOrThrow({ where: { orderItemId: itemId } });
    expect(copy.optionName).toBe("Sin papas");
    expect(copy.cost.toString()).toBe("-2");

    await db().orderItem.deleteMany({ where: { orderId } });
    await db().order.delete({ where: { id: orderId } });
  });

  test("lo ausente se desactiva y volver a costo desactiva las opciones", async () => {
    await call("mod-prueba-3", withOptions());
    const reduced = await call("mod-prueba-3", withOptions({ opciones: [
      { referenciaExterna: "coc-jugoso", nombre: "Jugoso", costo: "1.50", orden: 1 },
    ] }));
    expect(reduced.json.opciones).toEqual([
      expect.objectContaining({ referenciaExterna: "coc-jugoso", activo: true }),
      expect.objectContaining({ referenciaExterna: "coc-bien", activo: false }),
    ]);
    const back = await call("mod-prueba-3", withCost({ nombre: "Punto de cocción" }));
    expect(back.json.costo).toBe("3.00");
    const row = await modifierRow("mod-prueba-3");
    expect(row.options.filter((o) => o.active).map((o) => o.implicit)).toEqual([true]);
  });

  test("un productoIds de otra empresa responde 404 y no escribe", async () => {
    const res = await call("mod-prueba-4", withCost({ productoIds: [products[0], foreignProduct] }));
    expect(res.status).toBe(404);
    expect(res.json.error.codigo).toBe("NO_ENCONTRADO");
    expect(res.json.error.detalle).toEqual([{ campo: "productoIds[1]", valor: foreignProduct }]);
    expect(await db().modifier.count({ where: { companyId: company, externalRef: "mod-prueba-4" } })).toBe(0);
  });

  test("productoIds repetidos se asignan una vez y no responden 404", async () => {
    const res = await call("mod-prueba-5", withCost({ productoIds: [products[1], products[0], products[1]] }));
    expect(res.status).toBe(201);
    const row = await modifierRow("mod-prueba-5");
    expect(row.products.map((p) => p.productId).sort()).toEqual([products[0], products[1]].sort());
  });

  test("reemplaza las asignaciones y reordena las que quedan", async () => {
    await call("mod-prueba-6", withCost({ productoIds: [products[0], products[1]] }));
    await call("mod-prueba-6", withCost({ productoIds: [products[1], products[2]], orden: 7 }));
    const row = await modifierRow("mod-prueba-6");
    expect(row.products.map((p) => [p.productId, p.sortOrder]).sort()).toEqual(
      [[products[1], 7], [products[2], 7]].sort(),
    );
  });

  test("una referenciaExterna de opción repetida responde 400 y no escribe nada", async () => {
    const res = await call("mod-prueba-7", withOptions({ opciones: [
      { referenciaExterna: "dup", nombre: "A", costo: "0.00" },
      { referenciaExterna: "dup", nombre: "B", costo: "0.00" },
    ] }));
    expect(res.status).toBe(400);
    expect(res.json.error.detalle).toEqual([{ campo: "opciones[1].referenciaExterna", valor: "dup" }]);
    expect(await db().modifier.count({ where: { companyId: company, externalRef: "mod-prueba-7" } })).toBe(0);
  });

  test("costo y opciones juntos responden 400 COSTO_Y_OPCIONES; sin opciones, minimo mayor que 1 responde 400", async () => {
    const both = await call("mod-prueba-8", withOptions({ costo: "1.00" }));
    expect(both.json.error.codigo).toBe("COSTO_Y_OPCIONES");
    const limits = await call("mod-prueba-8", withCost({ maximo: 2 }));
    expect(limits.status).toBe(400);
    expect(limits.json.error.detalle).toEqual([{ campo: "maximo", valor: 2 }]);
  });

  test("la API acepta un modificador con una sola opción", async () => {
    const res = await call("mod-prueba-9", withOptions({ minimo: 0, maximo: null, opciones: [
      { referenciaExterna: "unica", nombre: "Única", costo: "1.00" },
    ] }));
    expect(res.status).toBe(201);
    expect(res.json.opciones).toHaveLength(1);
  });

  test("★ la API no actualiza modificadores creados en el ERP (sin externalRef)", async () => {
    const erp = await db().modifier.create({
      data: { companyId: company, name: "Del ERP", options: { create: { companyId: company, name: "Del ERP", implicit: true } } },
    });
    const res = await call("mod-erp-no-ref", withCost({ nombre: "Del ERP" }));
    expect(res.status).toBe(201);
    expect(res.json.id).not.toBe(erp.id);
    const untouched = await db().modifier.findUniqueOrThrow({ where: { id: erp.id } });
    expect(untouched.externalRef).toBeNull();
    expect(untouched.updatedAt).toEqual(erp.updatedAt);
  });

  test("★ sin companyId en el cuerpo, todo se crea en INTEGRATION_COMPANY_ID, y otro companyId responde 403", async () => {
    const res = await call("mod-prueba-10", withCost());
    expect(res.status).toBe(201);
    expect(await db().modifier.count({ where: { companyId: otherCompany } })).toBe(0);
    const foreign = await call("mod-prueba-10", withCost({ companyId: otherCompany }));
    expect(foreign.status).toBe(403);
  });

  test("dos sincronizaciones simultáneas de la misma referencia dejan un solo modificador", async () => {
    const results = await Promise.all([
      call("mod-carrera", withOptions()),
      call("mod-carrera", withOptions()),
      call("mod-carrera", withOptions()),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(await db().modifier.count({ where: { companyId: company, externalRef: "mod-carrera" } })).toBe(1);
    const row = await modifierRow("mod-carrera");
    expect(row.options).toHaveLength(2);
    expect(row.products).toHaveLength(2);
  });
});

describe("escrituras en lotes", () => {
  const statementsOf = async (productIds: string[], optionCount: number, ref: string) => {
    const client = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
    const queries: string[] = [];
    client.$on("query", (e) => queries.push(e.query));
    const body = {
      nombre: "Lote",
      minimo: 0,
      maximo: null,
      activo: true,
      orden: 1,
      productoIds: productIds,
      opciones: Array.from({ length: optionCount }, (_, i) => ({
        referenciaExterna: `op-${i}`,
        nombre: `Opción ${i}`,
        costo: "1.00",
        activo: true,
        orden: i,
      })),
    } as ModifierSyncBody;
    const started = Date.now();
    try {
      const result = await syncModifier(
        { companyId: company, externalRef: ref, body },
        {
          runInTransaction: (cb) =>
            client.$transaction(cb, { isolationLevel: "ReadCommitted", timeout: 15000 }),
          repo,
        },
      );
      expect(result.success).toBe(true);
    } finally {
      await client.$disconnect();
    }
    return { count: queries.length, ms: Date.now() - started };
  };

  test("una sincronización con 500 productos y 50 opciones usa los mismos enunciados que una de 2 y 2, y termina dentro del tiempo", async () => {
    const many: string[] = [];
    await db().product.createMany({
      data: Array.from({ length: 500 }, () => {
        const id = randomUUID();
        many.push(id);
        return { id, companyId: company, name: `Lote ${id}`, price: 1, description: "" };
      }),
    });
    const small = await statementsOf(products.slice(0, 2), 2, "mod-lote-chico");
    const big = await statementsOf(many, 50, "mod-lote-grande");
    expect(big.count).toBe(small.count);
    expect(big.ms).toBeLessThan(15000);
    const row = await modifierRow("mod-lote-grande");
    expect(row.products).toHaveLength(500);
    expect(row.options).toHaveLength(50);
  });
});

describe("unicidad", () => {
  const body = (): ModifierSyncBody =>
    ({ nombre: "X", costo: "1.00", minimo: 0, maximo: null, activo: true, orden: 0, productoIds: [] }) as ModifierSyncBody;
  const p2002 = (modelName: string, target: string[]) =>
    new Prisma.PrismaClientKnownRequestError("dup", {
      code: "P2002",
      clientVersion: "test",
      meta: { modelName, target },
    });
  const depsWith = (apply: SyncModifierRepo["applyModifierSyncPlan"]) => ({
    runInTransaction: <T>(cb: (tx: Prisma.TransactionClient) => Promise<T>) => cb({} as Prisma.TransactionClient),
    repo: {
      countCompanyProducts: async () => 0,
      findMissingCompanyProducts: async () => [],
      findManagedModifierForUpdate: async () => null,
      applyModifierSyncPlan: apply,
    } satisfies SyncModifierRepo,
  });

  test("solo el P2002 de (companyId, externalRef) de Modifier se reintenta, una vez", async () => {
    const apply = vi
      .fn<SyncModifierRepo["applyModifierSyncPlan"]>()
      .mockRejectedValueOnce(p2002("Modifier", ["companyId", "externalRef"]))
      .mockResolvedValueOnce({ modifierId: "m", options: [] });
    const result = await syncModifier({ companyId: company, externalRef: "r", body: body() }, depsWith(apply));
    expect(result.success).toBe(true);
    expect(apply).toHaveBeenCalledTimes(2);

    const again = vi.fn<SyncModifierRepo["applyModifierSyncPlan"]>().mockRejectedValue(
      p2002("Modifier", ["companyId", "externalRef"]),
    );
    await expect(
      syncModifier({ companyId: company, externalRef: "r", body: body() }, depsWith(again)),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect(again).toHaveBeenCalledTimes(2);
  });

  test("un P2002 distinto del alta simultánea no se reintenta y sube como error", async () => {
    const apply = vi
      .fn<SyncModifierRepo["applyModifierSyncPlan"]>()
      .mockRejectedValue(p2002("ModifierOption", ["modifierId", "externalRef"]));
    await expect(
      syncModifier({ companyId: company, externalRef: "r", body: body() }, depsWith(apply)),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect(apply).toHaveBeenCalledTimes(1);
  });
});
