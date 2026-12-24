import { soles } from "@/order/use-cases/describe-collection";
import type { CollectibleState } from "@/order/collectible";
import type {
  CollectibleOrderRow,
  CollectibleSummary,
} from "@/order/collection-schema";

export type CollectibleListState = Exclude<CollectibleState, "paid">;

export const COLLECTIBLE_FILTERS: ReadonlyArray<{
  value: "all" | CollectibleListState;
  label: string;
}> = [
  { value: "all", label: "Todos" },
  { value: "pending", label: "Pendiente" },
  { value: "partial", label: "Pago parcial" },
  { value: "overpaid", label: "Pagado de más" },
  { value: "zero_balance", label: "Por emitir comprobante" },
];

const cents = (amount: number) => Math.round(amount * 100);

/** Estado visible de una fila; «Pagado de más» lleva lo que sobra. */
export function collectibleStateLabel(
  row: Pick<CollectibleOrderRow, "state" | "total" | "paid">,
): string {
  switch (row.state) {
    case "pending":
      return "Pendiente";
    case "partial":
      return "Pago parcial";
    case "overpaid":
      return `Pagado de más: ${soles((cents(row.paid) - cents(row.total)) / 100)}`;
    case "zero_balance":
      return "Por emitir comprobante";
    case "paid":
      return "Pagado";
  }
}

/** Columna «Saldo»: S/ 0.00 por emitir comprobante y «—» pagado de más. */
export function collectibleBalanceText(
  row: Pick<CollectibleOrderRow, "state" | "balance">,
): string {
  if (row.state === "overpaid") return "—";
  if (row.state === "zero_balance") return soles(0);
  return soles(row.balance);
}

export type CollectibleRowAction =
  | { kind: "collect"; label: "Cobrar" }
  | { kind: "emit"; label: "Emitir comprobante" }
  | { kind: "none"; note: "No cobrar · avisa al administrador" };

export function collectibleRowAction(
  row: Pick<CollectibleOrderRow, "state">,
): CollectibleRowAction {
  if (row.state === "overpaid")
    return { kind: "none", note: "No cobrar · avisa al administrador" };
  if (row.state === "zero_balance")
    return { kind: "emit", label: "Emitir comprobante" };
  return { kind: "collect", label: "Cobrar" };
}

const orders = (count: number) =>
  `${count} ${count === 1 ? "pedido" : "pedidos"}`;

export type SummaryLine = Readonly<{ id: string; text: string; hint?: string }>;

/** Las tres líneas del resumen; la tercera solo si hay pagado de más. */
export function collectibleSummaryLines(
  summary: CollectibleSummary,
): SummaryLine[] {
  const lines: SummaryLine[] = [
    {
      id: "balance",
      text: `Saldo por cobrar ${soles(summary.balanceDue)} · ${orders(summary.balanceDueCount)}`,
    },
    {
      id: "abonos",
      text: `Abonos recibidos sin saldar ${soles(summary.unsettledAbonos)}`,
    },
  ];
  if (summary.overpaidCount > 0)
    lines.push({
      id: "overpaid",
      text: `Pagado de más ${soles(summary.overpaid)} · ${orders(summary.overpaidCount)}`,
      hint: "Dinero recibido de más; no se volverá venta hasta resolverse",
    });
  return lines;
}

/** Texto de «Sin pedidos» según haya o no nombre de integración configurado. */
export function emptyCollectibleText(integrationName: string | null): string {
  const name = integrationName?.trim();
  return `No hay pedidos por cobrar. Aquí aparecen los pedidos de ${
    name || "la integración externa"
  } pendientes de pago o de comprobante`;
}

export const noMatchText = (search: string) =>
  `No hay pedidos por cobrar que coincidan con «${search}»`;

/** «Actualizado a las 10:40», hora de Lima. */
export function loadedAtText(loadedAt: Date): string {
  const time = new Intl.DateTimeFormat("es-PE", {
    timeZone: "America/Lima",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(loadedAt);
  return `Actualizado a las ${time}`;
}
