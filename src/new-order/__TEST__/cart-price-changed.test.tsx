import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import type { OrderItem, Payment } from "@/order/types";
import { initOrderFormStore } from "../store";
import {
  applyPriceChanged,
  markLineRejected,
} from "../use-cases/apply-server-feedback";
import CartItem from "../components/cart/cart-item";
import { OrderFormProvider } from "../order-form-provider";
import type { ComponentProps } from "react";

vi.mock("@/product/api_repository", () => ({
  findProduct: async () => ({ success: false, message: "sin red" }),
}));

const render = (props: ComponentProps<typeof CartItem>) =>
  renderToStaticMarkup(
    <OrderFormProvider>
      <CartItem {...props} />
    </OrderFormProvider>,
  );

vi.mock("@/new-order/components/cart/add-discount-modal", () => ({
  AddDiscountModal: () => null,
}));

const queso = {
  modifierId: "queso",
  optionId: "queso-implicit",
  modifierName: "Extra queso",
  optionName: null,
  quantity: 1,
  cost: 3,
  modifierExternalRef: null,
  optionExternalRef: null,
  sortOrder: 0,
};

const line = (
  id: string,
  name: string,
  productPrice: number,
  quantity = 1,
  overrides: Partial<OrderItem> = {},
): OrderItem => ({
  id,
  productId: id,
  productName: name,
  productPrice,
  basePrice: productPrice,
  priceSource: "catalog",
  modifiersKey: "",
  modifiers: [],
  notes: null,
  unitType: "unit",
  quantity,
  netTotal: productPrice * quantity,
  discountAmount: 0,
  total: productPrice * quantity,
  ...overrides,
});

const cash: Payment = {
  method: "cash",
  amount: 59,
  received_amount: 100,
  change: 41,
  cashShiftId: "caja",
} as Payment;

const cartState = (items: OrderItem[], payments: Payment[] = []) => {
  const { order } = initOrderFormStore();
  const netTotal = items.reduce((sum, item) => sum + item.total, 0);
  return {
    order: { ...order, orderItems: items, netTotal, total: netTotal, payments },
    lineMarks: {},
  };
};

describe("PriceChanged en Nueva venta", () => {
  const message =
    "El precio de Hamburguesa clásica cambió. El total ahora es S/ 62.00 (antes S/ 59.00). Revisa y vuelve a cobrar";

  test("marca Precio actualizado y conserva el medio de pago", () => {
    const burger = line("h", "Hamburguesa clásica", 29.5, 2, {
      modifiersKey: "queso-implicit:1",
      modifiers: [queso],
    });
    const state = cartState([burger], [cash]);

    const next = applyPriceChanged(state, {
      repriced: [{ lineIndex: 0, productPrice: 31 }],
      message,
    });

    expect(next.order.orderItems[0]).toMatchObject({
      productPrice: 31,
      netTotal: 62,
      total: 62,
    });
    expect(next.order.total).toBe(62);
    expect(next.lineMarks.h).toEqual({ kind: "repriced" });
    expect(next.priceNotice).toBe(message);
    // El pago escrito sigue ahí para revisarlo y cobrar otra vez.
    expect(next.order.payments).toEqual([cash]);
  });

  test("tras el cambio las sublíneas suman el precio nuevo de la línea", () => {
    const burger = line("h", "Hamburguesa clásica", 29.5, 1, {
      basePrice: 26.5,
      modifiersKey: "queso-implicit:1",
      modifiers: [queso],
    });
    const state = cartState([burger]);
    const nuevoQueso = { ...queso, cost: 4.5 };

    const next = applyPriceChanged(state, {
      repriced: [
        {
          lineIndex: 0,
          productPrice: 31,
          basePrice: 26.5,
          modifiersKey: "queso-implicit:1",
          modifiers: [nuevoQueso],
        },
      ],
      message,
    });

    const item = next.order.orderItems[0];
    const sublines = (item.modifiers ?? []).reduce(
      (sum, m) => sum + m.cost * m.quantity,
      0,
    );
    expect(item.modifiers?.[0].cost).toBe(4.5);
    expect(item.basePrice! + sublines).toBe(item.productPrice);
    expect(item.productPrice).toBe(31);
    const html = render({
      item,
      increaseQuantity: () => {},
      decreaseQuantity: () => {},
      removeOrderItem: () => {},
    });
    expect(html).toContain("4.50");
    expect(html).not.toContain("+ S/ 3.00");
  });

  test("una línea que no cambió de precio no se marca", () => {
    const state = cartState([
      line("a", "Agua", 3),
      line("h", "Hamburguesa clásica", 29.5),
    ]);
    const next = applyPriceChanged(state, {
      repriced: [{ lineIndex: 1, productPrice: 31 }],
      message,
    });
    expect(next.lineMarks).toEqual({ h: { kind: "repriced" } });
    expect(next.order.orderItems[0]).toBe(state.order.orderItems[0]);
    expect(next.order.total).toBe(34);
  });

  test("conserva el descuento de la venta al recalcular el total", () => {
    const state = cartState([line("h", "Hamburguesa clásica", 30)]);
    state.order.discount = { type: "amount", value: 5 };
    const next = applyPriceChanged(state, {
      repriced: [{ lineIndex: 0, productPrice: 40 }],
      message,
    });
    expect(next.order.netTotal).toBe(40);
    expect(next.order.discountAmount).toBe(5);
    expect(next.order.total).toBe(35);
  });

  test("el aviso dice el total nuevo y el anterior", () => {
    expect(message).toContain("S/ 62.00");
    expect(message).toContain("antes S/ 59.00");
  });
});

describe("LineRejected en Nueva venta", () => {
  test("marca solo la línea rechazada y deja el resto intacto", () => {
    const state = cartState([
      line("a", "Agua", 3),
      line("h", "Hamburguesa clásica", 29.5),
    ]);
    const next = markLineRejected(
      state,
      1,
      "La opción «Ají» ya no está disponible. Edita la línea",
    );
    expect(next.lineMarks).toEqual({
      h: {
        kind: "rejected",
        message: "La opción «Ají» ya no está disponible. Edita la línea",
      },
    });
    expect(next.order).toBe(state.order);
  });

  test("un índice fuera de rango no cambia nada", () => {
    const state = cartState([line("a", "Agua", 3)]);
    expect(markLineRejected(state, 4, "x")).toBe(state);
  });
});

describe("línea del carrito", () => {
  const noop = () => {};
  const burger = line("h", "Hamburguesa clásica", 29.5, 2, {
    modifiersKey: "queso-implicit:1",
    modifiers: [queso],
    notes: "sin cebolla",
  });

  test("muestra sublíneas, Obs: y Editar opciones", () => {
    const html = render({
      item: burger,
      increaseQuantity: noop,
      decreaseQuantity: noop,
      removeOrderItem: noop,
      onEditOptions: noop,
    });
    expect(html).toContain("· Extra queso");
    expect(html).toContain("Obs: sin cebolla");
    expect(html).toContain('aria-label="Editar opciones de Hamburguesa clásica"');
  });

  test("sin algo que elegir no ofrece Editar opciones", () => {
    const html = render({
      item: line("a", "Agua", 3),
      increaseQuantity: noop,
      decreaseQuantity: noop,
      removeOrderItem: noop,
    });
    expect(html).not.toContain("Editar opciones");
  });

  test("tras PriceChanged la línea muestra «Precio actualizado»", () => {
    const html = render({
      item: burger,
      mark: { kind: "repriced" },
      increaseQuantity: noop,
      decreaseQuantity: noop,
      removeOrderItem: noop,
    });
    expect(html).toContain("Precio actualizado");
    expect(html).not.toContain('role="alert"');
  });

  test("tras LineRejected la línea queda marcada con el motivo", () => {
    const html = render({
      item: burger,
      mark: {
        kind: "rejected",
        message: "La opción «Ají» ya no está disponible. Edita la línea",
      },
      increaseQuantity: noop,
      decreaseQuantity: noop,
      removeOrderItem: noop,
    });
    expect(html).toContain('data-line-mark="rejected"');
    expect(html).toContain("La opción «Ají» ya no está disponible. Edita la línea");
    expect(html).toContain('role="alert"');
  });
});
