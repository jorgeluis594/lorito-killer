import { describe, expect, test } from "vitest";
import {
  CreateOrderSchema,
  ModifierSyncSchema,
  ReplaceOrderLinesSchema,
} from "@/integration/schemas";
import { zodErrorToFailure } from "@/integration/http";

const PRODUCT = "7c1d2e44-0000-4000-8000-00000000c001";

const line = (overrides: Record<string, unknown> = {}) => ({
  referenciaExterna: "lin-1",
  productoId: PRODUCT,
  cantidad: 1,
  precioUnitario: "25.00",
  ...overrides,
});

const order = (overrides: Record<string, unknown> = {}) => ({
  referenciaExterna: "web-1001",
  total: "25.00",
  lineas: [line()],
  ...overrides,
});

const option = (ref: string, overrides: Record<string, unknown> = {}) => ({
  referenciaExterna: ref,
  nombre: ref,
  costo: "0.00",
  ...overrides,
});

const modifier = (overrides: Record<string, unknown> = {}) => ({
  nombre: "Punto de cocción",
  opciones: [option("coc-jugoso"), option("coc-bien")],
  productoIds: [PRODUCT],
  ...overrides,
});

const failureOf = (schema: { safeParse: (v: unknown) => any }, value: unknown) => {
  const result = schema.safeParse(value);
  if (result.success) throw new Error("se esperaba un rechazo");
  return zodErrorToFailure(result.error);
};

describe("ModifierSyncSchema", () => {
  test.each([
    ["minimo mayor que 1", { minimo: 2 }, "minimo"],
    ["maximo mayor que 1", { maximo: 2 }, "maximo"],
    ["minimo mayor que maximo", { minimo: 1, maximo: 0 }, "minimo"],
  ])("un modificador con costo rechaza %s y nombra el campo", (_name, limits, field) => {
    const body = { nombre: "Extra queso", costo: "3.00", productoIds: [PRODUCT], ...limits };
    expect(failureOf(ModifierSyncSchema, body)).toMatchObject({
      code: "SOLICITUD_INVALIDA",
      details: [{ campo: field }],
    });
  });

  test("un modificador con costo acepta minimo y maximo entre 0 y 1, y maximo nulo", () => {
    for (const limits of [{}, { minimo: 1, maximo: 1 }, { minimo: 0, maximo: 0 }, { maximo: null }]) {
      const body = { nombre: "Extra queso", costo: "3.00", productoIds: [PRODUCT], ...limits };
      expect(ModifierSyncSchema.safeParse(body).success).toBe(true);
    }
  });

  test("rechaza un modificador con costo y opciones a la vez", () => {
    expect(failureOf(ModifierSyncSchema, modifier({ costo: "3.00" }))).toMatchObject({
      code: "COSTO_Y_OPCIONES",
    });
  });

  test("exige el costo o las opciones", () => {
    const { opciones: _opciones, ...none } = modifier();
    expect(failureOf(ModifierSyncSchema, none)).toMatchObject({
      code: "SOLICITUD_INVALIDA",
    });
  });

  test("aplica los valores por defecto del contrato", () => {
    const parsed = ModifierSyncSchema.parse(modifier());
    expect(parsed).toMatchObject({ minimo: 0, maximo: null, activo: true, orden: 0 });
    expect(parsed.opciones?.[0]).toMatchObject({ activo: true, orden: 0 });
  });

  test("los límites de largo y de cantidad de la API responden 400 SOLICITUD_INVALIDA", () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ["nombre", modifier({ nombre: "n".repeat(101) })],
      ["nombre", modifier({ nombre: "" })],
      ["opciones", modifier({ opciones: [] })],
      ["opciones", modifier({ opciones: Array.from({ length: 51 }, (_, i) => option(`o-${i}`)) })],
      ["opciones[0].referenciaExterna", modifier({ opciones: [option("r".repeat(101))] })],
      ["productoIds", modifier({ productoIds: Array.from({ length: 501 }, () => PRODUCT) })],
      ["productoIds[0]", modifier({ productoIds: ["no-es-uuid"] })],
      ["productoIds", modifier({ productoIds: undefined })],
      ["minimo", modifier({ minimo: -1 })],
    ];
    for (const [campo, body] of cases) {
      const failure = failureOf(ModifierSyncSchema, body);
      expect(failure.code).toBe("SOLICITUD_INVALIDA");
      expect(failure.details?.[0].campo).toBe(campo);
    }
    expect(ModifierSyncSchema.safeParse(modifier({ nombre: "n".repeat(100) })).success).toBe(true);
    expect(
      ModifierSyncSchema.safeParse(
        modifier({ opciones: Array.from({ length: 50 }, (_, i) => option(`o-${i}`)) }),
      ).success,
    ).toBe(true);
  });

  test("una referenciaExterna de opción repetida responde 400 SOLICITUD_INVALIDA con el campo", () => {
    const failure = failureOf(
      ModifierSyncSchema,
      modifier({
        opciones: [option("a"), option("b"), option("a")],
      }),
    );
    expect(failure).toMatchObject({
      code: "SOLICITUD_INVALIDA",
      details: [{ campo: "opciones[2].referenciaExterna", valor: "a" }],
    });
  });

  test("acepta un costo de cero y negativo y limita el costo a la columna", () => {
    expect(ModifierSyncSchema.safeParse({ nombre: "Sin papas", costo: "-2.00", productoIds: [] }).success).toBe(true);
    expect(ModifierSyncSchema.safeParse({ nombre: "x", costo: "99999999.99", productoIds: [] }).success).toBe(true);
    for (const costo of ["100000000.00", "3.5", "3", "3.001", "abc", "+3.00"]) {
      expect(
        ModifierSyncSchema.safeParse({ nombre: "x", costo, productoIds: [] }).success,
      ).toBe(false);
    }
    expect(
      ModifierSyncSchema.safeParse(modifier({ opciones: [option("a", { costo: "100000000.00" })] })).success,
    ).toBe(false);
  });

  test("un campo desconocido en el cuerpo se ignora y no responde 400", () => {
    const parsed = ModifierSyncSchema.safeParse(
      modifier({ campoNuevo: 1, companyId: "x", opciones: [option("a", { extra: true })] }),
    );
    expect(parsed.success).toBe(true);
  });
});

describe("CreateOrderSchema y ReplaceOrderLinesSchema", () => {
  test("acepta el cuerpo del contrato y completa los modificadores por defecto", () => {
    const parsed = CreateOrderSchema.parse(
      order({
        lineas: [
          line({
            modificadores: [{ modificadorReferencia: "mod-extra-queso" }],
          }),
        ],
      }),
    );
    expect(parsed.lineas[0].modificadores).toEqual([
      { modificadorReferencia: "mod-extra-queso", cantidad: 1 },
    ]);
    expect(CreateOrderSchema.parse(order()).lineas[0].modificadores).toEqual([]);
  });

  test("los límites de largo y de cantidad de la API responden 400 SOLICITUD_INVALIDA", () => {
    const manySelections = Array.from({ length: 21 }, (_, i) => ({
      modificadorReferencia: `m-${i}`,
    }));
    const cases: Array<[string, Record<string, unknown>]> = [
      ["lineas", order({ lineas: [] })],
      [
        "lineas",
        order({
          lineas: Array.from({ length: 101 }, (_, i) => line({ referenciaExterna: `l-${i}` })),
        }),
      ],
      ["lineas[0].notas", order({ lineas: [line({ notas: "n".repeat(201) })] })],
      ["lineas[0].descripcion", order({ lineas: [line({ descripcion: "d".repeat(201) })] })],
      ["lineas[0].referenciaExterna", order({ lineas: [line({ referenciaExterna: "r".repeat(101) })] })],
      ["lineas[0].modificadores", order({ lineas: [line({ modificadores: manySelections })] })],
      ["lineas[0].modificadores[0].cantidad", order({ lineas: [line({ modificadores: [{ modificadorReferencia: "m", cantidad: 0 }] })] })],
      ["lineas[0].precioUnitario", order({ lineas: [line({ precioUnitario: "25" })] })],
      ["total", order({ total: "25.0" })],
      ["referenciaExterna", order({ referenciaExterna: "" })],
      ["lineas[0].productoId", order({ lineas: [line({ productoId: "x" })] })],
      ["clienteId", order({ clienteId: "x" })],
    ];
    for (const [campo, body] of cases) {
      const failure = failureOf(CreateOrderSchema, body);
      expect(failure.code).toBe("SOLICITUD_INVALIDA");
      expect(failure.details?.[0].campo).toBe(campo);
    }
    expect(
      CreateOrderSchema.safeParse(order({ lineas: [line({ notas: "n".repeat(200), descripcion: "d".repeat(200) })] })).success,
    ).toBe(true);
    expect(
      CreateOrderSchema.safeParse(
        order({ lineas: Array.from({ length: 100 }, (_, i) => line({ referenciaExterna: `l-${i}` })) }),
      ).success,
    ).toBe(true);
    expect(
      CreateOrderSchema.safeParse(order({ lineas: [line({ modificadores: manySelections.slice(0, 20) })] })).success,
    ).toBe(true);
  });

  test("un campo desconocido en el cuerpo se ignora y no responde 400", () => {
    expect(
      CreateOrderSchema.safeParse(
        order({ nuevo: true, lineas: [line({ otro: 1, modificadores: [{ modificadorReferencia: "m", x: 1 }] })] }),
      ).success,
    ).toBe(true);
    expect(
      ReplaceOrderLinesSchema.safeParse({
        revisionReferencia: "rev-2",
        revisionNumero: 2,
        total: "25.00",
        lineas: [line()],
        extra: "x",
      }).success,
    ).toBe(true);
  });

  test("una referenciaExterna de línea repetida responde 400 SOLICITUD_INVALIDA con el campo", () => {
    const lineas = [line(), line({ referenciaExterna: "lin-2" }), line()];
    expect(failureOf(CreateOrderSchema, order({ lineas }))).toMatchObject({
      code: "SOLICITUD_INVALIDA",
      details: [{ campo: "lineas[2].referenciaExterna", valor: "lin-1" }],
    });
    expect(
      failureOf(ReplaceOrderLinesSchema, {
        revisionReferencia: "rev-2",
        revisionNumero: 2,
        total: "25.00",
        lineas: [line(), line()],
      }),
    ).toMatchObject({
      details: [{ campo: "lineas[1].referenciaExterna", valor: "lin-1" }],
    });
  });

  test("un total negativo responde 400 al crear y al reemplazar; el precioUnitario con signo sigue pasando", () => {
    const failure = failureOf(CreateOrderSchema, order({ total: "-5.00" }));
    expect(failure.code).toBe("SOLICITUD_INVALIDA");
    expect(failure.details?.[0].campo).toBe("total");
    expect(
      ReplaceOrderLinesSchema.safeParse({
        revisionReferencia: "r", revisionNumero: 1, total: "-0.01", lineas: [line()],
      }).success,
    ).toBe(false);
    expect(CreateOrderSchema.safeParse(order({ total: "0.00" })).success).toBe(true);
    expect(
      CreateOrderSchema.safeParse(order({ lineas: [line({ precioUnitario: "-1.00" })] })).success,
    ).toBe(true);
  });

  test("acepta un total y un precioUnitario de más de 8 dígitos enteros", () => {
    const big = "123456789012.00";
    expect(
      CreateOrderSchema.safeParse(
        order({ total: "123456789.00", lineas: [line({ precioUnitario: big })] }),
      ).success,
    ).toBe(true);
  });

  test("un precioUnitario negativo pasa el esquema para que el caso de uso responda PRECIO_INVALIDO", () => {
    const parsed = CreateOrderSchema.safeParse(
      order({ lineas: [line({ precioUnitario: "-5.00" })] }),
    );
    expect(parsed.success).toBe(true);
  });

  test("una cantidad de línea cero o negativa pasa el esquema para que el caso de uso responda CANTIDAD_INVALIDA", () => {
    for (const cantidad of [0, -1, 0.5, 2.25]) {
      expect(
        CreateOrderSchema.safeParse(order({ lineas: [line({ cantidad })] })).success,
      ).toBe(true);
    }
    expect(
      CreateOrderSchema.safeParse(order({ lineas: [line({ cantidad: "2" })] })).success,
    ).toBe(false);
  });

  test("la revisión exige referencia y un número entero mayor o igual a 1", () => {
    const base = { revisionReferencia: "rev", total: "25.00", lineas: [line()] };
    expect(ReplaceOrderLinesSchema.safeParse({ ...base, revisionNumero: 1 }).success).toBe(true);
    for (const revisionNumero of [0, 1.5, "1", undefined]) {
      expect(ReplaceOrderLinesSchema.safeParse({ ...base, revisionNumero }).success).toBe(false);
    }
    expect(
      ReplaceOrderLinesSchema.safeParse({ ...base, revisionReferencia: "", revisionNumero: 1 }).success,
    ).toBe(false);
  });
});
