import { modifiersKey } from "@/modifier/modifiers-key";
import type { ManagedModifier, ModifierOptionView } from "@/modifier/types";
import type { OrderItemModifierSnapshot } from "@/order/types";

export type ProvidedSelectionErrorCode =
  | "MODIFICADOR_DESCONOCIDO"
  | "MODIFICADOR_INACTIVO"
  | "OPCION_DESCONOCIDA"
  | "OPCION_INACTIVA"
  | "OPCION_REQUERIDA"
  | "OPCION_NO_APLICA";

export type ProvidedSelection = Readonly<{
  modificadorReferencia: string;
  opcionReferencia?: string | null;
  cantidad: number;
}>;

export type ProvidedLine = Readonly<{
  /** Posición de la línea en el cuerpo de la petición (para `campo`). */
  index: number;
  selections: ReadonlyArray<ProvidedSelection>;
  /** Elecciones que esta línea ya tenía (revisión): lo inactivo se acepta solo si coincide. */
  existing?: ReadonlyArray<{ modifierId: string | null; optionId: string | null }>;
}>;

export type ProvidedSelectionError = Readonly<{
  code: ProvidedSelectionErrorCode;
  campo: string;
  valor?: string;
}>;

export type ResolvedLine = Readonly<{
  index: number;
  modifiersKey: string;
  modifiers: OrderItemModifierSnapshot[];
}>;

export type ResolveProvidedResult =
  | { success: true; lines: ResolvedLine[] }
  | { success: false; errors: ProvidedSelectionError[] };

type ResolvableModifier = Pick<
  ManagedModifier,
  "id" | "name" | "externalRef" | "active" | "options"
>;

/**
 * Resuelve por referencia las elecciones de la API contra los modificadores
 * gestionados (activos e inactivos). No valida asignación ni mínimos
 * (`api-integraciones.md §5.2`). Acumula todos los problemas con su campo.
 */
export function resolveProvidedSelections(
  lines: ReadonlyArray<ProvidedLine>,
  managed: ReadonlyArray<ResolvableModifier>,
): ResolveProvidedResult {
  const byRef = new Map(managed.map((modifier) => [modifier.externalRef, modifier]));
  const errors: ProvidedSelectionError[] = [];
  const resolved: ResolvedLine[] = [];

  for (const line of lines) {
    const hadModifier = (id: string) =>
      line.existing?.some((e) => e.modifierId === id) ?? false;
    const hadOption = (id: string) =>
      line.existing?.some((e) => e.optionId === id) ?? false;

    // Una fila por opción: la misma elección repetida suma su cantidad.
    const chosen = new Map<
      string,
      { modifier: ResolvableModifier; option: ModifierOptionView; quantity: number }
    >();

    line.selections.forEach((selection, position) => {
      const base = `lineas[${line.index}].modificadores[${position}]`;
      const fail = (
        code: ProvidedSelectionErrorCode,
        field: "modificadorReferencia" | "opcionReferencia",
        valor?: string,
      ) => errors.push({ code, campo: `${base}.${field}`, valor });

      const modifier = byRef.get(selection.modificadorReferencia);
      if (!modifier) {
        return fail(
          "MODIFICADOR_DESCONOCIDO",
          "modificadorReferencia",
          selection.modificadorReferencia,
        );
      }
      if (!modifier.active && !hadModifier(modifier.id)) {
        return fail(
          "MODIFICADOR_INACTIVO",
          "modificadorReferencia",
          selection.modificadorReferencia,
        );
      }

      const optionRef = selection.opcionReferencia ?? undefined;
      const implicit = modifier.options.find((o) => o.implicit && o.active);
      let option: ModifierOptionView | undefined;

      if (implicit) {
        if (optionRef !== undefined) {
          return fail("OPCION_NO_APLICA", "opcionReferencia", optionRef);
        }
        option = implicit;
      } else {
        if (optionRef === undefined) {
          return fail("OPCION_REQUERIDA", "opcionReferencia");
        }
        option = modifier.options.find(
          (o) => !o.implicit && o.externalRef === optionRef,
        );
        if (!option) {
          return fail("OPCION_DESCONOCIDA", "opcionReferencia", optionRef);
        }
        if (!option.active && !hadOption(option.id)) {
          return fail("OPCION_INACTIVA", "opcionReferencia", optionRef);
        }
      }

      const previous = chosen.get(option.id);
      chosen.set(option.id, {
        modifier,
        option,
        quantity: (previous?.quantity ?? 0) + selection.cantidad,
      });
    });

    const entries = [...chosen.values()];
    resolved.push({
      index: line.index,
      modifiersKey: modifiersKey(
        entries.map((e) => ({ optionId: e.option.id, quantity: e.quantity })),
      ),
      modifiers: entries.map((e, sortOrder) => ({
        modifierId: e.modifier.id,
        optionId: e.option.id,
        modifierName: e.modifier.name,
        optionName: e.option.implicit ? null : e.option.name,
        quantity: e.quantity,
        cost: e.option.cost.toNumber(),
        modifierExternalRef: e.modifier.externalRef,
        optionExternalRef: e.option.externalRef,
        sortOrder,
      })),
    });
  }

  return errors.length > 0
    ? { success: false, errors }
    : { success: true, lines: resolved };
}
