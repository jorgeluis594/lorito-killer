import type { OpenCashShift } from "@/cash-shift/types";
import type { response } from "@/lib/types";
import {
  getLastOpenCashShift,
  getOpenCompanyCashShift,
} from "@/cash-shift/db_repository";
import { isFeatureEnabled } from "@/feature-flags";

type Deps = {
  isRestaurant: (companyId: string) => Promise<boolean>;
  findUserShift: (userId: string) => Promise<response<OpenCashShift>>;
  findCompanyShift: (companyId: string) => Promise<response<OpenCashShift>>;
};

const defaultDeps: Deps = {
  isRestaurant: (companyId) => isFeatureEnabled(companyId, "restaurants"),
  findUserShift: getLastOpenCashShift,
  findCompanyShift: getOpenCompanyCashShift,
};

// Caja sobre la que trabaja el usuario: en restaurantes, la caja abierta de la
// empresa (sea de quien sea); en el resto, la caja abierta del propio usuario.
export async function findWorkingCashShift(
  user: { id: string; companyId: string },
  deps: Deps = defaultDeps,
): Promise<response<OpenCashShift>> {
  if (await deps.isRestaurant(user.companyId)) {
    return deps.findCompanyShift(user.companyId);
  }
  return deps.findUserShift(user.id);
}
