import { describe, expect, test, vi } from "vitest";
import {
  lookupCustomerDocument,
  NOT_FOUND_MESSAGE,
  type CustomerLookupDeps,
} from "../use-cases/lookup-customer-document";
import type { BusinessCustomer, NaturalCustomer } from "../types";

const business = (overrides: Partial<BusinessCustomer> = {}) =>
  ({
    _branch: "BusinessCustomer",
    id: "c1",
    companyId: "co1",
    documentType: "ruc",
    documentNumber: "20123456789",
    legalName: "Restaurante SAC",
    address: "Av. Lima 123",
    geoCode: "",
    districtName: "",
    provinceName: "",
    departmentName: "",
    email: "",
    phoneNumber: "",
    ...overrides,
  }) as BusinessCustomer;

const natural = (overrides: Partial<NaturalCustomer> = {}) =>
  ({
    _branch: "NaturalCustomer",
    id: "",
    companyId: "",
    documentType: "dni",
    fullName: "Juan Perez",
    ...overrides,
  }) as NaturalCustomer;

const notFound = { success: false as const, message: "Customer not found" };

function deps(overrides: Partial<CustomerLookupDeps> = {}) {
  return {
    findLocal: vi.fn().mockResolvedValue(notFound),
    fetchByRuc: vi.fn().mockResolvedValue(notFound),
    fetchByDni: vi.fn().mockResolvedValue(notFound),
    ...overrides,
  };
}

describe("lookupCustomerDocument", () => {
  test("returns a registered customer without asking the provider", async () => {
    const d = deps({
      findLocal: vi.fn().mockResolvedValue({ success: true, data: business() }),
    });
    const res = await lookupCustomerDocument(
      { documentType: "RUC", documentNumber: "20123456789" },
      d,
    );
    expect(res).toEqual({
      success: true,
      data: {
        legalName: "Restaurante SAC",
        address: "Av. Lima 123",
        source: "local",
      },
    });
    expect(d.fetchByRuc).not.toHaveBeenCalled();
  });

  test("asks the provider by RUC when the customer is not registered", async () => {
    const d = deps({
      fetchByRuc: vi
        .fn()
        .mockResolvedValue({ success: true, data: business() }),
    });
    const res = await lookupCustomerDocument(
      { documentType: "RUC", documentNumber: "20123456789" },
      d,
    );
    expect(res.success && res.data.source).toBe("provider");
    expect(d.fetchByRuc).toHaveBeenCalledWith("20123456789");
    expect(d.fetchByDni).not.toHaveBeenCalled();
  });

  test("uses the document type, not the receipt type, to pick DNI", async () => {
    const d = deps({
      fetchByDni: vi.fn().mockResolvedValue({ success: true, data: natural() }),
    });
    const res = await lookupCustomerDocument(
      { documentType: "DNI", documentNumber: "12345678" },
      d,
    );
    expect(res).toEqual({
      success: true,
      data: { legalName: "Juan Perez", address: "", source: "provider" },
    });
    expect(d.fetchByRuc).not.toHaveBeenCalled();
  });

  test("ignores a local match of another document type or without name", async () => {
    const d = deps({
      findLocal: vi
        .fn()
        .mockResolvedValue({ success: true, data: natural({ fullName: "" }) }),
      fetchByDni: vi.fn().mockResolvedValue({ success: true, data: natural() }),
    });
    const res = await lookupCustomerDocument(
      { documentType: "DNI", documentNumber: "12345678" },
      d,
    );
    expect(res.success && res.data.source).toBe("provider");
  });

  test("rejects malformed numbers without calling anyone", async () => {
    const d = deps();
    const res = await lookupCustomerDocument(
      { documentType: "RUC", documentNumber: "123" },
      d,
    );
    expect(res).toEqual({
      success: false,
      message: "El RUC debe tener 11 dígitos.",
    });
    expect(d.findLocal).not.toHaveBeenCalled();
  });

  test("reports not found when the provider fails or throws", async () => {
    const failing = await lookupCustomerDocument(
      { documentType: "DNI", documentNumber: "12345678" },
      deps(),
    );
    expect(failing).toEqual({ success: false, message: NOT_FOUND_MESSAGE });

    const throwing = await lookupCustomerDocument(
      { documentType: "DNI", documentNumber: "12345678" },
      deps({
        findLocal: vi.fn().mockRejectedValue(new Error("db down")),
        fetchByDni: vi.fn().mockRejectedValue(new Error("network")),
      }),
    );
    expect(throwing).toEqual({ success: false, message: NOT_FOUND_MESSAGE });
  });
});
