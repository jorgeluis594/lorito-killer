import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { CashShift } from "@/cash-shift/types";

const mocks = vi.hoisted(() => ({
  listShiftReportData: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  getSession: async () => ({
    user: { companyId: "company-1", name: "Cajero de prueba" },
  }),
}));
vi.mock("@/company/db_repository", () => ({
  getCompany: async () => ({
    success: true,
    data: { subName: "Tienda de prueba", ruc: "20000000001" },
  }),
}));
vi.mock("@/document/db_repository", () => ({
  getMany: async () => ({ success: true, data: [] }),
}));
vi.mock("@/cash-shift/components/actions", () => ({
  findOrderItems: async () => ({ success: true, data: { utility: 0 } }),
}));
vi.mock("@/cash-shift/db_repository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/cash-shift/db_repository")>()),
  listShiftReportData: mocks.listShiftReportData,
}));
vi.mock("@/shared/components/ui/scroll-area", () => ({
  ScrollArea: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

import CashShiftReportTw from "@/cash-shift/cash-shift-report-tailwind";

const order = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  total: 978,
  status: "completed",
  paymentStatus: "paid",
  documentType: "receipt",
  createdAt: new Date("2026-12-09T15:00:00Z"),
  externalRef: null,
  ...extra,
});

const shift = (orders: unknown[]) =>
  ({
    id: "shift-20",
    status: "open",
    openedAt: new Date("2026-12-20T13:00:00Z"),
    initialAmount: 0,
    userName: "Cajero de prueba",
    expenses: [],
    orders,
    payments: [],
  }) as unknown as CashShift;

async function renderReport(cashShift: CashShift) {
  const html = renderToStaticMarkup(await CashShiftReportTw({ cashShift }));
  // El texto sin etiquetas ni espacios repetidos, como lo lee la persona.
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  return { html, text };
}

beforeEach(() => mocks.listShiftReportData.mockReset());

describe("reporte de la caja", () => {
  test("la venta saldada muestra cobrado en este turno y abonos anteriores", async () => {
    mocks.listShiftReportData.mockResolvedValue({
      otherOrders: [],
      customerNames: {},
      payments: [
        {
          id: "p2",
          orderId: "web-1001",
          method: "WALLET",
          amount: "578.00",
          balanceAfter: "0.00",
          createdAt: new Date("2026-12-20T15:00:00Z"),
          voidedAt: null,
        },
      ],
      priorPayments: [
        { orderId: "web-1001", cashShiftId: "shift-10", amount: "400.00" },
        { orderId: "web-1001", cashShiftId: "shift-20", amount: "578.00" },
      ],
    });
    const { html, text } = await renderReport(
      shift([order("web-1001", { externalRef: "web-1001" })]),
    );

    expect(text).toMatch(
      /Cobrado en este turno S\/\s?578\.00 · Abonos anteriores S\/\s?400\.00/,
    );
    expect(html).toContain("/dashboard/orders/web-1001?from=cash_shift");
    expect(text).not.toContain("Abonos de pedidos por cobrar");
  });

  test("la sección de abonos lista el saldo y marca el abono anulado con quién, cuándo y motivo", async () => {
    mocks.listShiftReportData.mockResolvedValue({
      otherOrders: [
        {
          id: "web-1001",
          externalRef: "web-1001",
          cancelled: false,
          paid: false,
          total: "978.00",
          customerName: "Rosa de prueba",
        },
      ],
      payments: [
        {
          id: "p1",
          orderId: "web-1001",
          method: "CASH",
          amount: "400.00",
          balanceAfter: "578.00",
          createdAt: new Date("2026-12-10T15:00:00Z"),
          voidedAt: null,
        },
        {
          id: "p0",
          orderId: "web-1001",
          method: "CASH",
          amount: "150.00",
          balanceAfter: "828.00",
          createdAt: new Date("2026-12-10T14:00:00Z"),
          voidedAt: new Date("2026-12-10T16:00:00Z"),
          voidedByName: "Ana de prueba",
          voidReason: "monto mal digitado",
        },
      ],
      priorPayments: [],
      customerNames: {},
    });
    const { text } = await renderReport(shift([]));

    expect(text).toContain("Abonos de pedidos por cobrar");
    expect(text).toMatch(
      /web-1001 Rosa de prueba Efectivo S\/\s?400\.00 Saldo S\/\s?578\.00/,
    );
    expect(text).toContain("Anulado");
    expect(text).toMatch(
      /Anulado por Ana de prueba el .* · Motivo: monto mal digitado/,
    );
  });
});

describe("reporte de la caja: clientes", () => {
  test("un abono anulado de un pedido pagado en el mismo turno muestra su cliente", async () => {
    mocks.listShiftReportData.mockResolvedValue({
      otherOrders: [],
      customerNames: { "web-1001": "Rosa de prueba" },
      payments: [
        {
          id: "p0",
          orderId: "web-1001",
          method: "CASH",
          amount: "150.00",
          balanceAfter: "828.00",
          createdAt: new Date("2026-12-20T14:00:00Z"),
          voidedAt: new Date("2026-12-20T16:00:00Z"),
        },
      ],
      priorPayments: [],
    });
    const { text } = await renderReport(
      shift([order("web-1001", { externalRef: "web-1001" })]),
    );

    expect(text).toContain("Rosa de prueba");
    expect(text).not.toContain("Sin cliente");
  });
});
