"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { listSaleModifiers } from "@/modifier/sale-actions";
import {
  EMPTY_SALE_CATALOG,
  type SaleModifiersCatalog,
} from "@/modifier/use-cases/sale-selector";
import type { response } from "@/lib/types";

export type SaleModifiersState = {
  /** `loading` solo hasta la primera carga; una recarga conserva lo que ya había. */
  status: "loading" | "ready" | "error";
  catalog: SaleModifiersCatalog;
  /** Vuelve a pedir el catálogo (tras `LineRejected`, `PriceChanged` o **Reintentar**). */
  reload: () => Promise<void>;
};

type Loader = () => Promise<response<SaleModifiersCatalog>>;

/**
 * Carga una vez por pantalla los modificadores para vender (`listSaleModifiers`).
 * Las respuestas viejas se descartan si llegó una recarga después.
 */
export function useSaleModifiers(load: Loader = listSaleModifiers) {
  const [state, setState] = useState<
    Pick<SaleModifiersState, "status" | "catalog">
  >({ status: "loading", catalog: EMPTY_SALE_CATALOG });
  const version = useRef(0);

  const settle = useCallback(
    (mine: number, result: response<SaleModifiersCatalog> | null) => {
      if (mine !== version.current) return;
      setState((current) =>
        result?.success
          ? { status: "ready", catalog: result.data }
          : { ...current, status: "error" },
      );
    },
    [],
  );

  const reload = useCallback(async () => {
    const mine = ++version.current;
    // Una recarga conserva lo que ya había; solo un error vuelve a «cargando».
    setState((current) =>
      current.status === "error" ? { ...current, status: "loading" } : current,
    );
    settle(mine, await load().catch(() => null));
  }, [load, settle]);

  useEffect(() => {
    const mine = ++version.current;
    load()
      .catch(() => null)
      .then((result) => settle(mine, result));
    return () => {
      version.current += 1;
    };
  }, [load, settle]);

  return { ...state, reload } satisfies SaleModifiersState;
}
