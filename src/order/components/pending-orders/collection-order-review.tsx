import SaleLineModifiers from "@/modifier/components/sale-line-modifiers";
import { formatPrice } from "@/lib/utils";
import type { CollectibleOrderView } from "@/order/collection-schema";

/**
 * Líneas del pedido y su resumen. Los pedidos por cobrar son de la
 * integración: su precio lo fijó ella, así que no se muestran costos de
 * modificadores (`priceSource` «provided»).
 */
export function CollectionOrderLines({
  lines,
}: {
  lines: CollectibleOrderView["lines"];
}) {
  return (
    <ul className="divide-y border-y">
      {lines.map((line) => (
        <li key={line.id} className="flex items-start gap-3 py-4">
          <span className="w-9 shrink-0 text-sm tabular-nums">
            {line.quantity} ×
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold break-words">{line.name}</p>
            {line.description ? (
              <p className="text-sm break-words">{line.description}</p>
            ) : null}
            <SaleLineModifiers
              modifiers={line.modifiers}
              priceSource="provided"
              notes={line.notes}
            />
          </div>
          <span className="shrink-0 text-sm tabular-nums">
            {formatPrice(line.total)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** «Total del pedido», «Pagado» y, en grande, «Saldo». */
export function CollectionBalanceSummary({
  total,
  paid,
  balance,
}: {
  total: number;
  paid: number;
  balance: number;
}) {
  return (
    <dl className="flex flex-col gap-2 py-5">
      <div className="flex items-center justify-between gap-4 text-sm">
        <dt>Total del pedido</dt>
        <dd className="tabular-nums">{formatPrice(total)}</dd>
      </div>
      <div className="flex items-center justify-between gap-4 text-sm">
        <dt>Pagado</dt>
        <dd className="tabular-nums">{formatPrice(paid)}</dd>
      </div>
      <div className="flex items-center justify-between gap-4">
        <dt className="font-semibold">Saldo</dt>
        <dd>
          <strong className="text-2xl tabular-nums">
            {formatPrice(balance)}
          </strong>
        </dd>
      </div>
    </dl>
  );
}
