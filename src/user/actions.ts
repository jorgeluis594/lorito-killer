"use server";

import registerUser from "@/user/use-cases/createUser";
import * as repository from "@/user/db_repository";
import { response } from "@/lib/types";
import { User } from "@/user/types";
import { getSession } from "@/lib/auth";
import bcrypt from "bcrypt";
import { protectedAction } from "@/authorization/server";
import { USER_ROLES } from "@/authorization/types";
import updateCompanyUser from "@/user/use-cases/update-company-user";
import { revalidatePath } from "next/cache";
import * as z from "zod";

const createCompanyUserSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Ingresa el nombre")
    .max(100, "El nombre no puede superar 100 caracteres"),
  email: z.string().email("Ingrese un email válido"),
  password: z.string().min(6, "La contraseña debe tener al menos 6 caracteres"),
  role: z.enum(USER_ROLES).default("CASHIER"),
});

export const createUser = protectedAction(
  { resource: "users", action: "create" },
  async (user, input: unknown): Promise<response<User>> => {
    const parsedInput = createCompanyUserSchema.safeParse(input);
    if (!parsedInput.success) {
      return { success: false, message: parsedInput.error.errors[0].message };
    }

    const { name, email, password, role } = parsedInput.data;
    if (role === "SELLER") {
      return {
        success: false,
        message: "Los sellers deben crearse desde configuracion de Sellers",
      };
    }

    const createdUserResponse = await registerUser(repository, {
      companyId: user.companyId,
      name,
      email,
      password,
      role,
    });

    if (!createdUserResponse.success) {
      return { success: false, message: createdUserResponse.message };
    }

    revalidatePath(
      "/[subdomain]/dashboard/(dashboard)/settings/company",
      "page",
    );
    return createdUserResponse;
  },
);

export const updateUser = protectedAction(
  { resource: "users", action: "update" },
  async (actor, userId: string, input: unknown): Promise<response<User>> => {
    const updatedUserResponse = await updateCompanyUser(
      repository,
      actor,
      userId,
      input,
    );
    if (!updatedUserResponse.success) return updatedUserResponse;

    revalidatePath(
      "/[subdomain]/dashboard/(dashboard)/settings/company",
      "page",
    );
    return updatedUserResponse;
  },
);

export const changePassword = async (
  password: string,
  newPassword: string,
): Promise<response<User>> => {
  const { user } = await getSession();
  if (!user) {
    return { success: false, message: "Usuario no autenticado" };
  }

  const foundResponse = await repository.getUserByEmail(user.email);
  if (!foundResponse.success) {
    return { success: false, message: "Usuario no enontrado" };
  }

  const equal = await bcrypt.compare(password, foundResponse.data.password);
  if (!equal) {
    return { success: false, message: "Contraseña incorrecta" };
  }

  return await repository.updatePassword(
    user.id,
    await bcrypt.hash(newPassword, 10),
  );
};
