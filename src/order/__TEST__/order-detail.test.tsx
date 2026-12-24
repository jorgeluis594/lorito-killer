import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Order, OrderItem, Payment } from "@/order/types";

const getSession = vi.fn();
const findBillingDocumentFor = vi.fn();

vi.mock("@/lib/auth", () => ({ getSession: () => getSession() }));
vi.mock("@/document/db_repository", () => ({
  findBillingDocumentFor: (...args: unknown[]) => findBillingDocumentFor(...args),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => "/dashboard/orders/o1",
}));
vi.mock("@/order/payment-void-actions", () => ({
  voidOrderPaymentAction: vi.fn(),
  loadPaymentVoidStatus: vi.fn(),
}));
vi.mock("@/order/actions", () => ({ cancelOrder: vi.fn() }));
vi.mock("@/printing/components/receipt-print-button", () => ({
  default: () => <button>imprimir</button>,
}));

import OrderData from "@/order/components/order-data";
import { columns, saleDateOf } from "@/sale_report/components/table/columns";

const exit = {
  label: "Volver a Pedidos por cobrar",
  href: "/dashboard/pending_orders",
};

const line = (over: Partial<OrderItem> = {}): OrderItem => ({
  id: "i1",
  productId: "p1",
  productName: "Producto de prueba",
  productPrice: 978,
  quantity: 1,
  unitType: "unit",
  discountAmount: 0,
  netTotal: 978,
  total: 978,
  modifiers: [],
  ...over,
});

const abono = (over: Partial<Payment> = {}): Payment => ({
  id: "pay-1",
  cashShiftId: "shift-1",
  method: "cash",
  amount: 400,
  received_amount: 400,
  change: 0,
  collectedByName: "Ana Torres",
  createdAt: new Date("2026-12-12T15:40:00Z"),
  shiftClosed: false,
  ...over,
} as Payment);

const order = (over: Partial<Order> = {}): Order => ({
  id: "o1",
  companyId: "c1",
  orderItems: [line()],
  netTotal: 978,
  discountAmount: 0,
  total: 978,
  status: "pending",
  paymentStatus: "partial",
  externalRef: "web-1001",
  orderType: "RETAIL",
  payments: [abono()],
  voidedPayments: [],
  documentType: "ticket",
  createdAt: new Date("2026-12-10T15:40:00Z"),
  ...over,
});

const as = (role: string) =>
  getSession.mockResolvedValue({
    user: { id: "u1", companyId: "c1", role, active: true },
  });

const render = async (o: Order) =>
  renderToStaticMarkup(await OrderData({ order: o, exit })).replaceAll(
    "\u00a0",
    " ",
  );

beforeEach(() => {
  vi.clearAllMocks();
  findBillingDocumentFor.mockResolvedValue({ success: false, message: "no" });
  as("CASHIER");
});

describe("detalle del pedido", () => {
  test("un pedido sin comprobante se titula con su referencia", async () => {
    const html = await render(order());
    expect(html).toContain("Pedido web-1001");
    expect(html).not.toContain("documento no encontrado");
    expect(html).toContain("Pagos");
    expect(html).toContain("Cobró Ana Torres");
    expect(html).toMatch(/Total<\/dt><dd[^>]*>S\/\s978\.00/);
    expect(html).toMatch(/Pagado<\/dt><dd[^>]*>S\/\s400\.00/);
    expect(html).toMatch(/Saldo<\/dt><dd[^>]*>S\/\s578\.00/);
    expect(html).toContain("Pago parcial");
    expect(html).toContain('href="/dashboard/pending_orders"');
    expect(html).toContain("Volver a Pedidos por cobrar");
    expect(html).toContain("Cobrar");
  });

  test("sin referencia ni comprobante se titula con su fecha de creación", async () => {
    const html = await render(order({ externalRef: null, payments: [] }));
    expect(html).toContain("Pedido del 10/12/2026 10:40");
  });

  test("muestra Creado y Fecha de venta solo con referencia externa y paidAt", async () => {
    const managed = await render(
      order({ paidAt: new Date("2026-12-20T15:00:00Z") }),
    );
    expect(managed).toContain("Creado");
    expect(managed).toContain("Fecha de venta");
    const plain = await render(
      order({ externalRef: null, paidAt: new Date("2026-12-20T15:00:00Z") }),
    );
    expect(plain).not.toContain("Fecha de venta");
    expect(plain).toContain("Fecha de compra");
  });

  test("muestra Actualizado por la integración con la fecha de la revisión", async () => {
    const html = await render(
      order({ revisedAt: new Date("2026-12-12T15:40:00Z") }),
    );
    expect(html).toContain("Actualizado por una integración externa el 12/12/2026 10:40");
  });

  test("un mozo no ve pagos, saldo ni Cobrar", async () => {
    as("WAITER");
    const html = await render(order());
    expect(html).not.toContain("Pagos");
    expect(html).not.toContain("Saldo");
    expect(html).not.toContain(">Cobrar<");
    expect(html).not.toContain("Anular abono");
  });

  test("un pedido gestionado no ofrece edición ni Anular venta", async () => {
    findBillingDocumentFor.mockResolvedValue({
      success: true,
      data: {
        id: "d1",
        documentType: "ticket",
        status: "registered",
        series: "T001",
        number: "1",
      },
    });
    const html = await render(
      order({ status: "completed", paymentStatus: "paid", orderType: "RETAIL" }),
    );
    expect(html).not.toContain("Anular venta");
    expect(html).toContain("Las líneas de este pedido las administra");
  });

  test("un pedido del ERP sigue ofreciendo Anular venta con comprobante registrado", async () => {
    as("ADMIN");
    findBillingDocumentFor.mockResolvedValue({
      success: true,
      data: {
        id: "d1",
        documentType: "ticket",
        status: "registered",
        series: "T001",
        number: "1",
      },
    });
    const html = await render(
      order({
        externalRef: null,
        status: "completed",
        paymentStatus: "paid",
        createdAt: new Date(),
      }),
    );
    expect(html).toContain("Anular venta T001-00000001");
  });

  test("un abono anulado sigue listado, atenuado y fuera del pagado", async () => {
    const html = await render(
      order({
        payments: [abono()],
        voidedPayments: [
          abono({
            id: "pay-2",
            amount: 150,
            voidedAt: new Date("2026-12-12T15:40:00Z"),
            voidedByName: "Ana Torres",
            voidReason: "monto mal digitado",
          }),
        ],
      }),
    );
    expect(html).toContain("Anulado por Ana Torres el 12/12/2026 10:40 · Motivo: monto mal digitado");
    expect(html).toContain("opacity-60");
    expect(html).toMatch(/Pagado<\/dt><dd[^>]*>S\/\s400\.00/);
  });

  test("un cajero ve Anular abono en cada abono vigente y un vendedor no", async () => {
    as("CASHIER");
    expect(await render(order())).toContain("Anular abono");
    as("SELLER");
    const seller = await render(order());
    expect(seller).not.toContain("Anular abono");
    expect(seller).toContain("Pagos");
  });

  test("sin Anular abono cuando el pedido ya está pagado", async () => {
    const html = await render(
      order({ paymentStatus: "paid", payments: [abono({ amount: 978 })] }),
    );
    expect(html).not.toContain("Anular abono");
  });

  test("un abono de una caja cerrada muestra Caja cerrada y el aviso, sin Anular abono", async () => {
    for (const role of ["ADMIN", "CASHIER", "SELLER"]) {
      as(role);
      const html = await render(
        order({ payments: [abono({ shiftClosed: true })] }),
      );
      expect(html).toContain("Caja cerrada: no se puede anular");
      expect(html).toContain("¿El monto está mal?");
      expect(html).not.toContain("Anular abono");
    }
  });

  test("un pedido pagado de más muestra el aviso completo y no ofrece Cobrar", async () => {
    const html = await render(
      order({ total: 700, payments: [abono({ amount: 800 })] }),
    );
    expect(html).toContain("Pagado de más: S/ 100.00");
    expect(html).toContain(
      "La revisión dejó el total por debajo de lo pagado. No entregues dinero desde la caja: la devolución todavía no se registra en el ERP. Avisa al administrador",
    );
    expect(html).not.toContain(">Cobrar<");
  });

  test("un pedido pagado exacto ofrece Emitir comprobante", async () => {
    const html = await render(order({ payments: [abono({ amount: 978 })] }));
    expect(html).toContain("Por emitir comprobante");
    expect(html).toContain("Emitir comprobante");
    expect(html).not.toContain(">Cobrar<");
  });

  test("la misma Limonada de dos rondas se ve en una línea con la nota de la primera", async () => {
    const limonada = (id: string, minute: number, notes: string | null) =>
      line({
        id,
        productId: "limonada",
        productName: "Limonada",
        productPrice: 8,
        quantity: 1,
        total: 8,
        netTotal: 8,
        notes,
        createdAt: new Date(Date.UTC(2026, 11, 10, 15, minute)),
      });
    const html = await render(
      order({
        externalRef: null,
        orderItems: [limonada("a", 0, "sin hielo"), limonada("b", 30, "con hielo")],
        total: 16,
        payments: [],
      }),
    );
    expect(html.match(/Limonada/g)).toHaveLength(1);
    expect(html).toContain("Obs: sin hielo");
    expect(html).not.toContain("con hielo");
    expect(html).toContain(">2 und<");
  });

  test("lee el descuento sumado de la línea agrupada, no el de un miembro", async () => {
    const withDiscount = (id: string, minute: number) =>
      line({
        id,
        productId: "p9",
        productName: "Jugo",
        productPrice: 10,
        quantity: 1,
        discountAmount: 1,
        discount: { type: "amount", value: 1 },
        netTotal: 10,
        total: 9,
        createdAt: new Date(Date.UTC(2026, 11, 10, 15, minute)),
      });
    const html = await render(
      order({
        externalRef: null,
        orderItems: [withDiscount("a", 0), withDiscount("b", 5)],
        total: 18,
        payments: [],
      }),
    );
    expect(html).toContain("S/ 2.00");
    expect(html).toContain("S/ 18.00");
  });

  test("una venta con Extra queso sigue mostrándolo con su costo copiado", async () => {
    const html = await render(
      order({
        externalRef: null,
        payments: [],
        orderItems: [
          line({
            modifiers: [
              {
                modifierId: null,
                optionId: null,
                modifierName: "Extra queso",
                optionName: null,
                quantity: 1,
                cost: 3,
                modifierExternalRef: null,
                optionExternalRef: null,
                sortOrder: 0,
              },
            ],
          }),
        ],
      }),
    );
    expect(html).toContain("Extra queso");
    expect(html).toContain("+ S/ 3.00");
  });
});

describe("Ventas", () => {
  const base = {
    dateOfIssue: new Date("2026-12-10T15:00:00Z"),
    orderPaidAt: new Date("2026-12-20T15:00:00Z"),
  };

  test("la fecha de venta usa paidAt solo en pedidos con referencia externa", () => {
    expect(
      saleDateOf({ ...base, orderExternalRef: "web-1001" }).toISOString(),
    ).toBe("2026-12-20T15:00:00.000Z");
    expect(saleDateOf({ ...base, orderExternalRef: null }).toISOString()).toBe(
      "2026-12-10T15:00:00.000Z",
    );
  });

  test("la columna de acciones no ofrece Anular venta si canCancel es falso", () => {
    const actions = columns.find((column) => column.id === "actions")!;
    const document = {
      orderId: "o1",
      documentType: "ticket",
      series: "T001",
      number: "1",
      canCancel: false,
    } as never;
    const html = renderToStaticMarkup(<>{actions.cell(document)}</>);
    expect(html).not.toContain("Anular venta");
  });
});
