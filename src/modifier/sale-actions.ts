"use server";

import { protectedAction } from "@/authorization/server";
import { log } from "@/lib/log";
import type { response } from "@/lib/types";
import { readSaleCatalog } from "@/modifier/sale-catalog-repository";
import type { SaleModifiersCatalog } from "@/modifier/use-cases/sale-selector";

/**
 * Modificadores para vender (§5.7). Se carga una vez por pantalla y se recarga
 * tras `LineRejected` o `PriceChanged`.
 */
export const listSaleModifiers = protectedAction(
  { resource: "products", action: "read" },
  async (user): Promise<response<SaleModifiersCatalog>> => {
    try {
      return { success: true, data: await readSaleCatalog(user.companyId) };
    } catch (error) {
      log.error("list_sale_modifiers_failed", {
        companyId: user.companyId,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        success: false,
        message: "No se pudieron cargar las opciones",
      };
    }
  },
);
