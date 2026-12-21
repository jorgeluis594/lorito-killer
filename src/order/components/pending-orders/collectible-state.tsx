import {
  CircleDollarSign,
  Clock,
  ReceiptText,
  TriangleAlert,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { collectibleStateLabel } from "@/order/use-cases/describe-collectible-list";
import type { CollectibleOrderRow } from "@/order/collection-schema";

const ICONS = {
  pending: Clock,
  partial: CircleDollarSign,
  overpaid: TriangleAlert,
  zero_balance: ReceiptText,
  paid: ReceiptText,
} as const;

/** Estado de pago con texto e ícono; nunca solo color. */
export function CollectibleStateBadge({
  row,
  className,
}: {
  row: Pick<CollectibleOrderRow, "state" | "total" | "paid">;
  className?: string;
}) {
  const Icon = ICONS[row.state];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-sm font-semibold",
        row.state === "overpaid" ? "text-destructive" : "text-foreground",
        className,
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      {collectibleStateLabel(row)}
    </span>
  );
}
