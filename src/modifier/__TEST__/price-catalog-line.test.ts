import { describe, expect, test } from "vitest";
import { Prisma } from "@prisma/client";
import { priceCatalogLine } from "@/modifier/use-cases/price-catalog-line";
import {
  costModifier,
  option,
  saleModifier,
} from "@/modifier/__TEST__/helpers";

const product = {
  id: "prod-1",
  name: "Hamburguesa clásica",
  price: new Prisma.Decimal("25.00"),
};

const cooking = saleModifier({
  id: "cooking",
  name: "Punto de cocción",
  minSelect: 1,
  maxSelect: 1,
  sortOrder: 0,
  options: [
    option({ id: "cook-juicy", name: "Jugoso", cost: 0, sortOrder: 0 }),
    option({ id: "cook-well", name: "Bien cocido", cost: 0, sortOrder: 1 }),
  ],
});
const cheese = costModifier("cheese", "Extra queso", "3.00", {
  sortOrder: 1,
});
const sauces = saleModifier({
  id: "sauces",
  name: "Salsas",
  minSelect: 0,
  maxSelect: 2,
  sortOrder: 2,
  options: [
    option({ id: "sauce-mayo", name: "Mayonesa", cost: "1.00", sortOrder: 0 }),
    option({ id: "sauce-chili", name: "Ají", cost: "1.50", sortOrder: 1 }),
    option({
      id: "sauce-old",
      name: "Rocoto",
      cost: "2.00",
      sortOrder: 2,
      active: false,
    }),
  ],
});
const noFries = costModifier("no-fries", "Sin papas", "-2.00", {
  sortOrder: 3,
});
const catalog = [cooking, cheese, sauces, noFries];

const run = (
  selections: Parameters<typeof priceCatalogLine>[0]["selections"],
  overrides: Partial<Parameters<typeof priceCatalogLine>[0]> = {},
) => priceCatalogLine({ product, selections, catalog, ...overrides });

describe("priceCatalogLine", () => {
  test("suma el costo de lo elegido al precio unitario en CATALOG, con costo cero y con costo negativo", () => {
    const result = run([
      { modifierId: "cooking", optionId: "cook-well", quantity: 1 },
      { modifierId: "cheese", quantity: 1 },
      { modifierId: "sauces", optionId: "sauce-chili", quantity: 1 },
    ]);

    expect(result).toMatchObject({
      success: true,
      data: { basePrice: 25, productPrice: 29.5 },
    });

    const withNegative = run([
      { modifierId: "cooking", optionId: "cook-juicy", quantity: 1 },
      { modifierId: "no-fries", quantity: 1 },
    ]);
    expect(withNegative).toMatchObject({
      success: true,
      data: { productPrice: 23 },
    });
  });

  test("multiplica el costo por la cantidad elegida", () => {
    const result = run([
      { modifierId: "cooking", optionId: "cook-juicy", quantity: 1 },
      { modifierId: "cheese", quantity: 2 },
    ]);
    expect(result).toMatchObject({ success: true, data: { productPrice: 31 } });
  });

  test("copia los modificadores en el orden de la ficha con su huella", () => {
    const result = run([
      { modifierId: "sauces", optionId: "sauce-chili", quantity: 1 },
      { modifierId: "cooking", optionId: "cook-well", quantity: 1 },
    ]);
    if (!result.success) throw new Error("se esperaba éxito");

    expect(result.data.modifiers).toEqual([
      {
        modifierId: "cooking",
        optionId: "cook-well",
        modifierName: "Punto de cocción",
        optionName: "Bien cocido",
        quantity: 1,
        cost: 0,
        modifierExternalRef: null,
        optionExternalRef: null,
        sortOrder: 0,
      },
      {
        modifierId: "sauces",
        optionId: "sauce-chili",
        modifierName: "Salsas",
        optionName: "Ají",
        quantity: 1,
        cost: 1.5,
        modifierExternalRef: null,
        optionExternalRef: null,
        sortOrder: 1,
      },
    ]);
    expect(result.data.modifiersKey).toBe("cook-well:1|sauce-chili:1");
  });

  test("un modificador sin opciones se elige sin opción y uno con opciones la exige", () => {
    const optional = costModifier("opt", "Servilletas", "0.00");
    const ok = priceCatalogLine({
      product,
      selections: [{ modifierId: "opt", quantity: 1 }],
      catalog: [optional],
    });
    expect(ok).toMatchObject({
      success: true,
      data: {
        modifiers: [{ optionId: "opt-implicit", optionName: null }],
        modifiersKey: "opt-implicit:1",
      },
    });

    const missingOption = run([{ modifierId: "cooking", quantity: 1 }]);
    expect(missingOption).toMatchObject({
      success: false,
      reason: "option_required",
      message: "Elige 1 opción en «Punto de cocción»",
    });

    const optionOnPlain = run([
      { modifierId: "cheese", optionId: "cook-juicy", quantity: 1 },
      { modifierId: "cooking", optionId: "cook-juicy", quantity: 1 },
    ]);
    expect(optionOnPlain).toMatchObject({
      success: false,
      reason: "option_not_applicable",
      message: "Edita la línea",
    });
  });

  test("rechaza un precio unitario negativo por costos negativos", () => {
    const cheap = { ...product, price: new Prisma.Decimal("1.00") };
    const result = priceCatalogLine({
      product: cheap,
      selections: [
        { modifierId: "cooking", optionId: "cook-juicy", quantity: 1 },
        { modifierId: "no-fries", quantity: 1 },
      ],
      catalog,
    });
    expect(result).toMatchObject({
      success: false,
      reason: "negative_price",
      message:
        "El precio de Hamburguesa clásica no puede quedar negativo con estos modificadores",
    });
  });

  test("acepta un precio unitario que queda exactamente en cero", () => {
    const free = { ...product, price: new Prisma.Decimal("2.00") };
    const result = priceCatalogLine({
      product: free,
      selections: [
        { modifierId: "cooking", optionId: "cook-juicy", quantity: 1 },
        { modifierId: "no-fries", quantity: 1 },
      ],
      catalog,
    });
    expect(result).toMatchObject({ success: true, data: { productPrice: 0 } });
  });

  test("rechaza modificadores no asignados, inactivos o fuera de minSelect/maxSelect en CATALOG", () => {
    const required = { modifierId: "cooking", optionId: "cook-juicy", quantity: 1 };

    expect(
      run([required, { modifierId: "ghost", quantity: 1 }]),
    ).toMatchObject({ success: false, reason: "modifier_unavailable" });

    const inactive = [{ ...cheese, active: false }, cooking];
    expect(
      priceCatalogLine({
        product,
        selections: [required, { modifierId: "cheese", quantity: 1 }],
        catalog: inactive,
      }),
    ).toMatchObject({
      success: false,
      reason: "modifier_unavailable",
      message: "El modificador «Extra queso» ya no está disponible. Edita la línea",
    });

    const otherProduct = [{ ...cheese, productId: "prod-2" }, cooking];
    expect(
      priceCatalogLine({
        product,
        selections: [required, { modifierId: "cheese", quantity: 1 }],
        catalog: otherProduct,
      }),
    ).toMatchObject({ success: false, reason: "modifier_unavailable" });

    expect(
      run([
        required,
        { modifierId: "sauces", optionId: "sauce-mayo", quantity: 1 },
        { modifierId: "sauces", optionId: "sauce-chili", quantity: 1 },
        { modifierId: "sauces", optionId: "sauce-old", quantity: 1 },
      ]),
    ).toMatchObject({ success: false, reason: "option_unavailable" });

    const tight = saleModifier({
      id: "tight",
      name: "Salsas",
      maxSelect: 1,
      options: [
        option({ id: "t1", name: "A" }),
        option({ id: "t2", name: "B" }),
      ],
    });
    expect(
      priceCatalogLine({
        product,
        selections: [
          { modifierId: "tight", optionId: "t1", quantity: 1 },
          { modifierId: "tight", optionId: "t2", quantity: 1 },
        ],
        catalog: [tight],
      }),
    ).toMatchObject({
      success: false,
      reason: "max_exceeded",
      message: "«Salsas» admite como máximo 1 opción",
    });

    expect(run([])).toMatchObject({
      success: false,
      reason: "min_not_met",
      message: "Elige 1 opción en «Punto de cocción»",
    });
  });

  test("informa el máximo en plural", () => {
    const result = run([
      { modifierId: "cooking", optionId: "cook-juicy", quantity: 1 },
      { modifierId: "sauces", optionId: "sauce-mayo", quantity: 1 },
      { modifierId: "sauces", optionId: "sauce-chili", quantity: 1 },
    ]);
    expect(result.success).toBe(true);

    const three = saleModifier({
      id: "three",
      name: "Salsas",
      maxSelect: 2,
      options: [
        option({ id: "a", name: "A" }),
        option({ id: "b", name: "B" }),
        option({ id: "c", name: "C" }),
      ],
    });
    expect(
      priceCatalogLine({
        product,
        selections: ["a", "b", "c"].map((optionId) => ({
          modifierId: "three",
          optionId,
          quantity: 1,
        })),
        catalog: [three],
      }),
    ).toMatchObject({
      reason: "max_exceeded",
      message: "«Salsas» admite como máximo 2 opciones",
    });
  });

  test("rechaza más de 10 unidades de una opción", () => {
    expect(
      run([
        { modifierId: "cooking", optionId: "cook-juicy", quantity: 1 },
        { modifierId: "cheese", quantity: 11 },
      ]),
    ).toMatchObject({
      success: false,
      reason: "quantity_exceeded",
      message: "«Extra queso» admite como máximo 10 por opción",
    });
  });

  test("rechaza una opción desactivada con «La opción «Ají» ya no está disponible. Edita la línea»", () => {
    const deactivated = saleModifier({
      id: "sauces",
      name: "Salsas",
      options: [option({ id: "sauce-chili", name: "Ají", active: false })],
    });
    expect(
      priceCatalogLine({
        product,
        selections: [
          { modifierId: "sauces", optionId: "sauce-chili", quantity: 1 },
        ],
        catalog: [deactivated],
      }),
    ).toMatchObject({
      success: false,
      reason: "option_unavailable",
      message: "La opción «Ají» ya no está disponible. Edita la línea",
    });
  });

  test("una opción de otro modificador no es válida", () => {
    expect(
      run([{ modifierId: "cooking", optionId: "sauce-mayo", quantity: 1 }]),
    ).toMatchObject({ success: false, reason: "option_unavailable" });
  });

  test("un modificador Siempre incluido es obligatorio y suma su costo", () => {
    const always = costModifier("fee", "Cargo de servicio", "2.50", {
      minSelect: 1,
    });
    expect(
      priceCatalogLine({ product, selections: [], catalog: [always] }),
    ).toMatchObject({
      success: false,
      reason: "min_not_met",
      message: "Elige 1 opción en «Cargo de servicio»",
    });
    expect(
      priceCatalogLine({
        product,
        selections: [{ modifierId: "fee", quantity: 1 }],
        catalog: [always],
      }),
    ).toMatchObject({ success: true, data: { productPrice: 27.5 } });
  });

  test("una elección única opcional sin opción marcada se acepta", () => {
    const optionalSingle = saleModifier({
      id: "ice",
      name: "Hielo",
      minSelect: 0,
      maxSelect: 1,
      options: [
        option({ id: "ice-a", name: "Con hielo" }),
        option({ id: "ice-b", name: "Sin hielo" }),
      ],
    });
    expect(
      priceCatalogLine({ product, selections: [], catalog: [optionalSingle] }),
    ).toMatchObject({
      success: true,
      data: { productPrice: 25, modifiers: [], modifiersKey: "" },
    });
  });

  test("el costo se suma al precio por kilo de un producto por peso", () => {
    const byWeight = {
      id: "weight",
      name: "Cecina",
      price: new Prisma.Decimal("40.00"),
    };
    expect(
      priceCatalogLine({
        product: byWeight,
        selections: [{ modifierId: "pack", quantity: 1 }],
        catalog: [costModifier("pack", "Empaque", "4.00", { productId: "weight" })],
      }),
    ).toMatchObject({ success: true, data: { productPrice: 44 } });
  });

  test("copia las referencias externas de lo gestionado", () => {
    const managed = costModifier("ext", "Extra", "1.00", {
      externalRef: "mod-prueba-1",
      options: [
        option({
          id: "ext-implicit",
          name: "Extra",
          cost: "1.00",
          implicit: true,
          externalRef: null,
        }),
      ],
    });
    const result = priceCatalogLine({
      product,
      selections: [{ modifierId: "ext", quantity: 1 }],
      catalog: [managed],
    });
    if (!result.success) throw new Error("se esperaba éxito");
    expect(result.data.modifiers[0].modifierExternalRef).toBe("mod-prueba-1");
  });
});
