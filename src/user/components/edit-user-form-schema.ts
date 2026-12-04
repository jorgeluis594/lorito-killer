import * as z from "zod";
import { COMPANY_USER_ROLES } from "@/user/schemas/update-company-user-schema";
import type { UpdateCompanyUserInput } from "@/user/schemas/update-company-user-schema";
import type { User } from "@/user/types";

// El nombre puede quedar vacío solo si el usuario aún no tenía uno, para que
// el admin pueda cambiar rol o estado sin escribirlo; un nombre existente no
// se puede borrar.
export const buildEditUserSchema = (user: Pick<User, "name">) =>
  z.object({
    name: z
      .string()
      .trim()
      .max(100, { message: "El nombre no puede superar 100 caracteres" })
      .refine((name) => name.length > 0 || !user.name?.trim(), {
        message: "Ingresa el nombre",
      }),
    role: z.enum(COMPANY_USER_ROLES, { required_error: "Selecciona un rol" }),
    active: z.boolean(),
  });

export type EditUserFormValue = z.infer<ReturnType<typeof buildEditUserSchema>>;

// Envía el nombre solo cuando cambió.
export const buildUserChanges = (
  user: Pick<User, "name">,
  values: EditUserFormValue,
): UpdateCompanyUserInput => {
  const name = values.name.trim();
  const nameChanged = name !== (user.name?.trim() ?? "");

  return {
    ...(nameChanged ? { name } : {}),
    role: values.role,
    active: values.active,
  };
};
