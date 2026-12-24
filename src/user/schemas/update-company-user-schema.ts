import * as z from "zod";

// Roles que el admin puede asignar desde Configuración > Empresa. Los SELLER
// se gestionan desde Configuración > Sellers.
export const COMPANY_USER_ROLES = [
  "ADMIN",
  "CASHIER",
  "WAITER",
  "KITCHEN",
  "BARTENDER",
] as const;

// Solo campos editables: zod descarta cualquier otra llave (email, password,
// companyId, id...) que llegue desde el cliente.
const UpdateCompanyUserSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Ingresa el nombre")
    .max(100, "El nombre no puede superar 100 caracteres")
    .optional(),
  role: z
    .enum(COMPANY_USER_ROLES, {
      errorMap: () => ({ message: "Rol no permitido" }),
    })
    .optional(),
  active: z.boolean().optional(),
});

export type UpdateCompanyUserInput = z.infer<typeof UpdateCompanyUserSchema>;

export default UpdateCompanyUserSchema;
