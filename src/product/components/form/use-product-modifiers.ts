"use client";

import { useCallback, useEffect, useState } from "react";
import { getProductModifierIds, listCatalog } from "@/modifier/actions";
import type { CatalogModifierDto } from "@/modifier/use-cases/describe-modifier";
import {
  flagsFromRejection,
  type RowFlags,
} from "@/product/use-cases/product-modifier-rows";

export type ProductModifiersState = Readonly<{
  status: "loading" | "ready" | "error";
  catalog: CatalogModifierDto[];
  integrationName: string | null;
  /** Asignaciones en el orden de la ficha: gestionadas primero. */
  ids: string[];
  /** Marcas por fila tras un guardado rechazado. */
  flags: RowFlags;
  /** Las asignaciones cambiaron respecto de lo que se cargó. */
  dirty: boolean;
  setIds: (ids: string[]) => void;
  reload: () => void;
  /** Marca las filas de un rechazo `ModifierUnavailable` o `DuplicateModifierName`. */
  applyRejection: (rejection: {
    type?: string;
    modifierIds?: string[];
    message: string;
  }) => boolean;
  /** Lo que se envía al guardar; `undefined` = no tocar las asignaciones. */
  idsForSave: () => string[] | undefined;
}>;

/**
 * Carga el catálogo y las asignaciones de la ficha mientras el panel está
 * abierto. Si no cambian, el guardado no las envía.
 */
export function useProductModifiers(
  productId: string | undefined,
  enabled: boolean,
): ProductModifiersState {
  const [loaded, setLoaded] = useState<{
    key: string;
    ok: boolean;
    catalog: CatalogModifierDto[];
    integrationName: string | null;
  } | null>(null);
  const [ids, setIdsState] = useState<string[]>([]);
  const [initial, setInitial] = useState<string[]>([]);
  const [flags, setFlags] = useState<RowFlags>({});
  const [attempt, setAttempt] = useState(0);

  // Cada apertura, producto o reintento es una carga nueva; hasta que responde, «loading».
  const key = `${productId ?? "new"}:${attempt}`;

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    Promise.all([
      listCatalog(),
      productId
        ? getProductModifierIds(productId)
        : Promise.resolve({
            success: true as const,
            data: { modifierIds: [] as string[] },
          }),
    ])
      .then(([catalogResponse, idsResponse]) => {
        if (cancelled) return;
        if (!catalogResponse.success || !idsResponse.success) {
          setLoaded({ key, ok: false, catalog: [], integrationName: null });
          return;
        }
        setIdsState(idsResponse.data.modifierIds);
        setInitial(idsResponse.data.modifierIds);
        setFlags({});
        setLoaded({
          key,
          ok: true,
          catalog: catalogResponse.data.modifiers,
          integrationName: catalogResponse.data.integrationName,
        });
      })
      .catch(() => {
        if (!cancelled)
          setLoaded({ key, ok: false, catalog: [], integrationName: null });
      });
    return () => {
      cancelled = true;
      // Cerrar el panel o reintentar descarta lo cargado: la próxima apertura parte de cero.
      setLoaded(null);
    };
  }, [enabled, productId, key]);

  const current = enabled && loaded?.key === key ? loaded : null;
  const status: ProductModifiersState["status"] = !current
    ? "loading"
    : current.ok
      ? "ready"
      : "error";
  const catalog = current?.catalog ?? [];
  const integrationName = current?.integrationName ?? null;

  const setIds = useCallback((next: string[]) => {
    setIdsState(next);
    // Quitar o reordenar resuelve las marcas viejas de las filas que siguen.
    setFlags((current) =>
      Object.fromEntries(
        Object.entries(current).filter(([id]) => next.includes(id)),
      ),
    );
  }, []);

  const dirty =
    status === "ready" && JSON.stringify(ids) !== JSON.stringify(initial);

  return {
    status,
    catalog,
    integrationName,
    ids,
    flags,
    dirty,
    setIds,
    reload: () => setAttempt((count) => count + 1),
    applyRejection: (rejection) => {
      const next = flagsFromRejection(rejection);
      setFlags(next);
      return Object.keys(next).length > 0;
    },
    idsForSave: () => (status === "ready" && dirty ? ids : undefined),
  };
}
