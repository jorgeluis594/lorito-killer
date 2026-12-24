"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { cn, formatPrice, shortLocalizeDate } from "@/lib/utils";
import type { ErrorResponse, successResponse } from "@/lib/types";
import {
  PAYMENT_LABELS,
  PaymentMethodFields,
  ReceiptFields,
  paymentNeeds,
  usePaymentMethodForm,
  useReceiptForm,
  type DocumentType,
  type LookupDocument,
} from "@/order/components/payment-method-fields";
import type {
  CollectionResponse,
  CollectionResult,
  CollectibleOrderView,
  VerifyCollectionResponse,
} from "@/order/collection-schema";
import {
  CLOSED_SHIFT_ABONOS_NOTICE,
  OFFLINE_MESSAGE,
  UNCERTAIN_COLLECT_MESSAGE,
  UNCERTAIN_EMIT_MESSAGE,
  checkCollectionAmount,
  collectionFooter,
  collectionModeNote,
  describeCollectionFailure,
  isUnknownOutcome,
  attemptAfter,
  attemptFor,
  type Attempt,
  type AttemptKind,
  type CollectionFeedback,
} from "@/order/use-cases/describe-collection";
import {
  CollectionBalanceSummary,
  CollectionOrderLines,
} from "./collection-order-review";
import { CollectionResultView, type PrintReceipt } from "./collection-result";
import styles from "./collection-screen.module.css";
import {
  orderDetailHref,
  pendingOrdersHref,
  type CollectOrigin,
  type PendingOrdersQuery,
} from "./links";

export type CollectionActions = {
  load: (
    orderId: string,
  ) => Promise<successResponse<CollectibleOrderView> | ErrorResponse>;
  confirm: (input: unknown) => Promise<CollectionResponse | ErrorResponse>;
  verify: (input: unknown) => Promise<VerifyCollectionResponse | ErrorResponse>;
  lookupCustomer: LookupDocument;
  print?: PrintReceipt;
};

const orderTitle = (
  view: Pick<CollectibleOrderView, "externalRef" | "createdAt">,
) =>
  view.externalRef
    ? `Pedido ${view.externalRef}`
    : `Pedido del ${shortLocalizeDate(view.createdAt)}`;

const newId = () => globalThis.crypto.randomUUID();

/** Datos del cliente del pedido, precargados en «Comprobante». */
function customerPrefill(view: CollectibleOrderView) {
  const customer = view.customer;
  if (!customer) return undefined;
  const type = customer.documentType;
  return {
    documentType: (type === "RUC" || type === "CARNET_EXTRANJERIA"
      ? type
      : "DNI") as "DNI" | "RUC" | "CARNET_EXTRANJERIA",
    documentNumber: customer.documentNumber ?? "",
    legalName: customer.name ?? "",
    address: customer.address ?? "",
  };
}

/**
 * Pantalla de cobro de un pedido por cobrar: abono, pago que salda o
 * emisión del comprobante. Las reglas viven en el servidor; aquí solo se
 * escribe, se envía con un `collectionId` por intento y se muestra el
 * resultado o el motivo del rechazo.
 */
export function CollectionScreen({
  initialView,
  origin,
  listQuery,
  documents,
  cashShift,
  canCollectCash,
  canAdjustStock,
  actions,
  initialAmount,
  initialUncertain = null,
}: {
  initialView: CollectibleOrderView;
  origin: CollectOrigin;
  listQuery: PendingOrdersQuery;
  documents: ReadonlyArray<DocumentType>;
  cashShift: { id: string; name: string } | null;
  canCollectCash: boolean;
  canAdjustStock: boolean;
  actions: CollectionActions;
  /** Monto escrito al abrir; por omisión el saldo. Lo usan las stories y las pruebas. */
  initialAmount?: string;
  /** Intento sin respuesta con el que se abre la pantalla (stories y pruebas). */
  initialUncertain?: Attempt | null;
}) {
  const [view, setView] = useState(initialView);
  const [step, setStep] = useState<"review" | "payment">("review");
  const [amountText, setAmountText] = useState(
    initialAmount ??
      (initialView.state === "zero_balance"
        ? ""
        : initialView.balance.toFixed(2)),
  );
  const prefill = customerPrefill(initialView);
  const receiptForm = useReceiptForm(
    { documentType: "ticket", customer: prefill },
    actions.lookupCustomer,
  );
  const paymentForm = usePaymentMethodForm();
  const { method } = paymentForm;
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [uncertain, setUncertain] = useState<Attempt | null>(initialUncertain);
  const [feedback, setFeedback] = useState<CollectionFeedback | null>(null);
  const [message, setMessage] = useState("");
  const [amountError, setAmountError] = useState("");
  const [touched, setTouched] = useState(false);
  const [result, setResult] = useState<{
    value: CollectionResult;
    methodLabel: string | null;
  } | null>(null);
  const attempt = useRef<Attempt | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const paymentHeading = useRef<HTMLHeadingElement>(null);

  const check = checkCollectionAmount(view, amountText);
  const mode = view.state === "overpaid" ? null : check.mode;
  const shownAmountError = amountError || (touched ? check.error ?? "" : "");
  const emit = mode === "emit";
  const twoStep = !emit;
  const zeroTotal = view.total === 0;
  const amount = check.amount ?? 0;
  const { needsCash, needsWallet } = paymentNeeds(
    paymentForm,
    amount,
    canCollectCash,
  );
  const canSubmit =
    !busy && !uncertain && !!cashShift && mode !== null && (emit || !!method);
  const footer = collectionFooter({
    mode,
    methodLabel: method ? PAYMENT_LABELS[method] : null,
    amount: check.amount,
    balance: view.balance,
    total: view.total,
  });

  // Un pedido que pasa de «Por emitir comprobante» a tener saldo vuelve a pedir el monto.
  const previousState = useRef(view.state);
  useEffect(() => {
    if (
      previousState.current === "zero_balance" &&
      view.state !== "zero_balance"
    )
      setAmountText(view.balance.toFixed(2));
    previousState.current = view.state;
  }, [view.state, view.balance]);

  useEffect(() => {
    if (step === "review") reviewHeading.current?.focus();
    else paymentHeading.current?.focus();
  }, [step]);

  async function reload() {
    try {
      const response = await actions.load(view.id);
      if (response.success) setView(response.data);
      else
        setFeedback((current) =>
          current ? { ...current, gone: true } : current,
        );
    } catch {
      // Se conserva lo que había: el próximo intento volverá a decidir en el servidor.
    }
  }

  function finish(value: CollectionResult) {
    attempt.current = null;
    setUncertain(null);
    setFeedback(null);
    setMessage("");
    setResult({ value, methodLabel: method ? PAYMENT_LABELS[method] : null });
  }

  async function submit() {
    if (busyRef.current || !canSubmit || !mode) return;
    if (check.error) {
      setAmountError(check.error);
      amountRef.current?.focus();
      return;
    }
    if (mode !== "abono" && !receiptForm.validateReceipt(formRef)) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setMessage(OFFLINE_MESSAGE);
      return;
    }
    const kind: AttemptKind = emit ? "emit" : "collect";
    // Un reenvío del mismo intento reutiliza su `collectionId`; un rechazo definitivo lo renueva.
    const current = (attempt.current = attemptFor(
      attempt.current,
      kind,
      newId,
    ));

    busyRef.current = true;
    setBusy(true);
    setMessage("");
    setFeedback(null);
    setAmountError("");
    try {
      const response = await actions.confirm({
        collectionId: current.collectionId,
        orderId: view.id,
        expectedTotal: view.total,
        expectedBalance: view.balance,
        cashShiftId: cashShift!.id,
        amount: emit ? 0 : amount,
        ...(emit
          ? {}
          : {
              method,
              ...(needsCash && paymentForm.cashReceived !== ""
                ? { cashReceived: Number(paymentForm.cashReceived) }
                : {}),
              ...(method === "combine"
                ? {
                    contributions: Object.fromEntries(
                      Object.entries(paymentForm.contributions).map(
                        ([key, value]) => [key, Number(value)],
                      ),
                    ),
                  }
                : {}),
              ...(needsWallet ? { wallet: paymentForm.wallet } : {}),
            }),
        ...(mode === "abono" ? {} : { receipt: receiptForm.receiptValue() }),
      });
      attempt.current = attemptAfter(current, response);
      if (response.success) {
        finish(response.data);
      } else if (isUnknownOutcome(response)) {
        // Sin `reason` no sabemos qué pasó: se bloquea hasta consultar.
        setUncertain(current);
        setMessage(emit ? UNCERTAIN_EMIT_MESSAGE : UNCERTAIN_COLLECT_MESSAGE);
      } else {
        const failure = response as Extract<
          CollectionResponse,
          { success: false }
        >;
        const next = describeCollectionFailure(failure, {
          kind,
          attemptedAmount: amount,
          viewBalance: view.balance,
          canAdjustStock,
        });
        setFeedback(next);
        if (next.amountError) setAmountError(next.amountError);
        if (next.reload) await reload();
      }
    } catch {
      setUncertain(current);
      setMessage(emit ? UNCERTAIN_EMIT_MESSAGE : UNCERTAIN_COLLECT_MESSAGE);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function consult() {
    if (!uncertain || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const response = await actions.verify({
        orderId: view.id,
        collectionId: uncertain.collectionId,
        kind: uncertain.kind,
      });
      if (!response.success) {
        setMessage(response.message);
      } else if (response.data.registered) {
        finish(response.data.result);
      } else {
        setView(response.data.order);
        setUncertain(null);
        setMessage(
          uncertain.kind === "emit"
            ? "El comprobante no se emitió. Puedes volver a emitir"
            : "El pago no se registró. Puedes volver a cobrar",
        );
      }
    } catch {
      setMessage(
        "No se pudo consultar el estado. Comprueba la conexión y vuelve a consultar",
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const backToList = pendingOrdersHref(listQuery);
  const header = (
    <header className="border-b bg-card">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3 sm:px-6">
        <Button asChild variant="ghost" size="icon">
          <Link
            href={
              result || origin === "list"
                ? backToList
                : `/dashboard/orders/${view.id}`
            }
            aria-label={
              result || origin === "list"
                ? "Volver a Pedidos por cobrar"
                : "Volver al pedido"
            }
          >
            <ArrowLeft aria-hidden />
          </Link>
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-bold [overflow-wrap:anywhere]">
            {orderTitle(view)}
          </h1>
          <p className="text-sm text-muted-foreground">
            {result && result.value.kind !== "abono"
              ? "Pedido pagado"
              : "Cobro del pedido"}
          </p>
        </div>
      </div>
    </header>
  );

  if (result)
    return (
      <main className="min-h-[calc(100dvh-3.5rem)]">
        {header}
        <CollectionResultView
          result={result.value}
          total={view.total}
          methodLabel={result.methodLabel}
          listQuery={listQuery}
          print={actions.print}
        />
      </main>
    );

  if (view.state === "overpaid" || feedback?.gone)
    return (
      <main className="min-h-[calc(100dvh-3.5rem)]">
        {header}
        <section className="mx-auto flex max-w-lg flex-col gap-4 px-6 py-10">
          <h2 className="text-xl font-bold">
            {feedback?.gone
              ? "Este pedido no está por cobrar"
              : `Pagado de más: ${formatPrice(Math.abs(view.balance))}`}
          </h2>
          <p role="alert">
            {feedback?.gone
              ? feedback.message
              : "La revisión dejó el total por debajo de lo pagado. No entregues dinero desde la caja: la devolución todavía no se registra en el ERP. Avisa al administrador"}
          </p>
          <Button asChild variant="outline" className="min-h-11 self-start">
            <Link href={backToList}>Volver a Pedidos por cobrar</Link>
          </Button>
        </section>
      </main>
    );

  const note = collectionModeNote(mode);
  const showReceipt = mode === "settle" || mode === "emit";

  return (
    <main className="min-h-[calc(100dvh-3.5rem)]">
      {header}
      <div className="mx-auto grid max-w-6xl items-start gap-0 md:grid-cols-[minmax(0,1fr)_minmax(360px,1fr)] md:gap-8 md:px-6 md:py-8 lg:gap-12">
        <section
          aria-labelledby="review-heading"
          className={cn(
            "px-4 py-6 sm:px-6 md:block md:p-0",
            twoStep && step === "payment" && "hidden",
          )}
        >
          <div className="mb-5 flex items-center justify-between">
            <h2
              ref={reviewHeading}
              id="review-heading"
              tabIndex={-1}
              className="text-lg font-bold"
            >
              Revisar pedido
            </h2>
            <span className="text-sm text-muted-foreground">
              Saldo pendiente
            </span>
          </div>
          <CollectionOrderLines lines={view.lines} />
          <CollectionBalanceSummary
            total={view.total}
            paid={view.paid}
            balance={view.balance}
          />
          {twoStep ? (
            <Button
              type="button"
              className="mt-2 min-h-12 w-full md:hidden"
              onClick={() => setStep("payment")}
            >
              Continuar al pago
              <ArrowRight aria-hidden />
            </Button>
          ) : null}
        </section>

        <form
          ref={formRef}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          className={cn(
            styles.form,
            "min-w-0 md:block",
            twoStep && step === "review" && "hidden",
          )}
        >
          <div className="flex flex-col gap-7 bg-card px-4 py-6 sm:px-6 md:rounded-t-xl md:border md:border-b-0">
            <div className="flex items-center justify-between gap-3">
              <h2
                ref={paymentHeading}
                tabIndex={-1}
                className="text-lg font-bold"
              >
                {emit ? "Emitir comprobante" : "Pago"}
              </h2>
              {twoStep ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="min-h-11 md:hidden"
                  onClick={() => setStep("review")}
                >
                  Ver pedido
                </Button>
              ) : null}
            </div>

            {view.hasClosedShiftAbonos && !emit ? (
              <p role="note" className="rounded-lg border bg-muted p-3 text-sm">
                {CLOSED_SHIFT_ABONOS_NOTICE}
              </p>
            ) : null}

            {!emit ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor="collect-amount">Monto a cobrar · S/</Label>
                <Input
                  ref={amountRef}
                  id="collect-amount"
                  inputMode="decimal"
                  autoComplete="off"
                  value={amountText}
                  disabled={busy}
                  onChange={(event) => {
                    setAmountText(event.target.value);
                    setAmountError("");
                    setTouched(true);
                  }}
                  aria-invalid={!!shownAmountError}
                  aria-describedby={[
                    shownAmountError ? "collect-amount-error" : "",
                    "collect-mode-note",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                />
                {shownAmountError ? (
                  <p
                    id="collect-amount-error"
                    role="alert"
                    className="text-sm text-destructive"
                  >
                    {shownAmountError}
                  </p>
                ) : null}
                <p
                  id="collect-mode-note"
                  role="status"
                  aria-live="polite"
                  className="min-h-5 text-sm text-muted-foreground"
                >
                  {note}
                </p>
                {feedback && feedback.useBalance !== undefined ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="self-start"
                    onClick={() => {
                      setAmountText((feedback.useBalance ?? 0).toFixed(2));
                      setAmountError("");
                      setFeedback({ ...feedback, useBalance: undefined });
                    }}
                  >
                    Usar el saldo {formatPrice(feedback.useBalance)}
                  </Button>
                ) : null}
              </div>
            ) : null}

            {!emit ? (
              <PaymentMethodFields
                form={paymentForm}
                amount={amount}
                canCollectCash={canCollectCash}
                disabled={busy || !!uncertain}
                onMethodChange={paymentForm.setMethod}
              />
            ) : null}

            {showReceipt ? (
              <ReceiptFields
                form={receiptForm}
                documents={documents}
                disabled={busy || !!uncertain}
                disabledDocuments={
                  zeroTotal ? documents.filter((d) => d !== "ticket") : []
                }
                disabledNote="Un comprobante electrónico no puede ser de S/ 0.00"
              />
            ) : (
              <p className="flex min-h-12 items-center rounded-lg border px-3 text-sm text-muted-foreground">
                Comprobante: se emite con el pago que salda el pedido
              </p>
            )}

            <p className="text-sm text-muted-foreground">
              {view.seller?.name
                ? `Vendedor: ${view.seller.name}`
                : "Sin vendedor asignado"}
            </p>

            {!cashShift ? (
              <p role="status" className="text-sm">
                Abre la caja para cobrar.{" "}
                <Link href="/dashboard/cash_shifts" className="underline">
                  Ir a Caja chica
                </Link>
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Caja receptora · {cashShift.name}
              </p>
            )}
          </div>

          <footer
            className={cn(
              styles.footer,
              "sticky bottom-0 flex flex-col gap-3 border-t bg-card px-4 py-4 pb-[max(16px,env(safe-area-inset-bottom))] sm:px-6 md:rounded-b-xl md:border",
            )}
          >
            {message || feedback || uncertain ? (
              <div
                role="alert"
                className="flex max-h-48 flex-col items-start gap-3 overflow-y-auto rounded-lg border border-destructive/40 p-3"
              >
                {feedback ? (
                  <p className="text-sm text-destructive">{feedback.message}</p>
                ) : null}
                {uncertain ? (
                  <p className="text-sm text-destructive">
                    {uncertain.kind === "emit"
                      ? UNCERTAIN_EMIT_MESSAGE
                      : UNCERTAIN_COLLECT_MESSAGE}
                  </p>
                ) : null}
                {message &&
                message !== UNCERTAIN_EMIT_MESSAGE &&
                message !== UNCERTAIN_COLLECT_MESSAGE ? (
                  <p className="text-sm text-destructive">{message}</p>
                ) : null}
                {feedback?.openCashShiftLink ? (
                  <Link
                    href="/dashboard/cash_shifts"
                    className="text-sm underline"
                  >
                    Ir a Caja chica
                  </Link>
                ) : null}
                {feedback?.stockLink ? (
                  <Link
                    href="/dashboard/stock_adjustments"
                    className="text-sm underline"
                  >
                    Ir a Movimientos de stock
                  </Link>
                ) : null}
                {feedback?.documentId ? (
                  <Link
                    href={orderDetailHref(view.id)}
                    className="text-sm underline"
                  >
                    Ver comprobante
                  </Link>
                ) : null}
                {feedback?.offerCollect ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setFeedback(null);
                      setStep("payment");
                      amountRef.current?.focus();
                    }}
                  >
                    Cobrar
                  </Button>
                ) : null}
                {feedback?.offerEmit ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setFeedback(null);
                      formRef.current
                        ?.querySelector<HTMLButtonElement>(
                          'button[type="submit"]',
                        )
                        ?.focus();
                    }}
                  >
                    Emitir comprobante
                  </Button>
                ) : null}
                {uncertain ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void consult()}
                  >
                    {uncertain.kind === "emit"
                      ? "Consultar estado del comprobante"
                      : "Consultar estado del pago"}
                  </Button>
                ) : null}
              </div>
            ) : null}
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-bold">{footer.label}</p>
                {footer.caption ? (
                  <p className="text-xs text-muted-foreground">
                    {footer.caption}
                  </p>
                ) : null}
              </div>
              {footer.amountText ? (
                <strong className="text-2xl tabular-nums">
                  {footer.amountText}
                </strong>
              ) : null}
            </div>
            <Button
              type="submit"
              className="min-h-12 w-full"
              disabled={!canSubmit}
            >
              {busy ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden />
                  Registrando…
                </>
              ) : (
                footer.button
              )}
            </Button>
          </footer>
        </form>
      </div>
    </main>
  );
}
