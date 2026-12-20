import { describe, expect, test } from "vitest";
import {
  mergeSaleLine,
  type SaleLine,
} from "@/modifier/use-cases/merge-sale-line";

const line = (overrides: Partial<SaleLine> = {}): SaleLine => ({
  productId: "limonada",
  modifiersKey: "",
  quantity: 1,
  notes: null,
  ...overrides,
});

const selector = { editingIndex: null, isDish: false, source: "selector" as const };

describe("mergeSaleLine", () => {
  test("agrega una línea nueva cuando no hay otra igual", () => {
    const result = mergeSaleLine([line()], line({ productId: "café" }), selector);
    expect(result.lines).toHaveLength(2);
    expect(result.mergedInto).toBeNull();
  });

  test("suma la línea que coincide en producto y huella", () => {
    const result = mergeSaleLine(
      [line({ quantity: 1 }), line({ productId: "café" })],
      line({ quantity: 2 }),
      selector,
    );
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0].quantity).toBe(3);
    expect(result.mergedInto).toBe(0);
  });

  test("no suma el mismo producto con otra huella de modificadores", () => {
    const result = mergeSaleLine(
      [line({ modifiersKey: "a:1" })],
      line({ modifiersKey: "b:1" }),
      selector,
    );
    expect(result.lines).toHaveLength(2);
  });

  test("suma cantidades decimales sin error de redondeo", () => {
    const result = mergeSaleLine([line({ quantity: 0.1 })], line({ quantity: 0.2 }), selector);
    expect(result.lines[0].quantity).toBe(0.3);
  });

  test("actualizar una línea que queda igual a otra las suma en una", () => {
    const lines = [
      line({ modifiersKey: "a:1", quantity: 1 }),
      line({ modifiersKey: "b:1", quantity: 2 }),
    ];
    const edited = line({ modifiersKey: "a:1", quantity: 2 });
    const result = mergeSaleLine(lines, edited, {
      ...selector,
      editingIndex: 1,
    });

    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({ modifiersKey: "a:1", quantity: 3 });
    expect(result.mergedInto).toBe(0);
  });

  test("actualizar una línea sin coincidencia la reemplaza en su lugar", () => {
    const lines = [line({ modifiersKey: "a:1" }), line({ modifiersKey: "b:1" })];
    const result = mergeSaleLine(lines, line({ modifiersKey: "c:1" }), {
      ...selector,
      editingIndex: 0,
    });
    expect(result.lines.map((l) => l.modifiersKey)).toEqual(["c:1", "b:1"]);
    expect(result.mergedInto).toBeNull();
  });

  test("al editar la primera para igualar a una posterior, suma en la primera", () => {
    const lines = [
      line({ modifiersKey: "a:1", quantity: 1 }),
      line({ productId: "café" }),
      line({ modifiersKey: "b:1", quantity: 2 }),
    ];
    const result = mergeSaleLine(lines, line({ modifiersKey: "b:1", quantity: 1 }), {
      ...selector,
      editingIndex: 0,
    });
    expect(result.lines.map((l) => l.productId)).toEqual(["limonada", "café"]);
    expect(result.lines[0].quantity).toBe(3);
    expect(result.mergedInto).toBe(0);
  });

  test("un plato nunca se fusiona aunque coincidan los modificadores", () => {
    const result = mergeSaleLine([line({ productId: "plato" })], line({ productId: "plato" }), {
      ...selector,
      isDish: true,
    });
    expect(result.lines).toHaveLength(2);
    expect(result.mergedInto).toBeNull();

    const edited = mergeSaleLine(
      [line({ productId: "plato" }), line({ productId: "plato", quantity: 5 })],
      line({ productId: "plato", quantity: 2 }),
      { ...selector, isDish: true, editingIndex: 1 },
    );
    expect(edited.lines.map((l) => l.quantity)).toEqual([1, 2]);
  });

  test("al sumar líneas con notas distintas une las notas con « · » y avisa", () => {
    const result = mergeSaleLine(
      [line({ notes: "bien helada" })],
      line({ notes: "sin hielo" }),
      selector,
    );
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].notes).toBe("bien helada · sin hielo");
    expect(result.noteNotice).toEqual({
      existing: "bien helada",
      result: "bien helada · sin hielo",
    });
  });

  test("si solo una línea tiene nota se conserva sin aviso", () => {
    const first = mergeSaleLine([line({ notes: "sin hielo" })], line(), selector);
    expect(first.lines[0].notes).toBe("sin hielo");
    expect(first.noteNotice).toBeNull();

    const second = mergeSaleLine([line()], line({ notes: "sin hielo" }), selector);
    expect(second.lines[0].notes).toBe("sin hielo");
    expect(second.noteNotice).toBeNull();
  });

  test("notas iguales no se duplican ni avisan", () => {
    const result = mergeSaleLine(
      [line({ notes: "sin hielo" })],
      line({ notes: "sin hielo" }),
      selector,
    );
    expect(result.lines[0].notes).toBe("sin hielo");
    expect(result.noteNotice).toBeNull();
  });

  test("una nota unida de más de 200 caracteres no se suma", () => {
    const existing = line({ notes: "a".repeat(100) });
    const result = mergeSaleLine([existing], line({ notes: "b".repeat(98) }), selector);
    // 100 + 3 + 98 = 201
    expect(result.noteTooLong).toBe(true);
    expect(result.lines).toEqual([existing]);
    expect(result.mergedInto).toBeNull();
  });

  test("una nota unida de exactamente 200 caracteres sí se suma", () => {
    const result = mergeSaleLine(
      [line({ notes: "a".repeat(100) })],
      line({ notes: "b".repeat(97) }),
      selector,
    );
    expect(result.noteTooLong).toBe(false);
    expect(result.lines[0].notes).toHaveLength(200);
  });

  test("al sumar desde la grilla la nota existente no cambia", () => {
    const result = mergeSaleLine(
      [line({ notes: "bien helada" })],
      line({ notes: "sin hielo" }),
      { ...selector, source: "grid" },
    );
    expect(result.lines[0].notes).toBe("bien helada");
    expect(result.lines[0].quantity).toBe(2);
    expect(result.noteNotice).toBeNull();
  });

  test("no modifica la lista recibida", () => {
    const lines = [line()];
    mergeSaleLine(lines, line(), selector);
    expect(lines[0].quantity).toBe(1);
  });
});
