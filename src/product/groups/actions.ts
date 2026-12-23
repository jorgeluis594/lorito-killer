"use server";

import * as z from "zod";
import { revalidatePath } from "next/cache";
import { protectedAction } from "@/authorization/server";
import { hasPermission } from "@/authorization/helpers";
import { isFeatureEnabled } from "@/feature-flags/server";
import { log } from "@/lib/log";
import type { response } from "@/lib/types";
import {
  findProductGroup,
  saveProductGroup,
  type SavedProductGroup,
} from "@/product/groups/db_repository";
import { SaveProductGroupSchema } from "@/product/groups/schema";
import type { ProductGroup, ProductVariant } from "@/product/groups/types";

const FORBIDDEN: response<never> = {
  success: false,
  type: "AuthorizationError",
  message: "No tienes permiso para realizar esta accion",
};

/**
 * Crea, convierte o edita un producto con variantes. Crear exige
 * `products:create`; editar o vincular productos existentes, `products:update`.
 */
export const saveProductGroupAction = protectedAction(
  { resource: "products", action: "read" },
  async (user, data: unknown): Promise<response<SavedProductGroup>> => {
    const startedAt = Date.now();
    const parsed = SaveProductGroupSchema.safeParse(data);
    if (!parsed.success)
      return {
        success: false,
        type: "ProductGroupInvalid",
        message: parsed.error.issues[0]?.message ?? "Datos inválidos",
      };
    const input = parsed.data;

    const editing =
      input.expectedUpdatedAt !== undefined ||
      input.variants.some((variant) => variant.kind === "existing");
    if (!hasPermission(user.role, "products", editing ? "update" : "create"))
      return FORBIDDEN;

    if (
      input.kitchenId !== undefined &&
      (user.role !== "ADMIN" ||
        !(await isFeatureEnabled(user.companyId, "restaurants")))
    )
      return {
        success: false,
        type: "AuthorizationError",
        message:
          "Solo un administrador con restaurantes activo puede configurar una Kitchen",
      };

    const saved = await saveProductGroup(user.companyId, input);
    if (!saved.success) {
      log.info("product_group_rejected", {
        companyId: user.companyId,
        userId: user.id,
        groupId: input.groupId,
        type: saved.type,
        rowCount: saved.rows?.length ?? 0,
      });
      return saved;
    }

    revalidatePath("/[subdomain]/dashboard/products", "page");
    revalidatePath("/api/products");
    log.info("product_group_saved", {
      companyId: user.companyId,
      userId: user.id,
      groupId: input.groupId,
      created: saved.data.created,
      updated: saved.data.updated,
      linked: saved.data.linked,
      deleted: saved.data.deleted,
      durationMs: Date.now() - startedAt,
    });
    return saved;
  },
);

export const getProductGroupAction = protectedAction(
  { resource: "products", action: "read" },
  async (
    user,
    groupId: string,
  ): Promise<response<{ group: ProductGroup; variants: ProductVariant[] }>> =>
    z.string().uuid().safeParse(groupId).success
      ? findProductGroup(user.companyId, groupId)
      : { success: false, message: "Producto no encontrado" },
);
