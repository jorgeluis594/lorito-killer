import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, test, vi } from "vitest";

const ctx = vi.hoisted(() => ({
  session: null as null | { user: Record<string, unknown> },
  saveCatalogModifier: vi.fn(),
  listCatalogModifiers: vi.fn(),
  transaction: vi.fn(),
  logError: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getSession: async () => ctx.session }));
vi.mock("@/lib/log", () => ({ log: { error: ctx.logError } }));
vi.mock("@/lib/prisma", () => ({
  basePrisma: () => ({ $transaction: ctx.transaction }),
  default: () => ({}),
}));
vi.mock("@/modifier/db_repository", () => ({
  DUPLICATE_MODIFIER_NAME_MESSAGE: "Ya hay un modificador con ese nombre",
  saveCatalogModifier: ctx.saveCatalogModifier,
  listCatalogModifiers: ctx.listCatalogModifiers,
  findProductModifierIds: vi.fn(),
  isModifierNameViolation: (error: { meta?: { target?: unknown } }) =>
    error?.meta?.target === "Modifier_companyId_lower_name_active_erp_key",
}));

import { listCatalog, saveModifier } from "@/modifier/actions";

const asRole = (role: string) => {
  ctx.session = {
    user: {
      id: "u1",
      name: "Ana",
      email: "ana@example.com",
      companyId: "company-1",
      role,
      active: true,
    },
  };
};

const input = (overrides: Record<string, unknown> = {}) => ({
  name: "Extra queso",
  kind: "single" as const,
  cost: "3.00",
  options: [],
  minSelect: 0,
  maxSelect: 1,
  active: true,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  asRole("ADMIN");
  ctx.transaction.mockImplementation(async (callback) => callback({}));
  ctx.listCatalogModifiers.mockResolvedValue([]);
});

describe("acciones del catálogo de modificadores", () => {
  test("un cajero puede guardar y listar el catálogo (products:update)", async () => {
    asRole("CASHIER");
    ctx.saveCatalogModifier.mockResolvedValue({ success: false, message: "x" });

    await saveModifier(input());
    const listing = await listCatalog();

    expect(ctx.saveCatalogModifier).toHaveBeenCalledTimes(1);
    expect(listing.success).toBe(true);
  });

  test.each(["SELLER", "WAITER", "KITCHEN", "BARTENDER"])(
    "%s no guarda ni lista el catálogo",
    async (role) => {
      asRole(role);

      const saved = await saveModifier(input());
      const listing = await listCatalog();

      expect(saved).toMatchObject({
        success: false,
        type: "AuthorizationError",
      });
      expect(listing).toMatchObject({
        success: false,
        type: "AuthorizationError",
      });
      expect(ctx.saveCatalogModifier).not.toHaveBeenCalled();
      expect(ctx.listCatalogModifiers).not.toHaveBeenCalled();
    },
  );

  test("la empresa sale de la sesión, no del formulario", async () => {
    ctx.saveCatalogModifier.mockResolvedValue({ success: false, message: "x" });

    await saveModifier({ ...input(), companyId: "otra-empresa" } as never);

    expect(ctx.saveCatalogModifier.mock.calls[0][0]).toBe("company-1");
  });

  test.each([
    [{ name: "   " }, "Escribe un nombre", "name"],
    [
      { cost: "3.456" },
      "El costo debe tener como máximo dos decimales",
      "cost",
    ],
    [{ cost: "abc" }, "El costo debe tener como máximo dos decimales", "cost"],
    [
      { name: "x".repeat(101) },
      "El nombre admite hasta 100 caracteres",
      "name",
    ],
  ])(
    "rechaza %j con su mensaje y marca el campo",
    async (overrides, message, field) => {
      const result = await saveModifier(input(overrides));

      expect(result).toMatchObject({ success: false, message, field });
      expect(ctx.saveCatalogModifier).not.toHaveBeenCalled();
    },
  );

  test("editar exige la versión que vio quien edita", async () => {
    const result = await saveModifier(input({ id: "mod-1" }));

    expect(result.success).toBe(false);
    expect(ctx.saveCatalogModifier).not.toHaveBeenCalled();
  });

  test("responde el mismo mensaje de nombre repetido cuando la base lo rechaza por el índice", async () => {
    ctx.transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("unique", {
        code: "P2002",
        clientVersion: "test",
        meta: { target: "Modifier_companyId_lower_name_active_erp_key" },
      }),
    );

    const result = await saveModifier(input());

    expect(result).toEqual({
      success: false,
      message: "Ya hay un modificador con ese nombre",
      field: "name",
    });
  });

  test("otra violación única se registra y responde el error genérico", async () => {
    const err = new Prisma.PrismaClientKnownRequestError("unique", {
      code: "P2002",
      clientVersion: "test",
      meta: { target: "ModifierOption_one_active_implicit" },
    });
    ctx.transaction.mockRejectedValue(err);

    const result = await saveModifier(input());

    expect(result).toEqual({
      success: false,
      message: "No se pudo guardar. Revisa la conexión y vuelve a intentar",
    });
    expect(ctx.logError).toHaveBeenCalled();
  });

  test("un error inesperado se registra y responde un mensaje de conexión sin detalles", async () => {
    const err = new Error("connection reset by peer 10.0.0.5");
    ctx.transaction.mockRejectedValue(err);

    const result = await saveModifier(input());

    expect(result).toEqual({
      success: false,
      message: "No se pudo guardar. Revisa la conexión y vuelve a intentar",
    });
    expect(ctx.logError).toHaveBeenCalledWith(
      "save_modifier_failed",
      expect.objectContaining({ companyId: "company-1", err }),
    );
  });
});
