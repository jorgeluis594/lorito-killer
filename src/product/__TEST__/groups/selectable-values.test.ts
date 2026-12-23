import { describe, expect, test } from "vitest";
import {
  findChosenVariant,
  selectableValues,
} from "@/product/groups/use-cases/selectable-values";
import { variantKey } from "@/product/groups/use-cases/variant-identity";
import type { ProductGroupOption } from "@/product/groups/types";

const options: ProductGroupOption[] = [
  {
    id: "color",
    name: "Color",
    values: [
      { id: "rojo", name: "Rojo" },
      { id: "negro", name: "Negro" },
    ],
  },
  {
    id: "talla",
    name: "Talla",
    values: [
      { id: "40", name: "40" },
      { id: "41", name: "41" },
      { id: "42", name: "42" },
    ],
  },
];

const variant = (color: string, size: string, hidden = false) => ({
  variantKey: variantKey([color, size]),
  hidden,
});

// Rojo tiene 40 y 41; Negro solo 42.
const variants = [
  variant("rojo", "40"),
  variant("rojo", "41"),
  variant("negro", "42"),
];

describe("selectableValues", () => {
  test("sin nada elegido ofrece todos los valores que tienen una variante", () => {
    expect(selectableValues(options, variants, {})).toEqual({
      color: ["rojo", "negro"],
      talla: ["40", "41", "42"],
    });
  });

  test("deshabilita la talla que no existe en el color elegido", () => {
    expect(selectableValues(options, variants, { color: "negro" })).toEqual({
      color: ["rojo", "negro"],
      talla: ["42"],
    });
    expect(
      selectableValues(options, variants, { color: "rojo" }).talla,
    ).toEqual(["40", "41"]);
  });

  test("deshabilita el color que no existe en la talla elegida", () => {
    expect(selectableValues(options, variants, { talla: "42" }).color).toEqual([
      "negro",
    ]);
  });

  test("ignora las variantes ocultas", () => {
    const withHidden = [...variants, variant("negro", "40", true)];
    expect(
      selectableValues(options, withHidden, { color: "negro" }).talla,
    ).toEqual(["42"]);
  });

  test("ignora una variante cuya clave no corresponde a las opciones", () => {
    const withBroken = [...variants, { variantKey: "x|y", hidden: false }];
    expect(selectableValues(options, withBroken, {})).toEqual(
      selectableValues(options, variants, {}),
    );
  });
});

describe("grupo con combinaciones faltantes", () => {
  test("desde Rojo y 40 se llega a Negro / 42 soltando lo elegido", () => {
    // Con Rojo y 40 elegidos, Negro y 42 están deshabilitados.
    const stuck = { color: "rojo", talla: "40" };
    const offered = selectableValues(options, variants, stuck);
    expect(offered.color).toEqual(["rojo"]);
    expect(offered.talla).toEqual(["40", "41"]);
    // Soltar los dos valores (tocarlos de nuevo) libera la combinación.
    expect(selectableValues(options, variants, {}).color).toContain("negro");
    const next = { color: "negro" };
    expect(selectableValues(options, variants, next).talla).toEqual(["42"]);
    expect(findChosenVariant(options, variants, { ...next, talla: "42" })).toBe(
      variants[2],
    );
  });
});

describe("findChosenVariant", () => {
  test("devuelve la variante de la combinación completa", () => {
    expect(
      findChosenVariant(options, variants, { color: "rojo", talla: "41" }),
    ).toBe(variants[1]);
  });

  test("devuelve null mientras falta una opción o la combinación no existe", () => {
    expect(findChosenVariant(options, variants, { color: "rojo" })).toBeNull();
    expect(
      findChosenVariant(options, variants, { color: "negro", talla: "40" }),
    ).toBeNull();
  });
});
