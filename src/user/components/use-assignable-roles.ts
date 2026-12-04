"use client";

import type { UserRole } from "@/authorization/types";
import { useFeatureEnabled } from "@/feature-flags/client";
import { COMPANY_USER_ROLES } from "@/user/schemas/update-company-user-schema";

const RESTAURANT_ROLES: UserRole[] = ["WAITER", "KITCHEN", "BARTENDER"];

// Roles que el admin puede asignar desde Configuración > Empresa. Los roles de
// restaurante solo aparecen con la feature activa; `currentRole` se mantiene
// para no ocultar el rol que el usuario ya tiene.
export function useAssignableRoles(currentRole?: UserRole): UserRole[] {
  const restaurantsEnabled = useFeatureEnabled("restaurants");

  return COMPANY_USER_ROLES.filter(
    (role) =>
      role === currentRole ||
      restaurantsEnabled ||
      !RESTAURANT_ROLES.includes(role),
  );
}
