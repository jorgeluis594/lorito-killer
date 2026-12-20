"use server";

import { Prisma } from "@prisma/client";
import { basePrisma } from "@/lib/prisma";
import { log } from "@/lib/log";
import type { successResponse } from "@/lib/types";
import { protectedAction } from "@/authorization/server";
import { readIntegrationEnv } from "@/integration/env";
import {
  DUPLICATE_MODIFIER_NAME_MESSAGE,
  findProductModifierIds,
  listCatalogModifiers,
  saveCatalogModifier,
  type ModifierSaveFailure,
} from "@/modifier/db_repository";
import {
  ModifierFormSchema,
  type ModifierFormInput,
} from "@/modifier/schema";
import {
  toCatalogModifierDto,
  type CatalogModifierDto,
} from "@/modifier/use-cases/describe-modifier";

export type SaveModifierResult =
  | successResponse<CatalogModifierDto>
  | ModifierSaveFailure;

export type CatalogListing = Readonly<{
  modifiers: CatalogModifierDto[];
  /** `INTEGRATION_NAME`, para la insignia «Gestionado por …». */
  integrationName: string | null;
}>;

const saveModifierGuarded = protectedAction(
  { resource: "products", action: "update" },
  async (user, input: ModifierFormInput): Promise<SaveModifierResult> => {
    const parsed = ModifierFormSchema.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path[0];
      return {
        success: false,
        message: issue?.message ?? "Revisa los datos del modificador",
        field:
          field === "name" || field === "cost"
            ? field
            : field === "options"
              ? "options"
              : undefined,
      };
    }

    const integrationName = readIntegrationEnv().name;
    try {
      const result = await basePrisma().$transaction(
        (tx) =>
          saveCatalogModifier(
            user.companyId,
            parsed.data,
            tx,
            integrationName,
          ),
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      );
      if (!result.success) return result;
      return { success: true, data: toCatalogModifierDto(result.data) };
    } catch (error) {
      // Dos guardados simultáneos con el mismo nombre: gana uno, el otro cae
      // en el índice único parcial y recibe el mismo mensaje.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return {
          success: false,
          message: DUPLICATE_MODIFIER_NAME_MESSAGE,
          field: "name",
        };
      }
      log.error("save_modifier_failed", {
        companyId: user.companyId,
        modifierId: parsed.data.id,
        err: error,
      });
      return {
        success: false,
        message: "No se pudo guardar. Revisa la conexión y vuelve a intentar",
      };
    }
  },
);

/** Crea o edita un modificador del ERP (`products:update`). */
export async function saveModifier(
  input: ModifierFormInput,
): Promise<SaveModifierResult> {
  return (await saveModifierGuarded(input)) as SaveModifierResult;
}

const listCatalogGuarded = protectedAction(
  { resource: "products", action: "update" },
  async (user): Promise<successResponse<CatalogListing>> => {
    const rows = await listCatalogModifiers(user.companyId);
    return {
      success: true,
      data: {
        modifiers: rows.map(toCatalogModifierDto),
        integrationName: readIntegrationEnv().name,
      },
    };
  },
);

/** Catálogo completo de la empresa: activos e inactivos, del ERP y gestionados. */
export async function listCatalog() {
  return listCatalogGuarded();
}

const productModifierIdsGuarded = protectedAction(
  { resource: "products", action: "update" },
  async (
    user,
    productId: string,
  ): Promise<successResponse<{ modifierIds: string[] }>> => ({
    success: true,
    data: { modifierIds: await findProductModifierIds(user.companyId, productId) },
  }),
);

/** Ids asignados a un producto en el orden de la ficha (gestionados primero). */
export async function getProductModifierIds(productId: string) {
  return productModifierIdsGuarded(productId);
}
