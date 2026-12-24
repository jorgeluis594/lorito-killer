import { describe, expect, test } from "vitest";
import { randomUUID } from "node:crypto";
import {
  planProductGroupSave,
  type ProductGroupState,
} from "@/product/groups/use-cases/plan-product-group-save";
import type { SaveProductGroupInput } from "@/product/groups/schema";
import { variantKey } from "@/product/groups/use-cases/variant-identity";
import type { ProductGroup } from "@/product/groups/types";

const ids = {
  color: randomUUID(),
  talla: randomUUID(),
  rojo: randomUUID(),
  negro: randomUUID(),
  v40: randomUUID(),
  v41: randomUUID(),
  v42: randomUUID(),
};
const options = [
  {
    id: ids.color,
    name: "Color",
    values: [
      { id: ids.rojo, name: "Rojo" },
      { id: ids.negro, name: "Negro" },
    ],
  },
  {
    id: ids.talla,
    name: "Talla",
    values: [
      { id: ids.v40, name: "40" },
      { id: ids.v41, name: "41" },
      { id: ids.v42, name: "42" },
    ],
  },
];

const base = {
  groupId: randomUUID(),
  name: "Adidas F50 Club",
  description: "",
  categoryIds: [],
  options,
  deletedProductIds: [],
};

const newVariant = (
  color: string,
  talla: string,
  extra: Record<string, unknown> = {},
) => ({
  kind: "new" as const,
  productId: randomUUID(),
  valueIds: [color, talla],
  sku: null,
  price: 189,
  purchasePrice: null,
  hidden: false,
  initialStock: 0,
  ...extra,
});

const six = (): SaveProductGroupInput["variants"] =>
  [ids.rojo, ids.negro].flatMap((c) =>
    [ids.v40, ids.v41, ids.v42].map((t) => newVariant(c, t)),
  );

const emptyState: ProductGroupState = {
  group: null,
  products: [],
  skuOwners: [],
};

const stateProduct = (
  over: Partial<ProductGroupState["products"][number]>,
) => ({
  id: randomUUID(),
  groupId: null as string | null,
  groupName: null as string | null,
  variantKey: null as string | null,
  productType:
    "SINGLE_PRODUCT" as ProductGroupState["products"][number]["productType"],
  unitType: "UNIT" as ProductGroupState["products"][number]["unitType"],
  name: "Producto",
  stock: 0,
  hasSales: false,
  packageNames: [],
  ...over,
});

const input = (
  over: Partial<SaveProductGroupInput> = {},
): SaveProductGroupInput =>
  ({ ...base, variants: six(), ...over }) as SaveProductGroupInput;

const rejection = (result: ReturnType<typeof planProductGroupSave>) => {
  expect(result.success).toBe(false);
  if (result.success) throw new Error("se esperaba un rechazo");
  return result;
};

const updatedAt = new Date("2026-12-23T10:00:00.000Z");
const savedGroup = (over: Partial<ProductGroup> = {}): ProductGroup => ({
  id: base.groupId,
  companyId: "c",
  name: base.name,
  options,
  updatedAt,
  ...over,
});

/** Un grupo guardado con Rojo / 40 y Rojo / 41. */
const saved = () => {
  const a = stateProduct({
    groupId: base.groupId,
    groupName: base.name,
    variantKey: variantKey([ids.rojo, ids.v40]),
    name: "Adidas F50 Club - Rojo / 40",
    stock: 4,
  });
  const b = stateProduct({
    groupId: base.groupId,
    groupName: base.name,
    variantKey: variantKey([ids.rojo, ids.v41]),
    name: "Adidas F50 Club - Rojo / 41",
  });
  const state: ProductGroupState = {
    group: savedGroup(),
    products: [a, b],
    skuOwners: [],
  };
  const existing = (p: typeof a, valueIds: string[], extra = {}) => ({
    kind: "existing" as const,
    productId: p.id,
    valueIds,
    sku: null,
    price: 189,
    purchasePrice: null,
    hidden: false,
    ...extra,
  });
  return { a, b, state, existing };
};

describe("planProductGroupSave", () => {
  test("crea seis variantes con su nombre completo a partir de dos colores y tres tallas", () => {
    const result = planProductGroupSave(input(), emptyState);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.creates).toHaveLength(6);
    expect(result.data.creates.map((v) => v.name)).toEqual(
      expect.arrayContaining([
        "Adidas F50 Club - Rojo / 40",
        "Adidas F50 Club - Negro / 42",
      ]),
    );
    expect(result.data.updates).toEqual([]);
    expect(result.data.deletes).toEqual([]);
    expect(result.data.options).toEqual(options);
  });

  test("convierte un producto existente en variante y conserva su id", () => {
    const product = stateProduct({ name: "Adidas F50 Club rojo 40", stock: 4 });
    const variants = [
      {
        kind: "existing" as const,
        productId: product.id,
        valueIds: [ids.rojo, ids.v40],
        sku: "F50R40",
        price: 189,
        purchasePrice: 100,
        hidden: false,
      },
      newVariant(ids.rojo, ids.v41),
    ];
    const result = planProductGroupSave(
      input({
        options: [
          { ...options[0], values: [options[0].values[0]] },
          { ...options[1], values: options[1].values.slice(0, 2) },
        ],
        variants,
      }),
      { ...emptyState, products: [product] },
    );
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.updates).toHaveLength(1);
    expect(result.data.updates[0]).toMatchObject({
      productId: product.id,
      name: "Adidas F50 Club - Rojo / 40",
      sku: "F50R40",
    });
    expect(result.data.creates).toHaveLength(1);
  });

  test("rechaza el guardado cuando el grupo cambió desde que se abrió la ficha", () => {
    const { state, a, b, existing } = saved();
    const result = rejection(
      planProductGroupSave(
        input({
          expectedUpdatedAt: "2026-12-23T09:00:00.000Z",
          variants: [
            existing(a, [ids.rojo, ids.v40]),
            existing(b, [ids.rojo, ids.v41]),
          ],
        }),
        state,
      ),
    );
    expect(result.type).toBe("ProductGroupChanged");
  });

  test("rechaza crear un grupo cuyo id ya existe", () => {
    const { state } = saved();
    const result = rejection(planProductGroupSave(input(), state));
    expect(result.type).toBe("ProductGroupExists");
  });

  test("rechaza dos variantes con la misma combinación", () => {
    const variants = six();
    variants[1] = { ...variants[1], valueIds: variants[0].valueIds };
    const result = rejection(
      planProductGroupSave(input({ variants }), emptyState),
    );
    expect(result.type).toBe("ProductGroupInvalid");
    expect(result.rows?.map((r) => r.productId)).toContain(
      variants[1].productId,
    );
  });

  test("rechaza valores repetidos sin distinguir mayúsculas ni espacios", () => {
    const result = rejection(
      planProductGroupSave(
        input({
          options: [
            {
              ...options[0],
              values: [
                { id: ids.rojo, name: "Rojo" },
                { id: ids.negro, name: " rojo " },
              ],
            },
            options[1],
          ],
        }),
        emptyState,
      ),
    );
    expect(result.type).toBe("ProductGroupInvalid");
  });

  test("rechaza una entrada que omite una variante guardada sin eliminarla", () => {
    const { state, a, existing } = saved();
    const result = rejection(
      planProductGroupSave(
        input({
          expectedUpdatedAt: updatedAt.toISOString(),
          variants: [existing(a, [ids.rojo, ids.v40])],
        }),
        state,
      ),
    );
    expect(result.type).toBe("ProductGroupInvalid");
  });

  test("rechaza cambiar la talla de una variante guardada", () => {
    const { state, a, b, existing } = saved();
    const result = rejection(
      planProductGroupSave(
        input({
          expectedUpdatedAt: updatedAt.toISOString(),
          variants: [
            existing(a, [ids.rojo, ids.v42]),
            existing(b, [ids.rojo, ids.v41]),
          ],
        }),
        state,
      ),
    );
    expect(result.rows?.[0]).toMatchObject({ productId: a.id });
  });

  test("asigna el valor elegido a las variantes guardadas al agregar una opción", () => {
    const { state, a, b, existing } = saved();
    const material = {
      id: randomUUID(),
      name: "Material",
      values: [
        { id: randomUUID(), name: "Cuero" },
        { id: randomUUID(), name: "Tela" },
      ],
    };
    const [cuero, tela] = material.values;
    const result = planProductGroupSave(
      input({
        expectedUpdatedAt: updatedAt.toISOString(),
        options: [...options, material],
        variants: [
          existing(a, [ids.rojo, ids.v40, cuero.id]),
          existing(b, [ids.rojo, ids.v41, cuero.id]),
          newVariant(ids.rojo, ids.v40, {
            valueIds: [ids.rojo, ids.v40, tela.id],
          }),
        ],
      }),
      state,
    );
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.updates.map((u) => u.name)).toEqual([
      "Adidas F50 Club - Rojo / 40 / Cuero",
      "Adidas F50 Club - Rojo / 41 / Cuero",
    ]);
    expect(result.data.updates[0].variantKey).toBe(
      variantKey([ids.rojo, ids.v40, cuero.id]),
    );
    expect(result.data.creates).toHaveLength(1);
  });

  test("rechaza vincular un producto por kilo, un pack o una variante de otro producto", () => {
    const kg = stateProduct({ unitType: "KG" });
    const pack = stateProduct({
      productType: "PACKAGE_PRODUCT",
      unitType: null,
    });
    const other = stateProduct({
      groupId: randomUUID(),
      groupName: "Adidas F50 Pro",
      variantKey: "x",
    });
    for (const [product, key] of [
      [kg, ids.v40],
      [pack, ids.v41],
      [other, ids.v42],
    ] as const) {
      const result = rejection(
        planProductGroupSave(
          input({
            variants: [
              {
                kind: "existing",
                productId: product.id,
                valueIds: [ids.rojo, key],
                sku: null,
                price: 10,
                purchasePrice: null,
                hidden: false,
              },
            ],
          }),
          { ...emptyState, products: [product] },
        ),
      );
      expect(result.rows?.[0]).toMatchObject({
        productId: product.id,
        field: "product",
      });
    }
    const other2 = rejection(
      planProductGroupSave(
        input({
          variants: [
            {
              kind: "existing",
              productId: other.id,
              valueIds: [ids.rojo, ids.v42],
              sku: null,
              price: 10,
              purchasePrice: null,
              hidden: false,
            },
          ],
        }),
        { ...emptyState, products: [other] },
      ),
    );
    expect(other2.rows?.[0].message).toBe(
      "Este producto ya es variante de Adidas F50 Pro",
    );
  });

  test("marca la fila cuando el código ya se usa en otro producto con otras mayúsculas", () => {
    const variants = six();
    variants[2] = { ...variants[2], sku: "f50r42" };
    const result = rejection(
      planProductGroupSave(input({ variants }), {
        ...emptyState,
        skuOwners: [
          { sku: "F50R42", productName: "Adidas F50 Club - Negro / 42" },
        ],
      }),
    );
    expect(result.rows?.[0]).toEqual({
      productId: variants[2].productId,
      field: "sku",
      message: "Ya usas este código en Adidas F50 Club - Negro / 42",
    });
  });

  test("rechaza eliminar la única variante", () => {
    const { state, a, b } = saved();
    const result = rejection(
      planProductGroupSave(
        {
          ...input({ expectedUpdatedAt: updatedAt.toISOString() }),
          variants: [],
          deletedProductIds: [a.id, b.id],
        },
        { ...state, products: [{ ...a, stock: 0 }, b] },
      ),
    );
    expect(result.type).toBe("ProductGroupInvalid");
  });

  test("el rechazo de eliminar nombra la combinación aunque un valor contenga un guion", () => {
    const { state, a, b, existing } = saved();
    const renamed = options.map((option) =>
      option.id === ids.color
        ? {
            ...option,
            values: option.values.map((v) =>
              v.id === ids.rojo ? { ...v, name: "Rojo - claro" } : v,
            ),
          }
        : option,
    );
    const result = rejection(
      planProductGroupSave(
        input({
          expectedUpdatedAt: updatedAt.toISOString(),
          options: renamed,
          variants: [existing(b, [ids.rojo, ids.v41])],
          deletedProductIds: [a.id],
        }),
        {
          ...state,
          group: savedGroup({ options: renamed }),
          products: [{ ...a, hasSales: true }, b],
        },
      ),
    );
    expect(result.rows?.[0].message).toBe(
      "Rojo - claro / 40 ya tiene ventas. Puedes ocultarla",
    );
  });

  test("rechaza ocultar una variante que está en un pack", () => {
    const { state, a, b, existing } = saved();
    const result = rejection(
      planProductGroupSave(
        input({
          expectedUpdatedAt: updatedAt.toISOString(),
          variants: [
            existing(a, [ids.rojo, ids.v40], { hidden: true }),
            existing(b, [ids.rojo, ids.v41]),
          ],
        }),
        {
          ...state,
          products: [{ ...a, packageNames: ["Pack Futbol"] }, b],
        },
      ),
    );
    expect(result.rows?.[0]).toMatchObject({
      productId: a.id,
      field: "hidden",
    });
  });

  test("quita de la opción el valor que se quedó sin variantes", () => {
    const { state, a, b, existing } = saved();
    const result = planProductGroupSave(
      input({
        expectedUpdatedAt: updatedAt.toISOString(),
        variants: [existing(a, [ids.rojo, ids.v40])],
        deletedProductIds: [b.id],
      }),
      state,
    );
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.deletes).toEqual([b.id]);
    expect(result.data.options[0].values.map((v) => v.name)).toEqual(["Rojo"]);
    expect(result.data.options[1].values.map((v) => v.name)).toEqual(["40"]);
  });

  test("nunca planifica stock para una variante guardada", () => {
    const { state, a, b, existing } = saved();
    const result = planProductGroupSave(
      input({
        expectedUpdatedAt: updatedAt.toISOString(),
        variants: [
          existing(a, [ids.rojo, ids.v40], { stock: 99 }),
          existing(b, [ids.rojo, ids.v41]),
        ],
      }),
      state,
    );
    expect(result.success).toBe(true);
    if (!result.success) return;
    for (const update of result.data.updates) {
      expect(update).not.toHaveProperty("stock");
    }
  });
});
