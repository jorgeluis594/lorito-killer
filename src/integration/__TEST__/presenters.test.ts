import { describe, expect, test } from "vitest";
import { Prisma } from "@prisma/client";
import {
  formatAmount,
  presentError,
  presentModifierSync,
  presentOrder,
} from "@/integration/presenters";

const modifier = {
  modifierName: "Extra queso",
  modifierExternalRef: "mod-extra-queso",
  optionName: null,
  optionExternalRef: null,
  quantity: 1,
  cost: 3,
};

describe("presenters", () => {
  test("formatea los importes con dos decimales", () => {
    expect(formatAmount(29.5)).toBe("29.50");
    expect(formatAmount("-2")).toBe("-2.00");
    expect(formatAmount(new Prisma.Decimal("1234567.1"))).toBe("1234567.10");
  });

  test("devuelve las líneas en el orden del cuerpo recibido y no en el de la relectura", () => {
    const body = presentOrder({
      id: "o-1",
      externalRef: "web-1001",
      reused: false,
      total: new Prisma.Decimal("107.00"),
      status: "PENDING",
      paymentStatus: "PENDING",
      lines: [
        { id: "l-3", externalRef: "lin-3", quantity: 1, unitPrice: "23.00", description: null, notes: null, modifiers: [], requestIndex: 2 },
        { id: "l-1", externalRef: "lin-1", quantity: new Prisma.Decimal("2"), unitPrice: new Prisma.Decimal("29.50"), description: null, notes: "sin cebolla", modifiers: [modifier], requestIndex: 0 },
        { id: "l-2", externalRef: "lin-2", quantity: 1, unitPrice: "25.00", description: "desc", notes: null, modifiers: [], requestIndex: 1 },
      ],
    });

    expect(body.lineas.map((l) => l.referenciaExterna)).toEqual(["lin-1", "lin-2", "lin-3"]);
    expect(body).toMatchObject({
      referenciaExterna: "web-1001",
      reutilizado: false,
      total: "107.00",
      estado: "PENDING",
      estadoPago: "PENDING",
    });
    expect(body.lineas[0]).toEqual({
      id: "l-1",
      referenciaExterna: "lin-1",
      cantidad: 2,
      precioUnitario: "29.50",
      subtotal: "59.00",
      descripcion: null,
      notas: "sin cebolla",
      modificadores: [
        {
          modificador: "Extra queso",
          modificadorReferencia: "mod-extra-queso",
          opcion: null,
          opcionReferencia: null,
          cantidad: 1,
          costo: "3.00",
        },
      ],
    });
  });

  test("el subtotal de una cantidad decimal es exacto", () => {
    const body = presentOrder({
      id: "o",
      externalRef: "w",
      reused: true,
      total: "22.00",
      status: "PENDING",
      paymentStatus: "PENDING",
      lines: [
        { id: "l", externalRef: "a", quantity: 0.5, unitPrice: "44.00", description: null, notes: null, modifiers: [], requestIndex: 0 },
      ],
    });
    expect(body.lineas[0].subtotal).toBe("22.00");
    expect(body.lineas[0].cantidad).toBe(0.5);
    expect(body.reutilizado).toBe(true);
  });

  test("el subtotal se redondea a 2 decimales, mitad hacia arriba", () => {
    const body = presentOrder({
      id: "o",
      externalRef: "w",
      reused: false,
      total: "3.33",
      status: "PENDING",
      paymentStatus: "PENDING",
      lines: [
        { id: "l", externalRef: "a", quantity: 0.3333, unitPrice: "10.00", description: null, notes: null, modifiers: [], requestIndex: 0 },
        { id: "m", externalRef: "b", quantity: 0.1005, unitPrice: "10.00", description: null, notes: null, modifiers: [], requestIndex: 1 },
      ],
    });
    expect(body.lineas.map((l) => l.subtotal)).toEqual(["3.33", "1.01"]);
  });

  test("la revisión añade revisionAplicada y crear no la lleva", () => {
    const base = {
      id: "o", externalRef: "w", reused: false, total: "0.00",
      status: "PENDING", paymentStatus: "PENDING", lines: [],
    };
    expect(presentOrder({ ...base, appliedRevision: 2 })).toMatchObject({ revisionAplicada: 2 });
    expect("revisionAplicada" in presentOrder(base)).toBe(false);
  });

  test("la respuesta de sincronizar lista las opciones, desactivadas incluidas", () => {
    expect(
      presentModifierSync({
        id: "m",
        externalRef: "mod-coccion",
        created: true,
        active: true,
        cost: null,
        options: [
          { id: "a", externalRef: "coc-jugoso", active: true },
          { id: "b", externalRef: "coc-viejo", active: false },
        ],
      }),
    ).toEqual({
      id: "m",
      referenciaExterna: "mod-coccion",
      creado: true,
      activo: true,
      costo: null,
      opciones: [
        { id: "a", referenciaExterna: "coc-jugoso", activo: true },
        { id: "b", referenciaExterna: "coc-viejo", activo: false },
      ],
    });
    expect(
      presentModifierSync({ id: "m", externalRef: "x", created: false, active: true, cost: "3", options: [] }),
    ).toMatchObject({ costo: "3.00", opciones: [] });
  });

  test("el cuerpo de error omite el detalle cuando no hay", () => {
    expect(
      presentError({ success: false, code: "NO_AUTENTICADO", message: "No" }),
    ).toEqual({ error: { codigo: "NO_AUTENTICADO", mensaje: "No" } });
    expect(
      presentError({
        success: false,
        code: "SOLICITUD_INVALIDA",
        message: "x",
        details: [{ campo: "total" }],
      }).error.detalle,
    ).toEqual([{ campo: "total" }]);
  });
});
