import { afterEach, describe, expect, test, vi } from "vitest";
import type { Customer } from "@/customer/types";
import type { Order } from "@/order/types";

vi.mock("@/document/db_repository", () => ({ update: vi.fn() }));
vi.mock("@/lib/log", () => ({
  log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import gateway from "@/document/factpro/gateway";

const order = (customer?: Customer): Order => ({
  id: "o1",
  companyId: "co1",
  orderItems: [],
  payments: [],
  netTotal: 10,
  discountAmount: 0,
  total: 10,
  status: "pending",
  documentType: "receipt",
  createdAt: new Date("2026-01-01T15:00:00Z"),
  customer,
});

const sentCustomer = async (customer?: Customer) => {
  const fetchMock = vi.fn(
    async (_url: string, _init: { body: string }) =>
      new Response(
        JSON.stringify({ success: true, data: {}, links: {} }),
        { status: 200 },
      ),
  );
  vi.stubGlobal("fetch", fetchMock);

  const response = await gateway({ billingToken: "token" }).createReceipt(
    order(customer),
    { serialNumber: "B001", documentNumber: 1, establishmentCode: "0000" },
  );
  expect(response.success).toBe(true);

  return JSON.parse(fetchMock.mock.calls[0][1].body).cliente;
};

describe("cliente de la boleta enviada a FactPro", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("sin cliente va como Clientes Varios", async () => {
    expect(await sentCustomer()).toMatchObject({
      cliente_tipo_documento: "1",
      cliente_numero_documento: "11111111",
      cliente_denominacion: "Clientes Varios",
    });
  });

  test("solo nombre va con el documento del cliente general y su nombre", async () => {
    expect(
      await sentCustomer({
        _branch: "NaturalCustomer",
        id: "c1",
        companyId: "co1",
        fullName: "Juan Pérez",
      }),
    ).toMatchObject({
      cliente_tipo_documento: "1",
      cliente_numero_documento: "11111111",
      cliente_denominacion: "Juan Pérez",
    });
  });

  test("con DNI va con su propio documento", async () => {
    expect(
      await sentCustomer({
        _branch: "NaturalCustomer",
        id: "c1",
        companyId: "co1",
        documentType: "dni",
        documentNumber: "12345678",
        fullName: "Juan Pérez",
      }),
    ).toMatchObject({
      cliente_tipo_documento: "1",
      cliente_numero_documento: "12345678",
      cliente_denominacion: "Juan Pérez",
    });
  });
});
