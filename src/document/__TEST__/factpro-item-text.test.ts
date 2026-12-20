import { afterEach, describe, expect, test, vi } from "vitest";
import type { Order, OrderItem } from "@/order/types";

vi.mock("@/document/db_repository", () => ({ update: vi.fn() }));
vi.mock("@/lib/log", () => ({
  log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import gateway from "@/document/factpro/gateway";
import { DOCUMENT_ITEM_TEXT_MAX } from "@/document/document-lines";

const modifier = (
  name: string,
  option: string | null,
  sortOrder: number,
  cost = 0,
) => ({
  modifierId: `m${sortOrder}`,
  optionId: option ? `o${sortOrder}` : null,
  modifierName: name,
  optionName: option,
  quantity: 1,
  cost,
  modifierExternalRef: null,
  optionExternalRef: null,
  sortOrder,
});

const item = (overrides: Partial<OrderItem> = {}): OrderItem => ({
  id: "i1",
  productId: "burger",
  productName: "Hamburguesa clásica",
  productPrice: 28,
  basePrice: 25,
  quantity: 1,
  unitType: "unit",
  netTotal: 28,
  discountAmount: 0,
  total: 28,
  priceSource: "catalog",
  modifiersKey: "k",
  externalRef: null,
  modifiers: [
    modifier("Punto de cocción", "Jugoso", 0),
    modifier("Extra queso", null, 1, 3),
  ],
  ...overrides,
});

const sentItems = async (orderItems: OrderItem[]) => {
  const fetchMock = vi.fn(
    async (_url: string, _init: { body: string }) =>
      new Response(JSON.stringify({ success: true, data: {}, links: {} }), {
        status: 200,
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const order: Order = {
    id: "o1",
    companyId: "co1",
    orderItems,
    payments: [],
    netTotal: 28,
    discountAmount: 0,
    total: 28,
    status: "pending",
    documentType: "receipt",
    createdAt: new Date("2026-01-01T15:00:00Z"),
  };
  const response = await gateway({ billingToken: "token" }).createReceipt(
    order,
    { serialNumber: "B001", documentNumber: 1, establishmentCode: "0000" },
  );
  expect(response.success).toBe(true);
  return JSON.parse(fetchMock.mock.calls[0][1].body).items;
};

describe("ítems de FactPro con modificadores", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("un solo ítem con el texto del producto y sus modificadores, sin importes", async () => {
    const items = await sentItems([item()]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      descripcion:
        "Hamburguesa clásica · Punto de cocción: Jugoso · Extra queso",
      cantidad: 1,
      precio_unitario: 28,
      total: 28,
    });
  });

  test("un pedido de la integración con descripción y dos modificadores da un ítem sin importes por modificador", async () => {
    const items = await sentItems([
      item({
        priceSource: "provided",
        basePrice: null,
        description: "Evento del sábado",
        externalRef: "ext-1",
      }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0].descripcion).toBe(
      "Hamburguesa clásica · Evento del sábado · Punto de cocción: Jugoso · Extra queso",
    );
    expect(items[0].descripcion).not.toContain("S/");
  });

  test("el texto de más de 500 caracteres se acorta con «…»", async () => {
    const items = await sentItems([
      item({
        description: "d".repeat(200),
        modifiers: Array.from({ length: 5 }, (_, i) =>
          modifier(`Modificador ${i} ${"x".repeat(40)}`, `Opción ${"y".repeat(40)}`, i),
        ),
      }),
    ]);
    expect(items[0].descripcion).toHaveLength(DOCUMENT_ITEM_TEXT_MAX);
    expect(items[0].descripcion.endsWith("…")).toBe(true);
  });

  test("dos líneas iguales con descuentos distintos (una sin descuento) dan un ítem con el descuento sumado", async () => {
    const lemonade = (id: string, discountAmount: number) =>
      item({
        id,
        productId: "limonada",
        productName: "Limonada",
        productPrice: 5,
        basePrice: 5,
        netTotal: 5,
        discountAmount,
        discount: discountAmount
          ? { type: "amount", value: discountAmount }
          : undefined,
        total: 5 - discountAmount,
        modifiersKey: "",
        modifiers: [],
        createdAt: new Date(`2026-12-20T10:0${id === "a" ? 0 : 1}:00Z`),
      });
    const items = await sentItems([lemonade("a", 0), lemonade("b", 1)]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      cantidad: 2,
      total: 9,
      descuentos: { monto: 1, base: 10 },
    });
  });
});
