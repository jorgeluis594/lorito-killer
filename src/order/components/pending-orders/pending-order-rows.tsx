import Link from "next/link";
import { Button } from "@/shared/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/components/ui/table";
import { formatPrice, localizeOnlyDate } from "@/lib/utils";
import type { CollectibleOrderRow } from "@/order/collection-schema";
import {
  collectibleBalanceText,
  collectibleRowAction,
} from "@/order/use-cases/describe-collectible-list";
import { CollectibleStateBadge } from "./collectible-state";
import {
  collectHref,
  orderDetailHref,
  type PendingOrdersQuery,
} from "./links";

const NO_SELLER = "Sin vendedor asignado";
const NO_CUSTOMER = "Sin cliente";

function RowAction({
  row,
  query,
}: {
  row: CollectibleOrderRow;
  query: PendingOrdersQuery;
}) {
  const action = collectibleRowAction(row);
  if (action.kind === "none")
    return (
      <span className="text-sm text-muted-foreground">{action.note}</span>
    );
  return (
    <Button asChild variant={action.kind === "emit" ? "outline" : "default"}>
      <Link href={collectHref(row.id, "list", query)}>{action.label}</Link>
    </Button>
  );
}

function ReferenceLink({ row }: { row: CollectibleOrderRow }) {
  const reference = row.externalRef ?? "Pedido sin referencia";
  return (
    <Link
      href={orderDetailHref(row.id)}
      className="font-semibold text-primary underline-offset-4 hover:underline [overflow-wrap:anywhere]"
    >
      {reference}
      <span className="sr-only"> · ver detalle del pedido</span>
    </Link>
  );
}

/** Escritorio: una fila por pedido; tocar el resto de la fila abre el detalle. */
export function PendingOrdersTable({
  rows,
  query,
  onOpen,
}: {
  rows: ReadonlyArray<CollectibleOrderRow>;
  query: PendingOrdersQuery;
  onOpen?: (orderId: string) => void;
}) {
  return (
    <div className="hidden overflow-x-auto rounded-lg border bg-card md:block">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Pedido</TableHead>
            <TableHead>Cliente</TableHead>
            <TableHead>Vendedor</TableHead>
            <TableHead>Creado</TableHead>
            <TableHead className="text-right">Total</TableHead>
            <TableHead className="text-right">Pagado</TableHead>
            <TableHead className="text-right">Saldo</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead>
              <span className="sr-only">Acción</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.id}
              className="cursor-pointer"
              onClick={() => onOpen?.(row.id)}
            >
              <TableCell className="whitespace-nowrap">
                <span onClick={(event) => event.stopPropagation()}>
                  <ReferenceLink row={row} />
                </span>
              </TableCell>
              <TableCell>{row.customerName ?? NO_CUSTOMER}</TableCell>
              <TableCell>{row.sellerName ?? NO_SELLER}</TableCell>
              <TableCell className="whitespace-nowrap">
                {localizeOnlyDate(row.createdAt)}
              </TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">
                {formatPrice(row.total)}
              </TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">
                {formatPrice(row.paid)}
              </TableCell>
              <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">
                {collectibleBalanceText(row)}
              </TableCell>
              <TableCell>
                <CollectibleStateBadge row={row} />
              </TableCell>
              <TableCell onClick={(event) => event.stopPropagation()}>
                <RowAction row={row} query={query} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** Celular: una tarjeta por pedido con referencia, cliente, saldo, estado y acción. */
export function PendingOrderCards({
  rows,
  query,
}: {
  rows: ReadonlyArray<CollectibleOrderRow>;
  query: PendingOrdersQuery;
}) {
  return (
    <ul className="flex flex-col gap-3 md:hidden">
      {rows.map((row) => (
        <li
          key={row.id}
          className="flex flex-col gap-3 rounded-lg border bg-card p-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <ReferenceLink row={row} />
              <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                {row.customerName ?? NO_CUSTOMER}
              </p>
              <p className="text-xs text-muted-foreground">
                {row.sellerName ?? NO_SELLER} · {localizeOnlyDate(row.createdAt)}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-xs text-muted-foreground">Saldo</p>
              <p className="text-lg font-bold tabular-nums">
                {collectibleBalanceText(row)}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CollectibleStateBadge row={row} />
            <RowAction row={row} query={query} />
          </div>
        </li>
      ))}
    </ul>
  );
}
