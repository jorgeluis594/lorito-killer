"use client";

import { useMemo } from "react";
import ModifierSelector, {
  type MergePreview,
  type SaleProductRef,
  type SelectorConfirm,
  type SelectorInitial,
} from "@/modifier/components/modifier-selector";
import type { SaleModifiersState } from "@/modifier/use-sale-modifiers";
import { modifiersForProduct } from "@/modifier/use-cases/sale-selector";

export type SelectorTarget<Meta = undefined> = {
  product: SaleProductRef;
  /** Con valor, edita esa línea (**Actualizar línea**). */
  initial: SelectorInitial | null;
  /** Lo que la pantalla necesita al confirmar (el producto completo, la línea que se edita…). */
  meta: Meta;
};

/**
 * Selector de una pantalla de venta: toma el catálogo cargado por
 * `useSaleModifiers` y abre `ModifierSelector` para el producto elegido.
 */
export default function SaleSelectorHost<Meta = undefined>({
  target,
  saleModifiers,
  showNotes,
  previewMerge,
  onConfirm,
  onClose,
}: {
  target: SelectorTarget<Meta> | null;
  saleModifiers: SaleModifiersState;
  showNotes: boolean;
  previewMerge?: (
    target: SelectorTarget<Meta>,
    candidate: { modifiersKey: string; quantity: number; notes: string },
  ) => MergePreview;
  onConfirm: (target: SelectorTarget<Meta>, result: SelectorConfirm) => void;
  onClose: () => void;
}) {
  const modifiers = useMemo(
    () =>
      target
        ? modifiersForProduct(saleModifiers.catalog, target.product.id)
        : [],
    [saleModifiers.catalog, target],
  );

  return (
    <ModifierSelector
      open={target !== null}
      product={target?.product ?? null}
      status={saleModifiers.status}
      modifiers={modifiers}
      initial={target?.initial ?? null}
      showNotes={showNotes}
      previewMerge={
        target && previewMerge
          ? (candidate) => previewMerge(target, candidate)
          : undefined
      }
      onConfirm={(result) => target && onConfirm(target, result)}
      onCancel={onClose}
      onRetry={() => void saleModifiers.reload()}
    />
  );
}
