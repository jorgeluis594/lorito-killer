import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import {
  ModifierSelectorBody,
  formatOptionCost,
  parseWeight,
  type ModifierSelectorBodyProps,
} from "@/modifier/components/modifier-selector";
import {
  initialSelectorState,
  modifiersForProduct,
  validateSelectorState,
} from "@/modifier/use-cases/sale-selector";
import {
  CATALOG,
  HAMBURGUESA,
} from "./sale-selector-fixtures";

const noop = () => {};

const render = (overrides: Partial<ModifierSelectorBodyProps> = {}) =>
  renderToStaticMarkup(
    <ModifierSelectorBody
      product={HAMBURGUESA}
      status="ready"
      modifiers={modifiersForProduct(CATALOG, "hamburguesa")}
      onConfirm={noop}
      onCancel={noop}
      {...overrides}
    />,
  );

describe("ModifierSelector", () => {
  test("la cabecera lleva el producto y su precio base", () => {
    const html = render();
    expect(html).toContain("Hamburguesa clásica · S/");
    expect(html).toContain("25.00");
  });

  test("un grupo por modificador, en el orden de la ficha y con su resumen", () => {
    const html = render();
    const punto = html.indexOf("Punto de cocción");
    const queso = html.indexOf("Extra queso");
    const salsas = html.indexOf("Salsas");
    expect(punto).toBeGreaterThan(-1);
    expect(punto).toBeLessThan(queso);
    expect(queso).toBeLessThan(salsas);
    expect(html).toContain("Obligatorio · elige 1");
    expect(html).toContain("Opcional · hasta 2");
  });

  test("los costos van con signo y las opciones sin costo no lo muestran", () => {
    const html = render();
    expect(html).toContain("+ S/");
    expect(html).toContain("3.00");
    expect(html).toContain("1.50");
    expect(formatOptionCost(0, false)).toBeNull();
    expect(formatOptionCost(-2, false)).toContain("−");
  });

  test("muestra el campo de nota con la etiqueta de cocina o barra", () => {
    expect(render()).toContain("Nota para cocina o barra");
  });

  test("Nueva venta no tiene campo de nota", () => {
    expect(render({ showNotes: false })).not.toContain("Nota para cocina o barra");
  });

  test("la acción principal lleva el total y vive en un pie aparte del cuerpo", () => {
    const html = render();
    expect(html).toMatch(/Agregar · S\/\s?25\.00/);
    expect(html.indexOf("overflow-y-auto")).toBeLessThan(html.indexOf("Agregar ·"));
  });

  test("Editar opciones abre el selector con lo elegido y Actualizar línea la reemplaza", () => {
    const html = render({
      initial: {
        selections: [
          { modifierId: "punto", optionId: "jugoso", quantity: 1 },
          { modifierId: "queso", quantity: 1 },
        ],
        quantity: 2,
        notes: "sin cebolla",
      },
    });
    expect(html).toContain("Actualizar línea");
    expect(html).toContain("sin cebolla");
    expect(html).toContain('aria-label="Quitar uno de Extra queso"');
  });

  test("el selector exige el modificador obligatorio", () => {
    const html = render();
    // «Punto de cocción» se marca obligatorio y, sin elegir, Agregar no confirma.
    expect(html).toContain("Obligatorio · elige 1");
    const modifiers = modifiersForProduct(CATALOG, "hamburguesa");
    const errors = validateSelectorState(
      modifiers,
      initialSelectorState(modifiers),
    );
    expect(errors.punto).toBe("Elige 1 opción");
  });

  test("una elección única opcional ofrece Ninguna", () => {
    const html = render({
      product: { id: "aderezo", name: "Aderezo", price: 4, unit: "unit" },
      modifiers: modifiersForProduct(CATALOG, "aderezo"),
    });
    expect(html).toContain("Ninguna");
    expect(html).toContain("Ajo");
    // La elección única obligatoria no la ofrece.
    expect(render()).not.toContain("Ninguna");
  });

  test("«Siempre incluido» aparece marcado y deshabilitado", () => {
    const html = render({
      product: { id: "para-llevar", name: "Café", price: 6, unit: "unit" },
      modifiers: modifiersForProduct(CATALOG, "para-llevar"),
    });
    expect(html).toContain("Siempre incluido");
    expect(html).toMatch(/<button[^>]*role="checkbox"[^>]*aria-checked="true"[^>]*disabled/);
    expect(html).not.toContain('aria-label="Quitar uno de Cubiertos"');
  });

  test("en un producto por peso pide kilos y muestra el costo por kg", () => {
    const html = render({
      product: { id: "carne", name: "Lomo", price: 40, unit: "kg" },
      modifiers: modifiersForProduct(CATALOG, "carne"),
      initial: {
        selections: [{ modifierId: "extra-kilo", quantity: 1 }],
        quantity: 0.5,
        notes: "",
      },
      showNotes: false,
    });
    expect(html).toContain("Kilos");
    expect(html).toContain("+ S/");
    expect(html).toContain("/ kg");
    expect(html).not.toContain("Cantidad");
    expect(parseWeight("0.500")).toBe(0.5);
    expect(parseWeight("0,5")).toBe(0.5);
    expect(parseWeight("0")).toBeNull();
    expect(parseWeight("abc")).toBeNull();
    expect(parseWeight("1.2345")).toBeNull();
  });

  test("avisa antes de sumar a una línea con otra nota", () => {
    const previewMerge = vi.fn(() => ({
      noteNotice: { existing: "bien helada", result: "bien helada · sin hielo" },
      noteTooLong: false,
    }));
    const html = render({
      product: { id: "limonada", name: "Limonada", price: 5, unit: "unit" },
      modifiers: modifiersForProduct(CATALOG, "limonada"),
      previewMerge,
    });
    expect(html).toContain(
      "Se sumará a la línea igual que ya tiene la nota «bien helada»",
    );
    expect(html).toContain("La nota quedará: «bien helada · sin hielo»");
    expect(previewMerge).toHaveBeenCalled();
  });

  test("una nota unida de más de 200 caracteres deshabilita Agregar", () => {
    const html = render({
      initial: {
        selections: [{ modifierId: "punto", optionId: "jugoso", quantity: 1 }],
        quantity: 1,
        notes: "x".repeat(150),
      },
      previewMerge: () => ({ noteNotice: null, noteTooLong: true }),
    });
    expect(html).toContain("La nota unida supera 200 caracteres. Acórtala");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Actualizar línea/);
  });

  test("mientras cargan muestra «Cargando opciones…» y no ofrece agregar", () => {
    const html = render({ status: "loading", modifiers: [] });
    expect(html).toContain("Cargando opciones…");
    expect(html).toContain("Hamburguesa clásica");
    expect(html).toContain("Cancelar");
    expect(html).not.toContain("Agregar ·");
  });

  test("si las opciones no cargan ofrece Reintentar y no agrega", () => {
    const html = render({ status: "error", modifiers: [] });
    expect(html).toContain(
      "No se pudieron cargar las opciones de Hamburguesa clásica",
    );
    expect(html).toContain("Reintentar");
    expect(html).toContain("Cancelar");
    expect(html).not.toContain("Agregar ·");
    expect(html).not.toContain("Actualizar línea");
  });
});
