import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { OrderFormProvider, useOrderFormActions } from "../order-form-provider";
import type { Actions } from "../store";
import type { Product } from "@/product/types";
import type { OrderItem } from "@/order/types";

vi.mock("@/product/api_repository", () => ({
  findProduct: async () => ({ success: false, message: "sin red" }),
}));

const single = (id: string, name: string, price: number): Product =>
  ({
    id,
    name,
    price,
    type: "single_product",
    unitType: "unit",
    stock: 100,
    photos: [],
  }) as unknown as Product;

const dish = (id: string, name: string, price: number): Product =>
  ({ id, name, price, type: "dish", photos: [] }) as unknown as Product;

/** Monta el proveedor una vez y devuelve sus acciones. */
function mountCart() {
  const captured: Actions[] = [];
  function Probe({ onActions }: { onActions: (actions: Actions) => void }) {
    onActions(useOrderFormActions());
    return null;
  }
  renderToStaticMarkup(
    <OrderFormProvider>
      <Probe onActions={(actions) => captured.push(actions)} />
    </OrderFormProvider>,
  );
  return { actions: captured[0] };
}

const modifier = {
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

const withCheese = (productPrice: number): OrderItem => ({
  id: crypto.randomUUID(),
  productId: "hamburguesa",
  productName: "Hamburguesa clásica",
  productPrice,
  basePrice: productPrice - 3,
  priceSource: "catalog",
  modifiersKey: "queso-implicit:1",
  modifiers: [modifier],
  notes: null,
  unitType: "unit",
  quantity: 1,
  netTotal: productPrice,
  discountAmount: 0,
  total: productPrice,
});

describe("carrito de Nueva venta", () => {
  test("un producto sin modificadores agregado dos veces sigue en una línea", () => {
    const cart = mountCart();
    const limonada = single("limonada", "Limonada", 5);

    cart.actions.addProduct(limonada);
    cart.actions.addProduct(limonada);

    const line = cart.actions.getOrderItemByProduct("limonada")!;
    expect(line.quantity).toBe(2);
    expect(line.total).toBe(10);
    expect(line.modifiersKey).toBe("");
  });

  test("un plato agregado dos veces son dos líneas", () => {
    const cart = mountCart();
    const plato = dish("plato", "Plato del día", 20);

    cart.actions.addProduct(plato);
    const first = cart.actions.addOrderItem(
      { ...cart.actions.getOrderItemByProduct("plato")!, id: "otra" },
      { isDish: true, source: "grid" },
    );

    expect(first.lines).toHaveLength(2);
  });

  test("el mismo producto con modificadores distintos son líneas distintas", () => {
    const cart = mountCart();
    cart.actions.addProduct(single("hamburguesa", "Hamburguesa clásica", 28));
    const result = cart.actions.addOrderItem(withCheese(31), {
      source: "selector",
    });

    expect(result.lines).toHaveLength(2);
    expect(result.mergedInto).toBeNull();
  });

  test("la misma elección suma cantidades y los importes de la línea", () => {
    const cart = mountCart();
    cart.actions.addOrderItem(withCheese(31), { source: "selector" });
    const result = cart.actions.addOrderItem(withCheese(31), {
      source: "selector",
    });

    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]).toMatchObject({
      quantity: 2,
      netTotal: 62,
      total: 62,
    });
  });

  test("notas distintas se unen con · y avisan", () => {
    const cart = mountCart();
    cart.actions.addOrderItem(
      { ...withCheese(31), notes: "bien helada" },
      { source: "selector" },
    );
    const result = cart.actions.addOrderItem(
      { ...withCheese(31), notes: "sin hielo" },
      { source: "selector" },
    );

    expect(result.lines[0].notes).toBe("bien helada · sin hielo");
    expect(result.noteNotice).toEqual({
      existing: "bien helada",
      result: "bien helada · sin hielo",
    });
  });

  test("una nota unida de más de 200 caracteres no fusiona y deja el carrito intacto", () => {
    const cart = mountCart();
    cart.actions.addOrderItem(
      { ...withCheese(31), notes: "a".repeat(120) },
      { source: "selector" },
    );
    const result = cart.actions.addOrderItem(
      { ...withCheese(31), notes: "b".repeat(100) },
      { source: "selector" },
    );

    expect(result.noteTooLong).toBe(true);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0].notes).toBe("a".repeat(120));
    expect(result.lines[0].quantity).toBe(1);
  });
});
