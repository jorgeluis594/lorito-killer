import { beforeEach, describe, expect, test, vi } from "vitest";
import type { AuthorizedUser } from "@/authorization/server";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getUserByEmail: vi.fn(),
  createUser: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getSession: mocks.getSession }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/user/db_repository", () => ({
  getUserByEmail: mocks.getUserByEmail,
  createUser: mocks.createUser,
}));

import { createUser } from "@/user/actions";

const admin: AuthorizedUser = {
  id: "admin-1",
  name: "Admin",
  email: "admin@empresa.pe",
  companyId: "company-1",
  role: "ADMIN",
  active: true,
};

describe("createUser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSession.mockResolvedValue({ user: admin });
    mocks.getUserByEmail.mockResolvedValue({ success: false, message: "" });
    mocks.createUser.mockImplementation(async (user) => ({
      success: true,
      data: { ...user, id: "user-1" },
    }));
  });

  test("guarda el nombre en la empresa de la sesion", async () => {
    const result = await createUser({
      name: " Ana ",
      email: "ana@empresa.pe",
      password: "secreto",
      role: "WAITER",
      companyId: "company-2",
    });

    expect(result.success).toBe(true);
    expect(mocks.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: "company-1",
        name: "Ana",
        email: "ana@empresa.pe",
        role: "WAITER",
      }),
    );
  });

  test("exige el nombre", async () => {
    const result = await createUser({
      name: "",
      email: "ana@empresa.pe",
      password: "secreto",
    });

    expect(result).toEqual({ success: false, message: "Ingresa el nombre" });
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  test("rechaza a quien no tiene el permiso users:create", async () => {
    mocks.getSession.mockResolvedValue({ user: { ...admin, role: "CASHIER" } });

    const result = await createUser({
      name: "Ana",
      email: "ana@empresa.pe",
      password: "secreto",
    });

    expect(result).toMatchObject({ success: false, type: "AuthorizationError" });
    expect(mocks.createUser).not.toHaveBeenCalled();
  });
});
