import { collectibleSummaryLines } from "@/order/use-cases/describe-collectible-list";
import type { CollectibleSummary } from "@/order/collection-schema";
import { cn } from "@/lib/utils";

/** Cuánto falta cobrar y cuánto entró que todavía no es venta; no suma filas. */
export function PendingOrdersSummary({
  summary,
}: {
  summary: CollectibleSummary;
}) {
  const lines = collectibleSummaryLines(summary);
  return (
    <section
      aria-label="Resumen de pedidos por cobrar"
      className="flex flex-col gap-3 rounded-lg border bg-card p-5"
    >
      {lines.map((line, index) => (
        <div
          key={line.id}
          className={cn(
            "flex flex-col gap-0.5",
            line.id === "overpaid" && "border-t pt-3",
          )}
        >
          <p
            className={cn(
              "tabular-nums",
              index === 0 ? "text-xl font-bold" : "text-sm font-semibold",
              line.id === "overpaid" && "text-destructive",
            )}
          >
            {line.text.replace(/S\/ /g, "S/\u00a0")}
          </p>
          {line.hint ? (
            <p className="text-xs text-muted-foreground">{line.hint}</p>
          ) : null}
        </div>
      ))}
    </section>
  );
}

export function PendingOrdersSummarySkeleton() {
  return (
    <div
      aria-hidden
      className="flex flex-col gap-3 rounded-lg border bg-card p-5"
    >
      <div className="h-7 w-72 max-w-full animate-pulse rounded-md bg-muted" />
      <div className="h-5 w-56 max-w-full animate-pulse rounded-md bg-muted" />
    </div>
  );
}
