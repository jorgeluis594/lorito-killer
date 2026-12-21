import { negativePriceRisk } from "@/modifier/use-cases/negative-price-risk";
import type { CatalogModifierDto } from "@/modifier/use-cases/describe-modifier";

export type AssignedRow = Readonly<{
  modifier: CatalogModifierDto;
  /** Gestionado por la integración: va primero, con candado y sin quitar ni mover. */
  locked: boolean;
}>;

const normalize = (name: string) => name.trim().toLocaleLowerCase("es");

/**
 * Filas de la sección, en el orden de la ficha: primero las gestionadas (en el
 * orden que mandan los ids recibidos) y después las del ERP. Ignora ids que ya
 * no están en el catálogo.
 */
export function buildAssignedRows(
  ids: ReadonlyArray<string>,
  catalog: ReadonlyArray<CatalogModifierDto>,
): AssignedRow[] {
  const byId = new Map(catalog.map((modifier) => [modifier.id, modifier]));
  const rows = ids
    .map((id) => byId.get(id))
    .filter((modifier): modifier is CatalogModifierDto => Boolean(modifier))
    .map((modifier) => ({ modifier, locked: modifier.managed }));
  return [
    ...rows.filter((row) => row.locked),
    ...rows.filter((row) => !row.locked),
  ];
}

export type PickerCandidate = Readonly<{
  modifier: CatalogModifierDto;
  /** Nombre ya usado por otro modificador del producto: no se agrega. */
  duplicateOf: string | null;
}>;

/**
 * Lo que el buscador ofrece: modificadores activos del ERP que el producto
 * todavía no tiene, filtrados por texto. Los que repiten el nombre de uno
 * asignado (gestionado incluido) salen marcados con su aviso.
 */
export function pickerCandidates(
  catalog: ReadonlyArray<CatalogModifierDto>,
  assignedIds: ReadonlyArray<string>,
  query = "",
): PickerCandidate[] {
  const assigned = new Set(assignedIds);
  const assignedNames = new Set(
    catalog
      .filter((modifier) => assigned.has(modifier.id))
      .map((modifier) => normalize(modifier.name)),
  );
  const text = normalize(query);

  return catalog
    .filter(
      (modifier) =>
        modifier.active &&
        !modifier.managed &&
        !assigned.has(modifier.id) &&
        (!text || normalize(modifier.name).includes(text)),
    )
    .map((modifier) => ({
      modifier,
      duplicateOf: assignedNames.has(normalize(modifier.name))
        ? `Este producto ya tiene un modificador llamado «${modifier.name}». Cambia el nombre de uno de los dos`
        : null,
    }))
    .sort((a, b) => a.modifier.name.localeCompare(b.modifier.name, "es"));
}

/** Agrega los marcados al final de la lista, sin repetir ni pasar sobre los gestionados. */
export function appendModifiers(
  ids: ReadonlyArray<string>,
  added: ReadonlyArray<string>,
): string[] {
  return [...ids, ...added.filter((id) => !ids.includes(id))];
}

export const removeModifier = (ids: ReadonlyArray<string>, id: string) =>
  ids.filter((current) => current !== id);

/**
 * Sube o baja una asignación del ERP entre las del ERP; las gestionadas no se
 * mueven ni se cruzan.
 */
export function moveAssignment(
  ids: ReadonlyArray<string>,
  catalog: ReadonlyArray<CatalogModifierDto>,
  id: string,
  direction: -1 | 1,
): string[] {
  const rows = buildAssignedRows(ids, catalog);
  const erp = rows.filter((row) => !row.locked).map((row) => row.modifier.id);
  const index = erp.indexOf(id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= erp.length) return [...ids];
  [erp[index], erp[target]] = [erp[target], erp[index]];
  return [
    ...rows.filter((row) => row.locked).map((row) => row.modifier.id),
    ...erp,
  ];
}

/** Aviso de la ficha: los costos negativos que el producto puede recibir lo dejarían bajo cero. */
export function productNegativePriceRisk(
  price: number,
  rows: ReadonlyArray<AssignedRow>,
): boolean {
  if (!Number.isFinite(price)) return false;
  return negativePriceRisk(
    price,
    rows.map(({ modifier }) => ({
      active: modifier.active,
      maxSelect: modifier.kind === "single" ? 1 : modifier.maxSelect,
      options:
        modifier.kind === "single"
          ? [{ active: true, cost: modifier.cost ?? 0 }]
          : modifier.options,
    })),
  );
}

export type RowFlags = Readonly<Record<string, string>>;

/**
 * Marcas por fila tras rechazar el guardado: `ModifierUnavailable` marca cada
 * id; `DuplicateModifierName` marca las filas implicadas con el aviso.
 */
export function flagsFromRejection(rejection: {
  type?: string;
  modifierIds?: string[];
  message: string;
}): RowFlags {
  if (
    (rejection.type !== "ModifierUnavailable" &&
      rejection.type !== "DuplicateModifierName") ||
    !rejection.modifierIds
  ) {
    return {};
  }
  return Object.fromEntries(
    rejection.modifierIds.map((id) => [id, rejection.message]),
  );
}

/**
 * Filas cuyo nombre repite el de otra del producto (gestionada o no): la
 * sincronización de la API puede dejarlas así. Se marcan con el aviso.
 */
export function duplicateNameFlags(rows: ReadonlyArray<AssignedRow>): RowFlags {
  const byName = new Map<string, AssignedRow[]>();
  for (const row of rows) {
    const key = normalize(row.modifier.name);
    byName.set(key, [...(byName.get(key) ?? []), row]);
  }
  const flags: Record<string, string> = {};
  for (const group of byName.values()) {
    if (group.length < 2) continue;
    for (const row of group) {
      flags[row.modifier.id] =
        `Este producto ya tiene un modificador llamado «${row.modifier.name}». Cambia el nombre de uno de los dos`;
    }
  }
  return flags;
}
