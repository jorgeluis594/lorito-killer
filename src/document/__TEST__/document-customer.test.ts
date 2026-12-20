import { describe, expect, test, vi } from "vitest";
import type { Customer } from "@/customer/types";
import type { Document } from "@/document/types";
import type { Order } from "@/order/types";

vi.mock("@/lib/log", () => ({
  log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/customer/db_repository", () => ({ findCustomer: vi.fn() }));
vi.mock("@/document/notifications", () => ({
  notifyDocumentFailure: vi.fn(),
  documentDetailsForNotification: () => ({}),
}));

import { withDocumentCustomer } from "@/document/use_cases/with-document-customer";
import { sendToTaxEntity } from "@/document/use_cases/send-to-tax-entity";

const orderCustomer: Customer = {
  _branch: "NaturalCustomer",
  id: "customer-order",
  companyId: "co1",
  fullName: "Cliente del pedido",
};
const documentCustomer: Customer = {
  _branch: "BusinessCustomer",
  id: "customer-document",
  companyId: "co1",
  documentType: "ruc",
  documentNumber: "20123456789",
  legalName: "Empresa del comprobante",
  address: "Av. Prueba 123",
  geoCode: "150101",
  districtName: "Lima",
  provinceName: "Lima",
  departmentName: "Lima",
  email: "",
  phoneNumber: "",
};

const order: Order = {
  id: "o1",
  companyId: "co1",
  customerId: "customer-order",
  customer: orderCustomer,
  orderItems: [],
  payments: [],
  netTotal: 10,
  discountAmount: 0,
  total: 10,
  status: "pending",
  documentType: "invoice",
  createdAt: new Date("2026-01-01T15:00:00Z"),
};

describe("cliente del comprobante", () => {
  test("usa el cliente del documento cuando difiere del del pedido", async () => {
    const find = vi
      .fn()
      .mockResolvedValue({ success: true, data: documentCustomer });
    const result = await withDocumentCustomer(
      order,
      { customerId: "customer-document", companyId: "co1" },
      find,
    );
    expect(find).toHaveBeenCalledWith("customer-document", "co1");
    expect(result.customer).toBe(documentCustomer);
    expect(result.customerId).toBe("customer-document");
    expect(order.customer).toBe(orderCustomer); // el pedido no cambia
  });

  test("sin cliente en el documento o con el mismo del pedido no consulta nada", async () => {
    const find = vi.fn();
    expect(await withDocumentCustomer(order, {}, find)).toBe(order);
    expect(
      await withDocumentCustomer(order, { customerId: "customer-order" }, find),
    ).toBe(order);
    expect(find).not.toHaveBeenCalled();
  });

  test("si el cliente del documento no existe conserva el del pedido", async () => {
    const find = vi.fn().mockResolvedValue({ success: false, message: "x" });
    expect(
      await withDocumentCustomer(order, { customerId: "gone" }, find),
    ).toBe(order);
  });

  test("FactPro recibe el cliente del documento y no el del pedido", async () => {
    const document = {
      id: "d1",
      companyId: "co1",
      orderId: "o1",
      customerId: "customer-document",
      documentType: "invoice",
      series: "F001",
      number: "7",
      issuedToTaxEntity: false,
    } as unknown as Document;
    const createInvoice = vi.fn().mockResolvedValue({
      success: true,
      data: { ...document, qr: "q", hash: "h", xml: "x" },
    });
    const repository = {
      findDocument: vi
        .fn()
        .mockResolvedValue({ success: true, data: document }),
      getOrder: vi.fn().mockResolvedValue({ success: true, data: order }),
      updateDocument: vi
        .fn()
        .mockResolvedValue({ success: true, data: document }),
      findCustomer: vi
        .fn()
        .mockResolvedValue({ success: true, data: documentCustomer }),
    };
    await sendToTaxEntity(
      {
        createInvoice,
        createReceipt: vi.fn(),
        createTicket: vi.fn(),
      },
      repository,
      "d1",
      {
        establishmentCode: "0000",
        ticketSerialNumber: "NV01",
        invoiceSerialNumber: "F001",
        receiptSerialNumber: "B001",
      } as never,
    );
    expect(createInvoice).toHaveBeenCalledTimes(1);
    expect(createInvoice.mock.calls[0][0].customer).toBe(documentCustomer);
  });
});
