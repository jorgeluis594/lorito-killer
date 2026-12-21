"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Printer } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { formatPrice } from "@/lib/utils";
import type { CollectionResult } from "@/order/collection-schema";
import { METHOD_LABELS } from "@/order/use-cases/describe-collection";
import { orderDetailHref, pendingOrdersHref, type PendingOrdersQuery } from "./links";

export type PrintReceipt = (
  orderId: string,
) => Promise<{ success: boolean; message?: string }>;

const defaultPrint: PrintReceipt = async (orderId) => {
  const { printOrderReceipt } = await import("@/printing/print-order-receipt");
  return printOrderReceipt(orderId);
};

/**
 * Resultado del cobro: «Abono registrado», «Pago confirmado» o «Comprobante
 * emitido». La acción principal siempre vuelve a la lista.
 */
export function CollectionResultView({
  result,
  total,
  methodLabel,
  listQuery,
  print = defaultPrint,
}: {
  result: CollectionResult;
  total: number;
  /** Medio elegido en esta pantalla; vacío si el resultado vino de una consulta. */
  methodLabel: string | null;
  listQuery: PendingOrdersQuery;
  print?: PrintReceipt;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [busy, setBusy] = useState(false);
  const [printStatus, setPrintStatus] = useState("");
  useEffect(() => heading.current?.focus(), []);

  const title =
    result.kind === "abono"
      ? "Abono registrado"
      : result.kind === "settled"
        ? "Pago confirmado"
        : "Comprobante emitido";
  const body =
    result.kind === "abono"
      ? `Quedan ${formatPrice(result.balance)} por cobrar. No se imprimió nada ni se emitió comprobante.`
      : result.kind === "settled"
        ? "El pago está registrado y el comprobante emitido."
        : "El comprobante está emitido. No se registró un pago nuevo.";
  const medium =
    result.kind === "abono"
      ? (METHOD_LABELS[result.method] ?? methodLabel)
      : methodLabel;

  async function reprint() {
    if (busy) return;
    setBusy(true);
    setPrintStatus("");
    try {
      const response = await print(result.orderId);
      setPrintStatus(
        response.success
          ? (response.message ?? "Comprobante enviado a impresión.")
          : "No se pudo imprimir; puedes reintentar con «Imprimir Comprobante»",
      );
    } catch {
      setPrintStatus(
        "No se pudo imprimir; puedes reintentar con «Imprimir Comprobante»",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="mx-auto flex max-w-lg flex-col gap-6 px-6 py-10 sm:py-16"
      aria-labelledby="collection-result-heading"
    >
      <div className="flex size-14 items-center justify-center rounded-xl bg-secondary text-secondary-foreground">
        <Check className="size-7" aria-hidden />
      </div>
      <div className="flex flex-col gap-2">
        <h2
          ref={heading}
          id="collection-result-heading"
          tabIndex={-1}
          className="text-2xl font-bold"
        >
          {title}
        </h2>
        <p className="text-muted-foreground">{body}</p>
      </div>
      <dl className="flex flex-col gap-3 border-y py-5">
        {result.kind === "abono" ? (
          <>
            <div className="flex justify-between gap-4">
              <dt>Monto</dt>
              <dd className="font-bold tabular-nums">
                {formatPrice(result.amount)}
              </dd>
            </div>
            {medium ? (
              <div className="flex justify-between gap-4">
                <dt>Medio de pago</dt>
                <dd>{medium}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-4">
              <dt>Saldo restante</dt>
              <dd className="font-bold tabular-nums">
                {formatPrice(result.balance)}
              </dd>
            </div>
          </>
        ) : (
          <>
            <div className="flex justify-between gap-4">
              <dt>Total del pedido</dt>
              <dd className="font-bold tabular-nums">
                {formatPrice(result.total ?? total)}
              </dd>
            </div>
            {medium ? (
              <div className="flex justify-between gap-4">
                <dt>Medio de pago</dt>
                <dd>{medium}</dd>
              </div>
            ) : null}
          </>
        )}
      </dl>
      <Button asChild className="min-h-12">
        <Link href={pendingOrdersHref(listQuery)}>
          Volver a Pedidos por cobrar
          <ArrowRight aria-hidden />
        </Link>
      </Button>
      {result.kind === "abono" ? (
        <Button asChild variant="outline" className="min-h-12">
          <Link href={orderDetailHref(result.orderId)}>Ver pedido</Link>
        </Button>
      ) : (
        <Button
          variant="outline"
          className="min-h-12"
          onClick={reprint}
          disabled={busy}
        >
          <Printer aria-hidden />
          {busy ? "Preparando…" : "Imprimir Comprobante"}
        </Button>
      )}
      {printStatus ? (
        <p role="status" className="text-sm">
          {printStatus}
        </p>
      ) : null}
    </section>
  );
}
