import { describe, expect, test, vi } from "vitest";
import { DishProductType, ServiceProductType } from "@/product/types";
import {
  costModifier,
  option,
  saleModifier,
} from "@/modifier/__TEST__/helpers";
import type { SaleModifier } from "@/modifier/types";
import {
  sendRound,
  type SendRoundDependencies,
} from "../../rounds/use-cases/send-round";

const input = {
  companyId: "company-1",
  orderId: "order-1",
  roundId: "round-1",
  requestHash: "hash-1",
  items: [
    { productId: "dish", quantity: 2, notes: "sin cebolla" },
    { productId: "dish", quantity: 1, notes: "término medio" },
    { productId: "service", quantity: 1 },
    { productId: "service", quantity: 2 },
  ],
};

const result = {
  orderId: "order-1",
  roundId: "round-1",
  number: 1,
  tableId: "table-1",
  printJobIds: [],
};

function dependencies(): SendRoundDependencies {
  return {
    findExisting: vi.fn().mockResolvedValue(null),
    findProducts: vi.fn().mockResolvedValue([
      {
        id: "dish",
        name: "Lomo",
        price: 25,
        type: DishProductType,
        kitchenId: "kitchen-1",
      },
      {
        id: "service",
        name: "Cubierto",
        price: 2,
        type: ServiceProductType,
        kitchenId: null,
      },
    ]),
    findSaleModifiers: vi.fn().mockResolvedValue([]),
    persist: vi.fn().mockResolvedValue(result),
  };
}

// Producto ficticio «Hamburguesa clásica» S/ 25.00 con «Extra queso» +3.00,
// «Ají» +0.00 y «Salsas» (hasta 2 opciones).
const burger = {
  id: "burger",
  name: "Hamburguesa clásica",
  price: 25,
  type: ServiceProductType,
  kitchenId: null,
};
const lemonade = { ...burger, id: "lemonade", name: "Limonada", price: 8 };
const cheese = costModifier("cheese", "Extra queso", "3.00", {
  productId: "burger",
});
const aji = costModifier("aji", "Ají", "0.00", { productId: "burger" });
const sauces = saleModifier({
  id: "sauces",
  productId: "lemonade",
  name: "Salsas",
  maxSelect: 2,
  options: [
    option({ id: "ice", name: "Hielo", cost: "0.50", sortOrder: 0 }),
    option({ id: "mint", name: "Menta", cost: "1.00", sortOrder: 1 }),
  ],
});

function withCatalog(catalog: SaleModifier[]) {
  const deps = dependencies();
  vi.mocked(deps.findProducts).mockImplementation(async (ids) =>
    [burger, lemonade].filter((product) => ids.includes(product.id)),
  );
  vi.mocked(deps.findSaleModifiers).mockResolvedValue(catalog);
  return deps;
}

const send = (
  deps: SendRoundDependencies,
  items: (typeof input)["items"] | Array<Record<string, unknown>>,
) => sendRound({ ...input, items: items as typeof input.items }, deps);

describe("sendRound", () => {
  test("keeps repeated dishes separate and groups other products in this round", async () => {
    const deps = dependencies();
    const response = await sendRound(input, deps);

    expect(response).toEqual({ success: true, data: result });
    expect(deps.persist).toHaveBeenCalledWith([
      expect.objectContaining({
        productId: "dish",
        quantity: 2,
        notes: "sin cebolla",
      }),
      expect.objectContaining({
        productId: "dish",
        quantity: 1,
        notes: "término medio",
      }),
      expect.objectContaining({ productId: "service", quantity: 3 }),
    ]);
  });

  test("returns an identical retry without persisting again", async () => {
    const deps = dependencies();
    vi.mocked(deps.findExisting).mockResolvedValue({
      orderId: input.orderId,
      requestHash: input.requestHash,
      result,
    });

    expect(await sendRound(input, deps)).toEqual({
      success: true,
      data: result,
    });
    expect(deps.findProducts).not.toHaveBeenCalled();
    expect(deps.persist).not.toHaveBeenCalled();
  });

  test("rejects reuse of a round id with different content", async () => {
    const deps = dependencies();
    vi.mocked(deps.findExisting).mockResolvedValue({
      orderId: input.orderId,
      requestHash: "other",
      result,
    });

    expect((await sendRound(input, deps)).success).toBe(false);
    expect(deps.persist).not.toHaveBeenCalled();
  });

  test("no fusiona el mismo producto con modificadores distintos y suma el costo al precio [P14]", async () => {
    const deps = withCatalog([cheese, aji]);
    await send(deps, [
      {
        productId: "burger",
        quantity: 1,
        modifiers: [{ modifierId: "cheese", quantity: 1 }],
      },
      {
        productId: "burger",
        quantity: 1,
        modifiers: [{ modifierId: "aji", quantity: 1 }],
      },
    ]);

    const lines = vi.mocked(deps.persist).mock.calls[0][0];
    expect(lines).toHaveLength(2);
    expect(lines.map((line) => line.productPrice)).toEqual([28, 25]);
    expect(lines.map((line) => line.basePrice)).toEqual([25, 25]);
    expect(lines[0].modifiers).toEqual([
      expect.objectContaining({
        modifierName: "Extra queso",
        optionName: null,
        cost: 3,
        quantity: 1,
      }),
    ]);
  });

  test("la misma elección en otro orden es una sola línea [P14]", async () => {
    const deps = withCatalog([sauces]);
    await send(deps, [
      {
        productId: "lemonade",
        quantity: 1,
        modifiers: [
          { modifierId: "sauces", optionId: "ice", quantity: 1 },
          { modifierId: "sauces", optionId: "mint", quantity: 1 },
        ],
      },
      {
        productId: "lemonade",
        quantity: 2,
        modifiers: [
          { modifierId: "sauces", optionId: "mint", quantity: 1 },
          { modifierId: "sauces", optionId: "ice", quantity: 1 },
        ],
      },
    ]);

    const lines = vi.mocked(deps.persist).mock.calls[0][0];
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ quantity: 3, productPrice: 9.5 });
  });

  test("al agrupar líneas iguales en la ronda une sus notas con « · » [P15]", async () => {
    const deps = withCatalog([]);
    await send(deps, [
      { productId: "lemonade", quantity: 1, notes: "bien helada" },
      { productId: "lemonade", quantity: 1, notes: "sin hielo" },
    ]);

    expect(vi.mocked(deps.persist).mock.calls[0][0]).toEqual([
      expect.objectContaining({
        quantity: 2,
        notes: "bien helada · sin hielo",
      }),
    ]);
  });

  test("la nota libre se conserva junto a los modificadores y no cambia el precio ni la huella [P13]", async () => {
    const deps = withCatalog([cheese]);
    const modifiers = [{ modifierId: "cheese", quantity: 1 }];
    await send(deps, [
      { productId: "burger", quantity: 1, modifiers, notes: "bien cocida" },
    ]);
    await send(deps, [{ productId: "burger", quantity: 1, modifiers }]);

    const [withNote] = vi.mocked(deps.persist).mock.calls[0][0];
    const [withoutNote] = vi.mocked(deps.persist).mock.calls[1][0];
    expect(withNote.notes).toBe("bien cocida");
    expect(withNote.productPrice).toBe(withoutNote.productPrice);
    expect(withNote.modifiersKey).toBe(withoutNote.modifiersKey);
  });

  test("una opción desactivada rechaza la ronda con el índice de la línea y no envía nada [P18]", async () => {
    const inactive = saleModifier({
      id: "extras",
      productId: "burger",
      name: "Extras",
      options: [option({ id: "aji-opt", name: "Ají", active: false })],
    });
    const deps = withCatalog([cheese, inactive]);

    const response = await send(deps, [
      {
        productId: "burger",
        quantity: 1,
        modifiers: [{ modifierId: "cheese", quantity: 1 }],
      },
      {
        productId: "burger",
        quantity: 1,
        modifiers: [{ modifierId: "extras", optionId: "aji-opt", quantity: 1 }],
      },
    ]);

    expect(response).toEqual({
      success: false,
      type: "LineRejected",
      lineIndex: 1,
      message: "La opción «Ají» ya no está disponible. Edita la línea",
    });
    expect(deps.persist).not.toHaveBeenCalled();
  });

  test("un modificador de otra empresa no está en el catálogo y rechaza la ronda", async () => {
    const deps = withCatalog([cheese]);
    const response = await send(deps, [
      {
        productId: "burger",
        quantity: 1,
        modifiers: [{ modifierId: "foreign", quantity: 1 }],
      },
    ]);

    expect(response).toMatchObject({
      success: false,
      type: "LineRejected",
      lineIndex: 0,
    });
    expect(deps.persist).not.toHaveBeenCalled();
  });

  test("una nota unida de más de 200 caracteres rechaza la línea que la desborda", async () => {
    const deps = withCatalog([]);
    const response = await send(deps, [
      { productId: "lemonade", quantity: 1, notes: "a".repeat(120) },
      { productId: "lemonade", quantity: 1, notes: "b".repeat(120) },
    ]);

    expect(response).toMatchObject({
      success: false,
      type: "LineRejected",
      lineIndex: 1,
    });
    expect(deps.persist).not.toHaveBeenCalled();
  });

  test("un precio negativo por modificadores rechaza la línea", async () => {
    const discount = costModifier("discount", "Sin papas", "-30.00", {
      productId: "burger",
    });
    const deps = withCatalog([discount]);
    const response = await send(deps, [
      {
        productId: "burger",
        quantity: 1,
        modifiers: [{ modifierId: "discount", quantity: 1 }],
      },
    ]);

    expect(response).toMatchObject({
      success: false,
      type: "LineRejected",
      lineIndex: 0,
    });
  });

  test("un envío sin modifiers (borrador viejo) se valora al precio del producto", async () => {
    const deps = withCatalog([cheese]);
    await send(deps, [{ productId: "burger", quantity: 2 }]);

    expect(vi.mocked(deps.persist).mock.calls[0][0]).toEqual([
      expect.objectContaining({
        productPrice: 25,
        basePrice: 25,
        modifiersKey: "",
        modifiers: [],
      }),
    ]);
  });
});
