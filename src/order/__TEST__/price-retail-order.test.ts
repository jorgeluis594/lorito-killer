import { describe, expect, test } from "vitest";
import { Prisma } from "@prisma/client";
import {
  priceRetailOrder,
  type PricingProduct,
} from "@/order/use-cases/price-retail-order";
import type { Order, OrderItem } from "@/order/types";
import type { SaleModifier } from "@/modifier/types";
import {
  costModifier,
  option,
  saleModifier,
} from "@/modifier/__TEST__/helpers";

const D = (value: string | number) => new Prisma.Decimal(value);

const hamburguesa: PricingProduct = {
  id: "hamburguesa",
  name: "Hamburguesa clásica",
  price: D("28.00"),
};
const plato: PricingProduct = {
  id: "plato",
  name: "Plato del día",
  price: D("29.50"),
};
const papas: PricingProduct = {
  id: "papas",
  name: "Papas",
  price: D("5.00"),
};

const extraQueso = (cost: string | number, productId = "hamburguesa") =>
  costModifier("extra-queso", "Extra queso", cost, { productId });

const snapshot = (modifier: SaleModifier, quantity = 1) => {
  const chosen = modifier.options[0];
  return {
    modifierId: modifier.id,
    optionId: chosen.id,
    modifierName: modifier.name,
    optionName: null,
    quantity,
    cost: chosen.cost.toNumber(),
    modifierExternalRef: null,
    optionExternalRef: null,
    sortOrder: 0,
  };
};

const line = (overrides: Partial<OrderItem> = {}): OrderItem => ({
  id: "line-1",
  productId: "hamburguesa",
  productName: "Hamburguesa clásica",
  productPrice: 28,
  quantity: 1,
  unitType: "unit",
  netTotal: 28,
  discountAmount: 0,
  total: 28,
  ...overrides,
});

const order = (items: OrderItem[], overrides: Partial<Order> = {}): Order => {
  const total = items.reduce((sum, item) => sum + item.total, 0);
  return {
    companyId: "tienda",
    orderItems: items,
    netTotal: total,
    discountAmount: 0,
    total,
    status: "pending",
    documentType: "ticket",
    payments: [
      {
        cashShiftId: "caja",
        amount: total,
        method: "credit_card",
      },
    ],
    createdAt: new Date("2026-12-20T10:00:00Z"),
    ...overrides,
  };
};

const price = (
  input: Order,
  {
    products = [hamburguesa, plato, papas],
    catalog = [] as SaleModifier[],
  } = {},
) =>
  priceRetailOrder(input, {
    findProducts: async (ids) => products.filter((p) => ids.includes(p.id)),
    findSaleModifiers: async (ids) =>
      catalog.filter((m) => ids.includes(m.productId)),
  });

describe("priceRetailOrder", () => {
  test("ignora el precio enviado por una sesión de usuario", async () => {
    const result = await price(
      order([line({ productPrice: 1, total: 1, netTotal: 1 })]),
    );

    expect(result).toMatchObject({
      success: false,
      type: "PriceChanged",
      repriced: [{ lineIndex: 0, productPrice: 28 }],
      total: 28,
      previousTotal: 1,
    });
  });

  test("valora cada línea con el precio del servidor y recalcula los totales", async () => {
    const result = await price(
      order([line({ quantity: 2, netTotal: 56, total: 56 })]),
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.orderItems[0]).toMatchObject({
      productPrice: 28,
      basePrice: 28,
      priceSource: "catalog",
      modifiersKey: "",
      modifiers: [],
      externalRef: null,
      description: null,
      netTotal: 56,
      total: 56,
    });
    expect(result.data.total).toBe(56);
  });

  test("descarta la procedencia y la referencia que traiga el cliente", async () => {
    const result = await price(
      order([
        line({
          priceSource: "provided",
          externalRef: "ext-1",
          description: "texto libre",
          basePrice: null,
        }),
      ]),
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.orderItems[0]).toMatchObject({
      priceSource: "catalog",
      externalRef: null,
      description: null,
      basePrice: 28,
    });
  });

  test("suma el costo de los modificadores y arma la huella y las copias", async () => {
    const catalog = [extraQueso("3.00")];
    const result = await price(
      order([
        line({
          productPrice: 31,
          netTotal: 31,
          total: 31,
          modifiers: [snapshot(catalog[0])],
        }),
      ]),
      { catalog },
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    const [item] = result.data.orderItems;
    expect(item.productPrice).toBe(31);
    expect(item.basePrice).toBe(28);
    expect(item.modifiersKey).toBe("extra-queso-implicit:1");
    expect(item.modifiers).toHaveLength(1);
    expect(item.modifiers![0]).toMatchObject({
      modifierId: "extra-queso",
      modifierName: "Extra queso",
      cost: 3,
    });
  });

  test("aplica el descuento de la línea y el del pedido sobre los precios del servidor", async () => {
    const result = await price(
      order(
        [
          line({
            quantity: 2,
            netTotal: 56,
            discountAmount: 6,
            total: 50,
            discount: { type: "amount", value: 6 },
          }),
        ],
        {
          discount: { type: "percent", value: 10 },
          netTotal: 50,
          discountAmount: 5,
          total: 45,
          payments: [
            { cashShiftId: "caja", amount: 45, method: "credit_card" },
          ],
        },
      ),
    );

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.orderItems[0]).toMatchObject({
      netTotal: 56,
      discountAmount: 6,
      total: 50,
    });
    expect(result.data).toMatchObject({
      netTotal: 50,
      discountAmount: 5,
      total: 45,
    });
  });

  test("un costo cambiado devuelve PriceChanged con el precio nuevo de la línea y el total nuevo", async () => {
    const catalog = [extraQueso("4.50")];
    const result = await price(
      order([
        line({
          productPrice: 31,
          netTotal: 31,
          total: 31,
          modifiers: [snapshot(extraQueso("3.00"))],
        }),
        line({
          id: "line-2",
          productId: "plato",
          productName: "Plato del día",
          productPrice: 28,
          netTotal: 28,
          total: 28,
        }),
      ]),
      { catalog },
    );

    expect(result).toMatchObject({
      success: false,
      type: "PriceChanged",
      repriced: [
        { lineIndex: 0, productPrice: 32.5 },
        { lineIndex: 1, productPrice: 29.5 },
      ],
      total: 62,
      previousTotal: 59,
    });
    expect((result as { message: string }).message).toBe(
      "Los precios de 2 productos cambiaron. El total ahora es S/ 62.00 (antes S/ 59.00). Revisa y vuelve a cobrar",
    );
  });

  test("el aviso nombra el producto cuando cambia el precio de una sola línea", async () => {
    const catalog = [extraQueso("4.50")];
    const result = await price(
      order([
        line({
          productPrice: 31,
          netTotal: 31,
          total: 31,
          modifiers: [snapshot(extraQueso("3.00"))],
        }),
      ]),
      { catalog },
    );

    expect((result as { message: string }).message).toBe(
      "El precio de Hamburguesa clásica cambió. El total ahora es S/ 32.50 (antes S/ 31.00). Revisa y vuelve a cobrar",
    );
  });

  test("una línea rechazada devuelve su índice y no crea la venta", async () => {
    const catalog = [
      costModifier("sin-papas", "Sin papas", "-8.00", { productId: "papas" }),
    ];
    const result = await price(
      order([
        line(),
        line({
          id: "line-2",
          productId: "papas",
          productName: "Papas",
          productPrice: 5,
          netTotal: 5,
          total: 5,
          modifiers: [snapshot(catalog[0])],
        }),
      ]),
      { catalog },
    );

    expect(result).toMatchObject({
      success: false,
      type: "LineRejected",
      lineIndex: 1,
      message:
        "El precio de Papas no puede quedar negativo con estos modificadores",
    });
  });

  test("una línea con un modificador de otra empresa se rechaza", async () => {
    // El catálogo solo trae lo de la empresa: el modificador ajeno no existe para ella.
    const result = await price(
      order([
        line({
          modifiers: [snapshot(extraQueso("3.00"))],
          productPrice: 31,
          total: 31,
          netTotal: 31,
        }),
      ]),
      { catalog: [] },
    );

    expect(result).toMatchObject({
      success: false,
      type: "LineRejected",
      lineIndex: 0,
    });
  });

  test("una opción desactivada rechaza la línea con el texto del catálogo", async () => {
    const catalog = [
      saleModifier({
        id: "punto",
        productId: "hamburguesa",
        name: "Punto de cocción",
        options: [option({ id: "jugoso", name: "Jugoso", active: false })],
      }),
    ];
    const result = await price(
      order([
        line({
          modifiers: [
            {
              ...snapshot(extraQueso("0")),
              modifierId: "punto",
              optionId: "jugoso",
              modifierName: "Punto de cocción",
              optionName: "Jugoso",
            },
          ],
        }),
      ]),
      { catalog },
    );

    expect(result).toMatchObject({
      success: false,
      type: "LineRejected",
      lineIndex: 0,
    });
  });

  test("un producto que no es de la empresa se rechaza como línea rechazada", async () => {
    const result = await price(order([line({ productId: "ajeno" })]));

    expect(result).toMatchObject({
      success: false,
      type: "LineRejected",
      lineIndex: 0,
    });
  });

  test("un pedido sin líneas se rechaza", async () => {
    const result = await price(order([]));
    expect(result.success).toBe(false);
  });

  test("una cantidad no válida se rechaza con el índice de la línea", async () => {
    const result = await price(order([line({ quantity: 0 })]));
    expect(result).toMatchObject({
      success: false,
      type: "LineRejected",
      lineIndex: 0,
    });
  });

  test("exige que los pagos sumen el total recalculado", async () => {
    const input = order([line()], {
      payments: [{ cashShiftId: "caja", amount: 10, method: "credit_card" }],
    });
    const result = await price(input);

    expect(result.success).toBe(false);
    expect(result).not.toHaveProperty("type", "PriceChanged");
  });

  test("un producto sin modificadores repetido en dos líneas se valora línea a línea", async () => {
    const result = await price(
      order([
        line({
          id: "a",
          productId: "papas",
          productName: "Papas",
          productPrice: 5,
          netTotal: 5,
          total: 5,
        }),
        line({
          id: "b",
          productId: "papas",
          productName: "Papas",
          productPrice: 5,
          netTotal: 5,
          total: 5,
        }),
      ]),
    );
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.total).toBe(10);
  });

  test("un importe que no es número se rechaza como respuesta y no lanza", async () => {
    const bad = [
      order([line({ productPrice: "abc" as unknown as number })]),
      order([line({ productPrice: null as unknown as number })]),
      { ...order([line()]), total: undefined as unknown as number },
      order([
        line({ discount: { type: "amount", value: "x" as unknown as number } }),
      ]),
      order([line({ quantity: "2" as unknown as number })]),
    ];

    for (const input of bad) {
      const result = await price(input);
      expect(result).toMatchObject({ success: false });
      expect(result).not.toHaveProperty("type", "PriceChanged");
    }
  });

  test("una línea rechazada lleva producto y motivo para el registro", async () => {
    const result = await price(order([line({ productId: "ajeno" })]));
    expect(result).toMatchObject({
      type: "LineRejected",
      productId: "ajeno",
      reason: "product_unavailable",
    });
  });
});
