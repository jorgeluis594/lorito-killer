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
  const loader = useRef(load);
  loader.current = load;

  const reload = useCallback(async () => {
    const mine = ++version.current;
    setState((current) =>
      current.status === "ready" ? current : { ...current, status: "loading" },
    );
    try {
      const result = await loader.current();
      if (mine !== version.current) return;
      setState((current) =>
        result.success
          ? { status: "ready", catalog: result.data }
          : { ...current, status: "error" },
      );
    } catch {
      if (mine !== version.current) return;
      setState((current) => ({ ...current, status: "error" }));
    }
  }, []);

  useEffect(() => {
    void reload();
    return () => {
      version.current += 1;
    };
  }, [reload]);

  return { ...state, reload } satisfies SaleModifiersState;
}
