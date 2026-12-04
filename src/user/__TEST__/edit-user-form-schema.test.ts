import { describe, expect, test } from "vitest";
import {
  buildEditUserSchema,
  buildUserChanges,
} from "@/user/components/edit-user-form-schema";

describe("formulario de edicion de usuario", () => {
  test("permite guardar sin nombre a un usuario que aun no tiene nombre", () => {
    for (const name of [null, ""]) {
      const result = buildEditUserSchema({ name }).safeParse({
        name: "",
        role: "CASHIER",
        active: false,
      });

      expect(result.success).toBe(true);
    }
  });

  test("no permite borrar un nombre existente", () => {
    const result = buildEditUserSchema({ name: "Ana" }).safeParse({
      name: "   ",
      role: "WAITER",
      active: true,
    });

    expect(result.success).toBe(false);
    expect(result.error?.errors[0].message).toBe("Ingresa el nombre");
  });

  test("no envia el nombre si no cambio", () => {
    expect(
      buildUserChanges(
        { name: null },
        { name: "", role: "CASHIER", active: false },
      ),
    ).toEqual({ role: "CASHIER", active: false });
    expect(
      buildUserChanges(
        { name: "Ana" },
        { name: " Ana ", role: "WAITER", active: true },
      ),
    ).toEqual({ role: "WAITER", active: true });
  });

  test("envia el nombre recortado cuando cambio", () => {
    expect(
      buildUserChanges(
        { name: null },
        { name: " Ana ", role: "WAITER", active: true },
      ),
    ).toEqual({ name: "Ana", role: "WAITER", active: true });
  });
});
