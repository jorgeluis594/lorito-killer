import { beforeEach, describe, expect, test, vi } from "vitest";
import type { AuthorizedUser } from "@/authorization/server";
import type { User } from "@/user/types";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  findCompanyUser: vi.fn(),
  countActiveAdmins: vi.fn(),
  updateCompanyUser: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getSession: mocks.getSession }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/user/db_repository", () => ({
  findCompanyUser: mocks.findCompanyUser,
  countActiveAdmins: mocks.countActiveAdmins,
  updateCompanyUser: mocks.updateCompanyUser,
}));

import { updateUser } from "@/user/actions";

const admin: AuthorizedUser = {
  id: "admin-1",
  name: "Admin",
  email: "admin@empresa.pe",
  companyId: "company-1",
  role: "ADMIN",
  active: true,
};

const waiter: User = {
  id: "waiter-1",
  companyId: "company-1",
  name: null,
  email: "mozo@empresa.pe",
  role: "WAITER",
  active: true,
};

const loginAs = (user: AuthorizedUser) =>
  mocks.getSession.mockResolvedValue({ user });

describe("updateUser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loginAs(admin);
    mocks.countActiveAdmins.mockResolvedValue({ success: true, data: 1 });
    mocks.updateCompanyUser.mockImplementation(
      async (_companyId: string, userId: string, data: Partial<User>) => ({
        success: true,
        data: { ...waiter, id: userId, ...data },
      }),
    );
  });

  test("rechaza a quien no tiene el permiso users:update", async () => {
    loginAs({ ...admin, id: "cashier-1", role: "CASHIER" });

    const result = await updateUser(waiter.id, { name: "Ana" });

    expect(result).toMatchObject({
      success: false,
      type: "AuthorizationError",
    });
    expect(mocks.findCompanyUser).not.toHaveBeenCalled();
    expect(mocks.updateCompanyUser).not.toHaveBeenCalled();
  });

  test("rechaza editar un usuario de otra empresa", async () => {
    mocks.findCompanyUser.mockResolvedValue({ success: true, data: null });

    const result = await updateUser("user-otra-empresa", { name: "Ana" });

    expect(result).toEqual({
      success: false,
      message: "Usuario no encontrado",
    });
    expect(mocks.findCompanyUser).toHaveBeenCalledWith(
      "company-1",
      "user-otra-empresa",
    );
    expect(mocks.updateCompanyUser).not.toHaveBeenCalled();
  });

  test("solo guarda nombre, rol y activo aunque el cliente envie otros campos", async () => {
    mocks.findCompanyUser.mockResolvedValue({ success: true, data: waiter });

    const result = await updateUser(waiter.id, {
      name: "  Ana  ",
      role: "CASHIER",
      active: false,
      email: "hacker@otra.pe",
      password: "123456",
      companyId: "company-2",
      id: "admin-1",
      pin: "0000",
    });

    expect(result.success).toBe(true);
    expect(mocks.updateCompanyUser).toHaveBeenCalledWith(
      "company-1",
      waiter.id,
      { name: "Ana", role: "CASHIER", active: false },
    );
  });

  test("no permite asignar el rol SELLER", async () => {
    mocks.findCompanyUser.mockResolvedValue({ success: true, data: waiter });

    const result = await updateUser(waiter.id, { role: "SELLER" });

    expect(result.success).toBe(false);
    expect(mocks.updateCompanyUser).not.toHaveBeenCalled();
  });

  test("no permite editar sellers desde esta vista", async () => {
    mocks.findCompanyUser.mockResolvedValue({
      success: true,
      data: { ...waiter, role: "SELLER" },
    });

    const result = await updateUser(waiter.id, { name: "Ana" });

    expect(result).toEqual({
      success: false,
      message: "Los sellers se gestionan desde configuración de Sellers",
    });
    expect(mocks.updateCompanyUser).not.toHaveBeenCalled();
  });

  test("el admin no puede desactivarse a si mismo", async () => {
    mocks.findCompanyUser.mockResolvedValue({ success: true, data: admin });
    mocks.countActiveAdmins.mockResolvedValue({ success: true, data: 3 });

    const result = await updateUser(admin.id, { active: false });

    expect(result).toEqual({
      success: false,
      message: "No puedes desactivar tu propia cuenta",
    });
    expect(mocks.updateCompanyUser).not.toHaveBeenCalled();
  });

  test("el unico admin activo no puede quitarse el rol ADMIN", async () => {
    mocks.findCompanyUser.mockResolvedValue({ success: true, data: admin });
    mocks.countActiveAdmins.mockResolvedValue({ success: true, data: 1 });

    const result = await updateUser(admin.id, { role: "CASHIER" });

    expect(result).toEqual({
      success: false,
      message: "La empresa debe tener al menos un administrador activo",
    });
    expect(mocks.countActiveAdmins).toHaveBeenCalledWith("company-1");
    expect(mocks.updateCompanyUser).not.toHaveBeenCalled();
  });

  test("un admin puede quitarse el rol ADMIN si queda otro admin activo", async () => {
    mocks.findCompanyUser.mockResolvedValue({ success: true, data: admin });
    mocks.countActiveAdmins.mockResolvedValue({ success: true, data: 2 });

    const result = await updateUser(admin.id, { role: "CASHIER" });

    expect(result.success).toBe(true);
    expect(mocks.updateCompanyUser).toHaveBeenCalledWith(
      "company-1",
      admin.id,
      { role: "CASHIER" },
    );
  });

  test("el admin puede editar nombre, rol y estado de un usuario de su empresa", async () => {
    mocks.findCompanyUser.mockResolvedValue({ success: true, data: waiter });

    const result = await updateUser(waiter.id, {
      name: "Ana Quispe",
      role: "WAITER",
      active: true,
    });

    expect(result).toEqual({
      success: true,
      data: { ...waiter, name: "Ana Quispe", role: "WAITER", active: true },
    });
    expect(mocks.countActiveAdmins).not.toHaveBeenCalled();
  });

  test("permite cambiar rol y estado de un usuario sin nombre sin enviar el nombre", async () => {
    mocks.findCompanyUser.mockResolvedValue({ success: true, data: waiter });

    const result = await updateUser(waiter.id, {
      role: "CASHIER",
      active: false,
    });

    expect(result.success).toBe(true);
    expect(mocks.updateCompanyUser).toHaveBeenCalledWith(
      "company-1",
      waiter.id,
      { role: "CASHIER", active: false },
    );
  });

  test("rechaza un nombre vacio", async () => {
    mocks.findCompanyUser.mockResolvedValue({ success: true, data: waiter });

    const result = await updateUser(waiter.id, { name: "   " });

    expect(result).toEqual({ success: false, message: "Ingresa el nombre" });
    expect(mocks.updateCompanyUser).not.toHaveBeenCalled();
  });
});
