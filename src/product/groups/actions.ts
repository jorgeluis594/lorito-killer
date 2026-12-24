"use server";

import * as z from "zod";
import { revalidatePath } from "next/cache";
import { protectedAction } from "@/authorization/server";
import { hasPermission } from "@/authorization/helpers";
import { isFeatureEnabled } from "@/feature-flags/server";
import { log } from "@/lib/log";
import type { response } from "@/lib/types";
import {
  deleteProductGroup,
  findProductGroup,
  saveProductGroup,
  setProductGroupHidden,
  ungroupProducts,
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

const revalidateCatalog = () => {
  revalidatePath("/[subdomain]/dashboard/products", "page");
  revalidatePath("/api/products");
};

const validGroupId = z.string().uuid();

export const setProductGroupHiddenAction = protectedAction(
  { resource: "products", action: "delete" },
  async (
    user,
    groupId: string,
    hidden: boolean,
    kitchenId?: string | null,
  ): Promise<response<{ groupId: string }>> => {
    if (!validGroupId.safeParse(groupId).success)
      return { success: false, message: "Producto no encontrado" };
    if (
      kitchenId !== undefined &&
      (user.role !== "ADMIN" ||
        !(await isFeatureEnabled(user.companyId, "restaurants")))
    )
      return {
        success: false,
        type: "AuthorizationError",
        message:
          "Solo un administrador con restaurantes activo puede configurar una Kitchen",
      };
    const res = await setProductGroupHidden(
      user.companyId,
      groupId,
      hidden,
      kitchenId,
    );
    if (res.success) {
      revalidateCatalog();
      log.info("product_group_hidden_changed", {
        companyId: user.companyId,
        userId: user.id,
        groupId,
        hidden,
      });
    }
    return res;
  },
);

export const ungroupProductsAction = protectedAction(
  { resource: "products", action: "update" },
  async (
    user,
    groupId: string,
  ): Promise<response<{ productIds: string[] }>> => {
    if (!validGroupId.safeParse(groupId).success)
      return { success: false, message: "Producto no encontrado" };
    const res = await ungroupProducts(user.companyId, groupId);
    if (res.success) {
      revalidateCatalog();
      log.info("product_group_ungrouped", {
        companyId: user.companyId,
        userId: user.id,
        groupId,
        productIds: res.data.productIds,
      });
    }
    return res;
  },
);

export const deleteProductGroupAction = protectedAction(
  { resource: "products", action: "delete" },
  async (
    user,
    groupId: string,
  ): Promise<response<{ productIds: string[] }>> => {
    if (!validGroupId.safeParse(groupId).success)
      return { success: false, message: "Producto no encontrado" };
    const res = await deleteProductGroup(user.companyId, groupId);
    if (res.success) {
      revalidateCatalog();
      log.info("product_group_deleted", {
        companyId: user.companyId,
        userId: user.id,
        groupId,
        productIds: res.data.productIds,
      });
    }
    return res;
  },
);
