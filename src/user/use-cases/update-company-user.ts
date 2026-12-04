import type { response } from "@/lib/types";
import type { User } from "@/user/types";
import UpdateCompanyUserSchema, {
  type UpdateCompanyUserInput,
} from "@/user/schemas/update-company-user-schema";

export interface UpdateCompanyUserRepository {
  findCompanyUser: (
    companyId: string,
    userId: string,
  ) => Promise<response<User | null>>;
  countActiveAdmins: (companyId: string) => Promise<response<number>>;
  updateCompanyUser: (
    companyId: string,
    userId: string,
    data: UpdateCompanyUserInput,
  ) => Promise<response<User>>;
}

type Actor = { id: string; companyId: string };

export default async function updateCompanyUser(
  repository: UpdateCompanyUserRepository,
  actor: Actor,
  userId: string,
  input: unknown,
): Promise<response<User>> {
  const parsedInput = UpdateCompanyUserSchema.safeParse(input);
  if (!parsedInput.success) {
    return { success: false, message: parsedInput.error.errors[0].message };
  }

  if (typeof userId !== "string" || userId.length === 0) {
    return { success: false, message: "Usuario no encontrado" };
  }

  const targetResponse = await repository.findCompanyUser(
    actor.companyId,
    userId,
  );
  if (!targetResponse.success) return targetResponse;

  const target = targetResponse.data;
  if (!target) return { success: false, message: "Usuario no encontrado" };

  if (target.role === "SELLER") {
    return {
      success: false,
      message: "Los sellers se gestionan desde configuración de Sellers",
    };
  }

  const nextRole = parsedInput.data.role ?? target.role;
  const nextActive = parsedInput.data.active ?? target.active;

  if (target.id === actor.id && !nextActive) {
    return { success: false, message: "No puedes desactivar tu propia cuenta" };
  }

  const losesActiveAdmin =
    target.role === "ADMIN" &&
    target.active &&
    (nextRole !== "ADMIN" || !nextActive);

  if (losesActiveAdmin) {
    const adminsResponse = await repository.countActiveAdmins(actor.companyId);
    if (!adminsResponse.success) return adminsResponse;

    if (adminsResponse.data <= 1) {
      return {
        success: false,
        message: "La empresa debe tener al menos un administrador activo",
      };
    }
  }

  return repository.updateCompanyUser(
    actor.companyId,
    target.id,
    parsedInput.data,
  );
}
