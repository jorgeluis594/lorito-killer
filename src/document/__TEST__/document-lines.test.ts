import { describe, expect, test } from "vitest";
import {
  buildDocumentLines,
  DOCUMENT_ITEM_TEXT_MAX,
  documentItemText,
  hasItemDiscount,
  truncateDocumentItemText,
} from "../document-lines";
import type { OrderItem } from "@/order/types";

const item = (overrides: Partial<OrderItem> = {}): OrderItem => ({
  id: "item-1",
  productId: "product-1",
  productSku: "SKU",
  productName: "Lomo",
  productPrice: 25,
  quantity: 2,
  unitType: "unit",
  netTotal: 50,
  discountAmount: 0,
  total: 50,
  ...overrides,
});

describe("buildDocumentLines", () => {
  test("agrega una única línea Envío (ZZ) al final cuando el envío es mayor que cero", () => {
    const lines = buildDocumentLines({
      orderItems: [item()],
      deliveryFee: 5,
    });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ kind: "product", unit: "NIU", total: 50 });
    expect(lines[1]).toEqual({
      kind: "shipping",
      id: "shipping",
      name: "Envío",
      description: null,
      modifiers: [],
      quantity: 1,
      unit: "ZZ",
      unitType: "unit",
      unitPrice: 5,
      netTotal: 5,
      discountAmount: 0,
      total: 5,
    });
    expect(lines[1].productId).toBeUndefined();
  });

  test.each([0, undefined, -1])(
    "no agrega línea de envío cuando el envío es %s",
    (deliveryFee) => {
      const lines = buildDocumentLines({
        orderItems: [item()],
        deliveryFee,
      });
      expect(lines.map((line) => line.kind)).toEqual(["product"]);
    },
  );

  test("no modifica la lista de productos del inventario", () => {
    const orderItems = [item()];
    buildDocumentLines({ orderItems, deliveryFee: 5 });
    expect(orderItems).toHaveLength(1);
  });

  test("la suma de líneas coincide con productos más envío", () => {
    const lines = buildDocumentLines({
      orderItems: [item(), item({ id: "item-2", netTotal: 20, total: 20 })],
      deliveryFee: 5,
    });
    expect(lines.reduce((sum, line) => sum + line.total, 0)).toBe(75);
  });
});

const snapshot = (
  overrides: Partial<NonNullable<OrderItem["modifiers"]>[number]> = {},
): NonNullable<OrderItem["modifiers"]>[number] => ({
  modifierId: "mod-1",
  optionId: "opt-1",
  modifierName: "Punto de cocción",
  optionName: "Jugoso",
  quantity: 1,
  cost: 0,
  modifierExternalRef: null,
  optionExternalRef: null,
  sortOrder: 0,
  ...overrides,
});

const burger = (overrides: Partial<OrderItem> = {}): OrderItem =>
  item({
    id: "burger-1",
    productId: "burger",
    productName: "Hamburguesa clásica",
    productPrice: 28,
    basePrice: 25,
    quantity: 1,
    netTotal: 28,
    total: 28,
    priceSource: "catalog",
    modifiersKey: "k1",
    externalRef: null,
    modifiers: [
      snapshot(),
      snapshot({
        modifierId: "mod-2",
        optionId: null,
        modifierName: "Extra queso",
        optionName: null,
        cost: 3,
        sortOrder: 1,
      }),
    ],
    ...overrides,
  });

describe("buildDocumentLines con modificadores", () => {
  test("una línea lleva descripción y una sublínea por modificador con su costo", () => {
    const [line] = buildDocumentLines({
      orderItems: [burger({ description: "Sin sal" })],
    });
    expect(line.description).toBe("Sin sal");
    expect(line.modifiers).toEqual([
      { text: "Punto de cocción: Jugoso", cost: null },
      { text: "Extra queso", cost: "+ S/\u00a03.00" },
    ]);
  });

  test("agrupa opciones del mismo modificador y muestra la cantidad", () => {
    const [line] = buildDocumentLines({
      orderItems: [
        burger({
          modifiers: [
            snapshot({
              modifierId: "salsas",
              optionId: "a",
              modifierName: "Salsas",
              optionName: "Mayonesa",
            }),
            snapshot({
              modifierId: "salsas",
              optionId: "b",
              modifierName: "Salsas",
              optionName: "Ají",
              sortOrder: 1,
            }),
            snapshot({
              modifierId: "queso",
              optionId: null,
              modifierName: "Extra queso",
              optionName: null,
              quantity: 2,
              cost: 3,
              sortOrder: 2,
            }),
          ],
        }),
      ],
    });
    expect(line.modifiers).toEqual([
      { text: "Salsas: Mayonesa, Ají", cost: null },
      { text: "Extra queso ×2", cost: "+ S/\u00a06.00" },
    ]);
  });

  test("una línea con precio de la integración no muestra costos", () => {
    const [line] = buildDocumentLines({
      orderItems: [burger({ priceSource: "provided", basePrice: null })],
    });
    expect(line.modifiers.map((m) => m.cost)).toEqual([null, null]);
  });

  test("una línea vieja sin campos nuevos queda sin descripción ni sublíneas", () => {
    const [line] = buildDocumentLines({ orderItems: [item()] });
    expect(line.description).toBeNull();
    expect(line.modifiers).toEqual([]);
  });

  test("dos rondas con la misma línea al mismo precio dan un solo ítem del comprobante", () => {
    const limonada = (id: string, price: number, createdAt: string) =>
      item({
        id,
        productId: "limonada",
        productName: "Limonada",
        productPrice: price,
        basePrice: price,
        quantity: 1,
        netTotal: price,
        total: price,
        priceSource: "catalog",
        modifiersKey: "",
        modifiers: [],
        externalRef: null,
        createdAt: new Date(createdAt),
      });
    const same = buildDocumentLines({
      orderItems: [
        limonada("a", 5, "2026-12-20T10:00:00Z"),
        limonada("b", 5, "2026-12-20T10:30:00Z"),
      ],
    });
    expect(same).toHaveLength(1);
    expect(same[0]).toMatchObject({ quantity: 2, unitPrice: 5, total: 10 });

    const different = buildDocumentLines({
      orderItems: [
        limonada("a", 5, "2026-12-20T10:00:00Z"),
        limonada("b", 5.5, "2026-12-20T10:30:00Z"),
      ],
    });
    expect(different.map((l) => l.quantity)).toEqual([1, 1]);
  });

  test("los platos no se agrupan", () => {
    const dish = (id: string) =>
      burger({ id, isDish: true, modifiers: [], modifiersKey: "" });
    const lines = buildDocumentLines({
      orderItems: [dish("a"), dish("b")],
    });
    expect(lines).toHaveLength(2);
  });

  test("descarta líneas con cantidad 0 tras una cancelación", () => {
    const lines = buildDocumentLines({
      orderItems: [burger({ quantity: 0, netTotal: 0, total: 0 }), item()],
    });
    expect(lines.map((l) => l.id)).toEqual(["item-1"]);
  });
});

describe("costo de la sublínea", () => {
  test("muestra el costo del modificador solo en CATALOG y distinto de cero", () => {
    const costs = (overrides: Partial<OrderItem>) =>
      buildDocumentLines({ orderItems: [burger(overrides)] })[0].modifiers.map(
        (m) => m.cost,
      );
    expect(costs({})).toEqual([null, "+ S/\u00a03.00"]);
    expect(costs({ priceSource: "provided", basePrice: null })).toEqual([
      null,
      null,
    ]);
  });
});

describe("descuentos de líneas agrupadas", () => {
  const limonada = (id: string, discountAmount: number, discount?: OrderItem["discount"]) =>
    item({
      id,
      productId: "limonada",
      productName: "Limonada",
      productPrice: 5,
      basePrice: 5,
      quantity: 1,
      netTotal: 5,
      discountAmount,
      discount,
      total: 5 - discountAmount,
      priceSource: "catalog",
      modifiersKey: "",
      modifiers: [],
      externalRef: null,
      createdAt: new Date(`2026-12-20T10:0${id === "a" ? 0 : 1}:00Z`),
    });

  test.each([
    ["la primera sin descuento", 0, 1],
    ["la primera con descuento", 1, 0],
  ])("%s: el ítem suma el descuento y las líneas cuadran con el total", (_, a, b) => {
    const orderItems = [
      limonada("a", a, a ? { type: "amount", value: a } : undefined),
      limonada("b", b, b ? { type: "amount", value: b } : undefined),
    ];
    const lines = buildDocumentLines({ orderItems });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ quantity: 2, netTotal: 10, discountAmount: 1, total: 9 });
    expect(hasItemDiscount(lines[0])).toBe(true);
    expect("discount" in lines[0]).toBe(false);
    expect(lines.reduce((s, l) => s + l.netTotal - l.discountAmount, 0)).toBe(9);
  });

  test("una línea sin descuento no lleva fila de descuento", () => {
    expect(hasItemDiscount(buildDocumentLines({ orderItems: [limonada("a", 0)] })[0])).toBe(false);
  });
});

describe("documentItemText", () => {
  test("el texto del ítem une producto, descripción y modificadores", () => {
    const [line] = buildDocumentLines({ orderItems: [burger()] });
    expect(documentItemText(line)).toBe(
      "Hamburguesa clásica · Punto de cocción: Jugoso · Extra queso",
    );
  });

  test("incluye la descripción tras el nombre y nunca la nota", () => {
    const [line] = buildDocumentLines({
      orderItems: [burger({ description: "Evento del sábado", notes: "sin cebolla" })],
    });
    expect(documentItemText(line)).toBe(
      "Hamburguesa clásica · Evento del sábado · Punto de cocción: Jugoso · Extra queso",
    );
  });

  test("la línea de envío solo lleva su nombre", () => {
    const lines = buildDocumentLines({ orderItems: [], deliveryFee: 5 });
    expect(documentItemText(lines[0])).toBe("Envío");
  });
});

describe("truncateDocumentItemText", () => {
  test("no toca un texto dentro del límite", () => {
    const text = "a".repeat(DOCUMENT_ITEM_TEXT_MAX);
    expect(truncateDocumentItemText(text)).toBe(text);
  });

  test("corta al límite terminando en «…»", () => {
    const result = truncateDocumentItemText("a".repeat(900));
    expect(result).toHaveLength(DOCUMENT_ITEM_TEXT_MAX);
    expect(result.endsWith("…")).toBe(true);
  });

  test("trunca el texto del ítem del comprobante a 500 caracteres y el ticket conserva el texto completo", () => {
    const modifiers = Array.from({ length: 5 }, (_, i) =>
      snapshot({
        modifierId: `m${i}`,
        optionId: `o${i}`,
        modifierName: `Modificador largo número ${i} ${"x".repeat(40)}`,
        optionName: `Opción larga ${i} ${"y".repeat(40)}`,
        sortOrder: i,
      }),
    );
    const [line] = buildDocumentLines({
      orderItems: [burger({ description: "d".repeat(200), modifiers })],
    });
    const full = documentItemText(line);
    expect(full.length).toBeGreaterThan(DOCUMENT_ITEM_TEXT_MAX);
    const sent = truncateDocumentItemText(full);
    expect(sent).toHaveLength(DOCUMENT_ITEM_TEXT_MAX);
    expect(sent.endsWith("…")).toBe(true);
    expect(line.modifiers).toHaveLength(5);
  });
});
