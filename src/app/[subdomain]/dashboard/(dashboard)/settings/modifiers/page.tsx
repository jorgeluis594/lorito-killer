import { requirePermission } from "@/authorization/server";
import { readIntegrationEnv } from "@/integration/env";
import { log } from "@/lib/log";
import ModifierCatalog from "@/modifier/components/modifier-catalog";
import { listCatalogModifiers } from "@/modifier/db_repository";
import {
  toCatalogModifierDto,
  type CatalogModifierDto,
} from "@/modifier/use-cases/describe-modifier";

export const revalidate = 0;

export default async function ModifiersSettingsPage() {
  const auth = await requirePermission("products", "update");
  if (!auth.success) {
    return <p className="p-4 text-destructive">{auth.message}</p>;
  }

  let modifiers: CatalogModifierDto[] = [];
  let loadError = false;
  try {
    modifiers = (await listCatalogModifiers(auth.data.companyId)).map(
      toCatalogModifierDto,
    );
  } catch (err) {
    log.error("list_modifier_catalog_failed", {
      companyId: auth.data.companyId,
      err,
    });
    loadError = true;
  }

  return (
    <ModifierCatalog
      modifiers={modifiers}
      integrationName={readIntegrationEnv().name}
      loadError={loadError}
    />
  );
}
