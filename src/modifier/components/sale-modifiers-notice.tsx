"use client";

import { Button } from "@/shared/components/ui/button";
import type { SaleModifiersState } from "@/modifier/use-sale-modifiers";

/**
 * Aviso que no bloquea: el catálogo de opciones no cargó. Los productos se
 * siguen agregando; los que tengan opciones obligatorias los rechaza el
 * servidor al enviar o cobrar.
 */
export default function SaleModifiersNotice({
  saleModifiers,
  className,
}: {
  saleModifiers: Pick<SaleModifiersState, "status" | "reload">;
  className?: string;
}) {
  if (saleModifiers.status !== "error") return null;
  return (
    <div
      role="status"
      className={`flex flex-wrap items-center gap-2 rounded-lg border bg-secondary px-3 py-2 text-sm ${className ?? ""}`}
    >
      <p className="min-w-0 flex-1">
        No se pudieron cargar las opciones de los productos. Si un producto
        las tiene, reintenta antes de agregarlo.
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void saleModifiers.reload()}
      >
        Reintentar
      </Button>
    </div>
  );
}
