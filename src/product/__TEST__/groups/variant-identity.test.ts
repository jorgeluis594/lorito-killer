import { describe, expect, test } from "vitest";
import type { ProductGroupOption } from "@/product/groups/types";
import {
  DELETION_BLOCK_MESSAGE,
  sortVariants,
  variantDeletionBlock,
  variantFullName,
  variantKey,
  variantValues,
} from "@/product/groups/use-cases/variant-identity";

const color: ProductGroupOption = {
  id: "opt-color",
  name: "Color",
  values: [
    { id: "v-rojo", name: "Rojo" },
    { id: "v-negro", name: "Negro" },
  ],
};
const talla: ProductGroupOption = {
  id: "opt-talla",
  name: "Talla",
  values: [
    { id: "v-42", name: "42" },
    { id: "v-40", name: "40" },
    { id: "v-41", name: "41" },
  ],
};

describe("identidad de la variante", () => {
  test("la clave de la variante no cambia al reordenar las opciones", () => {
    const key = variantKey(["v-rojo", "v-42"]);
    expect(variantKey(["v-42", "v-rojo"])).toBe(key);
    expect(key).toBe("v-42|v-rojo");
    expect(variantValues([color, talla], key)).toEqual(
      variantValues([talla, color], key)?.reverse(),
    );
  });

  test("no corresponde una clave con valores ajenos, faltantes o repetidos de una opción", () => {
    expect(variantValues([color, talla], "v-rojo|v-ajeno")).toBeNull();
    expect(variantValues([color, talla], "v-rojo")).toBeNull();
    expect(variantValues([color, talla], "v-rojo|v-negro")).toBeNull();
  });

  test("compone Adidas F50 Club - Rojo / 42 en el orden de las opciones", () => {
    const values = variantValues(
      [color, talla],
      variantKey(["v-42", "v-rojo"]),
    );
    expect(values).toEqual([
      { id: "v-rojo", name: "Rojo" },
      { id: "v-42", name: "42" },
    ]);
    expect(variantFullName("Adidas F50 Club", values!)).toBe(
      "Adidas F50 Club - Rojo / 42",
    );
  });

  test("ordena 40, 41 y 42 como los escribió el usuario", () => {
    const options = [
      { ...talla, values: [talla.values[1], talla.values[2], talla.values[0]] },
    ];
    const variants = ["v-42", "v-40", "v-41"].map((id) => ({ variantKey: id }));
    expect(sortVariants(options, variants).map((v) => v.variantKey)).toEqual([
      "v-40",
      "v-41",
      "v-42",
    ]);
  });

  test("ordena primero por opción y deja al final las claves que no corresponden", () => {
    const variants = [
      { variantKey: "v-negro|v-40" },
      { variantKey: "x|y" },
      { variantKey: "v-rojo|v-42" },
      { variantKey: "v-rojo|v-40" },
    ];
    expect(
      sortVariants([color, talla], variants).map((v) => v.variantKey),
    ).toEqual(["v-rojo|v-42", "v-rojo|v-40", "v-negro|v-40", "x|y"]);
  });

  test("bloquea eliminar una variante con ventas, con stock o dentro de un pack", () => {
    const free = { hasSales: false, stock: 0, packageNames: [] };
    expect(variantDeletionBlock({ ...free, stock: -1 })).toBe("stock");
    expect(variantDeletionBlock(free)).toBeNull();
    expect(variantDeletionBlock({ ...free, hasSales: true, stock: 3 })).toBe(
      "sales",
    );
    expect(
      variantDeletionBlock({ ...free, stock: 3, packageNames: ["Pack"] }),
    ).toBe("stock");
    expect(variantDeletionBlock({ ...free, packageNames: ["Pack"] })).toBe(
      "package",
    );
  });
});

describe("mensajes de bloqueo", () => {
  test("solo ventas y stock ofrecen ocultar; un pack pide sacarla del pack", () => {
    expect(DELETION_BLOCK_MESSAGE.sales).toContain("ocultarla");
    expect(DELETION_BLOCK_MESSAGE.stock).toContain("ocultarla");
    expect(DELETION_BLOCK_MESSAGE.package).not.toContain("ocultar");
    expect(DELETION_BLOCK_MESSAGE.package).toContain("pack");
  });
});
