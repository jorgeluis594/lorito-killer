import { describe, expect, test, vi } from "vitest";
import {
  buildNameOnlyCustomer,
  resolveOrderCustomer,
} from "../use-cases/name-only-customer";
import type { BusinessCustomer, NaturalCustomer } from "../types";

const nameOnly = (fullName: string): NaturalCustomer => ({
  _branch: "NaturalCustomer",
  id: "",
  companyId: "",
  fullName,
});

const savedCustomer = (fullName: string): NaturalCustomer => ({
  ...nameOnly(fullName),
  id: "c1",
  companyId: "co1",
});

const deps = () => ({
  createNameOnlyCustomer: vi.fn(async (fullName: string) => ({
    success: true as const,
    data: savedCustomer(fullName),
  })),
});

describe("buildNameOnlyCustomer", () => {
  test("limpia espacios y devuelve un cliente sin documento ni id", () => {
    expect(buildNameOnlyCustomer("  Juan   Pérez ")).toEqual({
      success: true,
      data: nameOnly("Juan Pérez"),
    });
  });

  test("rechaza nombres de menos de 3 caracteres", () => {
    expect(buildNameOnlyCustomer(" ab ").success).toBe(false);
  });

  test("rechaza nombres de más de 200 caracteres", () => {
    expect(buildNameOnlyCustomer("a".repeat(201)).success).toBe(false);
  });
});

describe("resolveOrderCustomer", () => {
  test("sin cliente la venta queda con cliente general", async () => {
    const d = deps();
    expect(await resolveOrderCustomer(undefined, "receipt", d)).toEqual({
      success: true,
      data: undefined,
    });
    expect(d.createNameOnlyCustomer).not.toHaveBeenCalled();
  });

  test("un cliente ya registrado pasa sin crear nada", async () => {
    const d = deps();
    const customer = savedCustomer("Juan Pérez");
    expect(await resolveOrderCustomer(customer, "receipt", d)).toEqual({
      success: true,
      data: customer,
    });
    expect(d.createNameOnlyCustomer).not.toHaveBeenCalled();
  });

  test.each(["ticket", "receipt"] as const)(
    "guarda el nombre al crear una venta con %s",
    async (documentType) => {
      const d = deps();
      const result = await resolveOrderCustomer(
        nameOnly("  Juan Pérez "),
        documentType,
        d,
      );
      expect(d.createNameOnlyCustomer).toHaveBeenCalledWith("Juan Pérez");
      expect(result).toEqual({
        success: true,
        data: savedCustomer("Juan Pérez"),
      });
    },
  );

  test("no acepta solo un nombre para factura", async () => {
    const d = deps();
    const result = await resolveOrderCustomer(
      nameOnly("Juan Pérez"),
      "invoice",
      d,
    );
    expect(result.success).toBe(false);
    expect(d.createNameOnlyCustomer).not.toHaveBeenCalled();
  });

  test("no acepta una empresa que no está registrada", async () => {
    const d = deps();
    const business = {
      _branch: "BusinessCustomer",
      id: "",
      legalName: "Restaurante SAC",
    } as BusinessCustomer;
    const result = await resolveOrderCustomer(business, "receipt", d);
    expect(result.success).toBe(false);
    expect(d.createNameOnlyCustomer).not.toHaveBeenCalled();
  });

  test("no guarda un nombre inválido", async () => {
    const d = deps();
    const result = await resolveOrderCustomer(nameOnly(" a "), "receipt", d);
    expect(result.success).toBe(false);
    expect(d.createNameOnlyCustomer).not.toHaveBeenCalled();
  });
});
