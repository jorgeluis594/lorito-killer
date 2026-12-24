"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Loader2,
  Minus,
  SlidersHorizontal,
  Plus,
  Search,
  Send,
  ShoppingBasket,
  ReceiptText,
  Printer,
} from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { useToast } from "@/shared/components/ui/use-toast";
import { cn, formatPrice, shortLocalizeDate } from "@/lib/utils";
import { useCategoryStore } from "@/category/components/category-store-provider";
import { getMany } from "@/product/api_repository";
import {
  isDishProduct,
  isSingleProduct,
  type Product,
} from "@/product/types";
import type { ErrorResponse } from "@/lib/types";
import type { TableDraftItem, TableSession } from "../types";
import SaleLineModifiers from "@/modifier/components/sale-line-modifiers";
import SaleSelectorHost, {
  type SelectorTarget,
} from "@/modifier/components/sale-selector-host";
import type { SaleProductRef } from "@/modifier/components/modifier-selector";
import SaleModifiersNotice from "@/modifier/components/sale-modifiers-notice";
import { useSaleModifiers } from "@/modifier/use-sale-modifiers";
import {
  modifiersForProduct,
  productEntry,
} from "@/modifier/use-cases/sale-selector";
import {
  alwaysIncludedLine,
  baseUnitPrice,
  lineFromSelection,
  mergeTableLine,
  plainLine,
  previewTableMerge,
} from "../use-cases/build-table-line";
import {
  releaseLabel,
  serviceChannel,
  sessionFailureActions,
  sessionFailureMessage,
} from "../use-cases/describe-session-failure";
import { leaveEmptyTable, sendTableDraft } from "../actions";
import { resolvePaymentRoute } from "../use-cases/resolve-payment-route";
import { useTableDraft } from "./use-table-draft";
import { TableRealtimeListener } from "./table-realtime-listener";
import { CancelOrderItemDialog } from "./cancel-order-item-dialog";
import ProductThumbnail from "@/new-order/components/product-thumbnail";
import type { KitchenTicketView } from "@/kitchen/types";
import {
  printKitchenTicketAction,
  reprintKitchenTicketAction,
} from "@/kitchen/actions";

/**
 * Toma de pedido de una sesión: mesa, delivery o para llevar. Lo propio de cada
 * una llega por `title`, `details` y `headerAction`.
 */
export function TableOrderView({
  session,
  title,
  sentTitle,
  details,
  headerAction,
  paymentHref,
  canEdit = true,
  kitchenTickets = [],
}: {
  session: TableSession;
  title: string;
  /** Título del aviso al enviar; por defecto `Pedido de ${title} enviado`. */
  sentTitle?: string;
  details?: ReactNode;
  headerAction?: ReactNode;
  paymentHref: string;
  canEdit?: boolean;
  kitchenTickets?: KitchenTicketView[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const draft = useTableDraft(session);
  const categories = useCategoryStore((state) => state.categories);
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const showingCategories = categoryId === null;
  const categoryName =
    categories.find((category) => category.id === categoryId)?.name ?? "Todos";
  const [products, setProducts] = useState<Product[]>([]);
  const [searching, setSearching] = useState(true);
  const [searchError, setSearchError] = useState("");
  const [retry, setRetry] = useState(0);
  const [mobileView, setMobileView] = useState<"products" | "order">(
    "products",
  );
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const roundIdRef = useRef<string | null>(null);
  const [failure, setFailure] = useState<{
    message: string;
    type?: ErrorResponse["type"];
  } | null>(null);
  const error = failure?.message ?? "";
  const setError = (message: string, type?: ErrorResponse["type"]) =>
    setFailure(message ? { message, type } : null);
  const saleModifiers = useSaleModifiers();
  const [selector, setSelector] = useState<SelectorTarget<{
    /** Posición de la línea del borrador que se edita. */
    editingIndex: number | null;
    isDish: boolean;
  }> | null>(null);
  // `LineRejected`: la línea queda marcada hasta que se edita (su objeto cambia).
  const [rejection, setRejection] = useState<{
    item: TableDraftItem;
    message: string;
  } | null>(null);
  const rejectedItem =
    rejection && draft.items.includes(rejection.item) ? rejection : null;
  const channel = serviceChannel(session);
  const [printingTicketId, setPrintingTicketId] = useState<string | null>(null);
  const printRequestIds = useRef(new Map<string, string>());
  const deliveryFee = session.delivery?.fee ?? 0;
  // Un delivery despachado ya salió del local: no admite más productos.
  const dispatched =
    !!session.delivery && session.delivery.status !== "PENDING";
  const editable = canEdit && session.status === "OPEN" && !dispatched;
  const refresh = useCallback(() => router.refresh(), [router]);
  const sentItems = session.order?.orderItems ?? [];
  const sentTotal =
    sentItems.reduce((sum, item) => sum + Math.round(item.total * 100), 0) /
    100;
  const accountTotal = sentItems.length
    ? (Math.round(sentTotal * 100) + Math.round(deliveryFee * 100)) / 100
    : 0;
  const draftTotal =
    draft.items.reduce(
      (sum, item) => sum + Math.round(item.productPrice * 100) * item.quantity,
      0,
    ) / 100;
  const count = draft.items.reduce((sum, item) => sum + item.quantity, 0);
  const rounds = [...new Set(sentItems.map((item) => item.round))];

  useEffect(() => {
    if (categoryId === null) return;
    let cancelled = false;
    setSearching(true);
    setSearchError("");
    const timeout = setTimeout(
      async () => {
        try {
          const result = await getMany({
            q: query,
            categoryId,
            limit: 60,
            sortBy: "name_asc",
          });
          if (cancelled) return;
          if (result.success)
            setProducts(result.data.filter((product) => !product.hidden));
          else {
            setProducts([]);
            setSearchError("No se pudieron cargar los productos.");
          }
        } catch {
          if (!cancelled) {
            setProducts([]);
            setSearchError("No se pudieron cargar los productos.");
          }
        } finally {
          if (!cancelled) setSearching(false);
        }
      },
      query ? 250 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [query, categoryId, retry]);

  // Un rechazo al guardar el borrador marca la línea del índice.
  useEffect(() => {
    if (
      draft.errorType !== "LineRejected" ||
      draft.errorLineIndex === undefined
    )
      return;
    const item = draft.items[draft.errorLineIndex];
    if (item) {
      setRejection({ item, message: draft.error });
      void saleModifiers.reload();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.error, draft.errorType, draft.errorLineIndex]);

  function selectCategory(id: string | null) {
    setQuery("");
    setProducts([]);
    setSearching(true);
    setSearchError("");
    setCategoryId(id);
  }

  function toProductRef(product: Product): SaleProductRef {
    return {
      id: product.id!,
      name: product.name,
      price: product.price,
      unit: isSingleProduct(product) && product.unitType === "kg" ? "kg" : "unit",
    };
  }

  function add(product: Product) {
    if (!product.id || !editable || busyRef.current) return;
    roundIdRef.current = null;
    const entry = productEntry(
      saleModifiers.status,
      saleModifiers.catalog,
      product.id,
    );
    const isDish = isDishProduct(product);
    const base = {
      id: product.id,
      name: product.name,
      price: product.price,
      isDish,
      unit: toProductRef(product).unit,
    };
    // Con algo que elegir, o sin saber aún qué hay: el selector. Nunca se
    // agrega sin los modificadores obligatorios.
    let incoming: TableDraftItem | null = null;
    if (entry === "plain") incoming = plainLine(base);
    if (entry === "direct") {
      incoming = alwaysIncludedLine(
        base,
        modifiersForProduct(saleModifiers.catalog, product.id),
      );
    }
    if (!incoming) {
      setSelector({
        product: toProductRef(product),
        initial: null,
        meta: { editingIndex: null, isDish },
      });
      return;
    }
    draft.edit(
      mergeTableLine(draft.items, incoming, {
        editingIndex: null,
        isDish,
        source: "grid",
      }).lines,
    );
  }

  function editOptions(index: number) {
    const item = draft.items[index];
    if (!item || !editable) return;
    setSelector({
      product: {
        id: item.productId,
        name: item.productName,
        price: baseUnitPrice(item),
        unit: item.unit ?? "unit",
      },
      initial: {
        selections: item.selections,
        quantity: item.quantity,
        notes: item.notes,
      },
      meta: {
        editingIndex: index,
        isDish: item.isDish ?? false,
      },
    });
  }

  const failureActions = sessionFailureActions(
    error ? failure?.type : draft.errorType,
  );

  async function finish(send: boolean, release = false) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      if (editable && !(await draft.flush())) return;
      // Without a session nothing was added, so leaving records nothing.
      if (editable && draft.sessionId.current) {
        const result = send
          ? await sendTableDraft(
              draft.sessionId.current,
              draft.revision.current,
              (roundIdRef.current ??= crypto.randomUUID()),
            )
          : await leaveEmptyTable(
              draft.sessionId.current,
              draft.revision.current,
              release,
            );
        if (!result.success) {
          const rejected =
            result.type === "LineRejected" && result.lineIndex !== undefined
              ? draft.items[result.lineIndex]
              : undefined;
          if (rejected) {
            setRejection({ item: rejected, message: result.message });
            void saleModifiers.reload();
          } else {
            setError(result.message, result.type);
          }
          return;
        }
      }
      if (send)
        toast({
          title: sentTitle ?? `Pedido de ${title} enviado`,
          description: "Cocina y barra ya pueden prepararlo.",
        });
      router.push("/dashboard/tables");
      router.refresh();
    } catch {
      setError(
        "No se pudo completar la acción. Revisa el pedido antes de volver a intentar.",
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  /** `saveFirst` es false al recuperarse de `OrderLocked`: guardar sobre un pedido bloqueado solo vuelve a fallar. */
  async function openPayment(saveFirst = true) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const route = await resolvePaymentRoute({
        paymentHref,
        sessionId: draft.sessionId.current,
        flush: saveFirst && editable ? draft.flush : undefined,
      });
      if (route.ok) router.push(route.href);
      else if (route.reason === "no-session")
        setError("Agrega un producto antes de cobrar.");
    } catch {
      setError("No se pudo abrir la cuenta. Vuelve a intentarlo.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function requestPrint(ticket: KitchenTicketView, reprint: boolean) {
    if (printingTicketId) return;
    setPrintingTicketId(ticket.id);
    setError("");
    const key = `${ticket.id}:${reprint}`;
    const jobId = printRequestIds.current.get(key) ?? crypto.randomUUID();
    printRequestIds.current.set(key, jobId);
    try {
      const action = reprint
        ? reprintKitchenTicketAction
        : printKitchenTicketAction;
      const result = await action({ kitchenTicketId: ticket.id, jobId });
      if (!result.success) {
        setError(result.message);
        return;
      }
      printRequestIds.current.delete(key);
      toast({
        title: reprint ? "Reimpresión solicitada" : "Impresión solicitada",
        description: `${ticket.kitchen.name}: ${result.data.status}`,
      });
      router.refresh();
    } catch {
      setError(
        "No se recibió la respuesta. Vuelve a intentar para recuperar la misma solicitud.",
      );
    } finally {
      setPrintingTicketId(null);
    }
  }

  return (
    <main className="flex h-dvh flex-col">
      <TableRealtimeListener onEvent={refresh} />
      <header className="flex shrink-0 items-center justify-between gap-3 border-b bg-card px-3 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <Button
            variant="ghost"
            onClick={() => finish(false)}
            disabled={busy}
            aria-label="Volver a Mesas"
          >
            <ArrowLeft aria-hidden />
            <span className="hidden sm:inline">Mesas</span>
          </Button>
          <div className="min-w-0">
            <h1 className="text-xl font-bold break-words">{title}</h1>
            {details ?? (
              <p className="text-xs text-muted-foreground">
                {session.status === "BILL_REQUESTED"
                  ? "Cuenta pedida · pedido de solo lectura"
                  : "Toma de pedido"}
              </p>
            )}
          </div>
          {headerAction}
        </div>
        <span
          className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
          role="status"
        >
          {draft.status === "saving" ? (
            <Loader2 className="size-3 animate-spin" aria-hidden />
          ) : draft.status === "saved" ? (
            <Check className="size-3" aria-hidden />
          ) : null}
          {draft.status === "saved"
            ? "Guardado"
            : draft.status === "error"
              ? "Sin guardar"
              : "Guardando…"}
        </span>
      </header>
      {error || (draft.error && !(draft.errorType === "LineRejected" && rejectedItem)) ? (
        <div
          role="alert"
          className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-destructive/10 px-4 py-2 text-sm text-destructive"
        >
          <p className="min-w-0 flex-1">
            {sessionFailureMessage(
              error
                ? { message: error, type: failure?.type }
                : { message: draft.error, type: draft.errorType },
              channel,
            )}
          </p>
          {draft.error && !failureActions.length ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void draft.flush()}
              disabled={busy}
            >
              Reintentar guardado
            </Button>
          ) : null}
          {failureActions.includes("viewSaved") ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    `Se descartarán tus cambios sin guardar para ver el pedido actualizado${channel === "TABLE" ? " de la mesa" : ""}. ¿Continuar?`,
                  )
                ) {
                  draft.reloadSaved();
                }
              }}
            >
              Ver pedido guardado
            </Button>
          ) : null}
          {failureActions.includes("backToTables") ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                router.push("/dashboard/tables");
                router.refresh();
              }}
            >
              Volver a Mesas
            </Button>
          ) : null}
          {failureActions.includes("goToPayment") ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => openPayment(false)}
            >
              Ir al cobro
            </Button>
          ) : null}
        </div>
      ) : null}
      <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)] lg:grid-cols-[minmax(0,1fr)_400px]">
        <section
          aria-label="Productos"
          className={cn(
            "min-h-0 flex-col md:flex",
            mobileView === "products" ? "flex" : "hidden",
          )}
        >
          <SaleModifiersNotice
            saleModifiers={saleModifiers}
            className="mb-3 shrink-0"
          />
          <div className="flex shrink-0 items-center gap-2 px-4 pb-4 pt-4 sm:px-6">
            {showingCategories ? (
              <h2 className="text-lg font-bold">Categorías</h2>
            ) : (
              <>
                <Button
                  variant="secondary"
                  className="h-auto min-h-11 min-w-0 max-w-[55%] gap-2 whitespace-normal text-left font-bold"
                  aria-label={`Cambiar categoría: ${categoryName}`}
                  onClick={() => selectCategory(null)}
                >
                  <ArrowLeft className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 break-words">{categoryName}</span>
                </Button>
                <div className="relative min-w-0 flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    aria-label="Buscar productos"
                    type="search"
                    placeholder="Buscar…"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    className="h-11 pl-9"
                  />
                </div>
              </>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 sm:px-6">
            {showingCategories ? (
              <nav
                aria-label="Categorías de productos"
                className="grid grid-cols-2 gap-2 md:gap-3 lg:grid-cols-3"
              >
                {categories
                  .filter((category) => category.id)
                  .map((category) => (
                    <button
                      key={category.id}
                      type="button"
                      onClick={() => selectCategory(category.id!)}
                      className="flex min-h-24 flex-col items-start justify-between gap-4 rounded-xl border bg-secondary p-4 text-left text-secondary-foreground transition-colors hover:border-primary hover:bg-accent md:min-h-32"
                    >
                      <span className="w-full text-base font-bold break-words">
                        {category.name}
                      </span>
                      <ChevronRight className="size-5 self-end" aria-hidden />
                    </button>
                  ))}
                <button
                  type="button"
                  onClick={() => selectCategory("")}
                  className="flex min-h-24 flex-col items-start justify-between gap-4 rounded-xl border bg-card p-4 text-left transition-colors hover:border-primary hover:bg-accent md:min-h-32"
                >
                  <span className="text-base font-bold">
                    Todos los productos
                  </span>
                  <ChevronRight className="size-5 self-end" aria-hidden />
                </button>
              </nav>
            ) : searching ? (
              <div role="status" className="grid grid-cols-2 gap-2 md:gap-3">
                <span className="sr-only">Cargando productos</span>
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <div
                    key={index}
                    className="h-24 animate-pulse rounded-xl bg-muted md:h-40"
                  />
                ))}
              </div>
            ) : searchError ? (
              <div className="flex flex-col items-start gap-3 py-8">
                <p role="alert">{searchError}</p>
                <Button
                  variant="outline"
                  onClick={() => setRetry((value) => value + 1)}
                >
                  Reintentar
                </Button>
              </div>
            ) : products.length ? (
              <div className="grid grid-cols-2 gap-2 md:gap-3 lg:grid-cols-3">
                {products.map((product) => {
                  // Un producto con modificadores puede tener varias líneas: la
                  // insignia las suma todas.
                  const quantity = draft.items
                    .filter((item) => item.productId === product.id)
                    .reduce((sum, item) => sum + item.quantity, 0);
                  return (
                    <button
                      key={product.id}
                      disabled={!editable || busy}
                      onClick={() => add(product)}
                      aria-label={`Agregar ${product.name}`}
                      className="relative flex min-h-24 flex-col items-start gap-2 rounded-xl border bg-card p-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 md:min-h-40 md:gap-3 md:p-4"
                    >
                      {product.photos?.[0]?.url ? (
                        <ProductThumbnail
                          src={product.photos[0].url}
                          className="hidden size-14 md:block"
                        />
                      ) : null}
                      <span className="min-w-0 flex-1 text-sm font-bold break-words">
                        {product.name}
                      </span>
                      <span className="flex w-full items-center justify-between gap-2">
                        <span className="text-sm tabular-nums">
                          {formatPrice(product.price)}
                        </span>
                        <span className="flex size-7 items-center justify-center rounded-md bg-secondary text-sm font-bold">
                          {quantity || <Plus className="size-4" aria-hidden />}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="py-10 text-center text-sm text-muted-foreground">
                No hay productos para esta búsqueda. Prueba otro nombre o
                categoría.
              </p>
            )}
            {!showingCategories && !searching && products.length === 60 ? (
              <p className="pt-4 text-xs text-muted-foreground">
                Se muestran 60 productos. Busca por nombre para encontrar más.
              </p>
            ) : null}
          </div>
        </section>
        <section
          aria-label={channel === "TABLE" ? "Pedido de la mesa" : "Pedido"}
          className={cn(
            "min-h-0 flex-col border-border bg-card md:flex md:border-l",
            mobileView === "order" ? "flex" : "hidden",
          )}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-4">
            <h2 className="text-lg font-bold">Pedido</h2>
            {dispatched ? (
              <span className="text-xs text-muted-foreground">
                Despachado · ya no admite productos
              </span>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              className="md:hidden"
              onClick={() => setMobileView("products")}
            >
              <Plus aria-hidden /> Agregar
            </Button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4">
            <section
              className="flex flex-col gap-3"
              aria-labelledby="unsent-heading"
            >
              <h3 id="unsent-heading" className="text-sm font-bold">
                Por enviar{" "}
                <span className="font-normal text-muted-foreground">
                  · {count}
                </span>
              </h3>
              {draft.items.length ? (
                draft.items.map((item, index) => (
                  <div
                    key={`${item.productId}-${index}`}
                    data-line-mark={
                      rejectedItem?.item === item ? "rejected" : undefined
                    }
                    className={cn(
                      "flex flex-col gap-3 border-b pb-4",
                      rejectedItem?.item === item &&
                        "rounded-lg border border-destructive bg-destructive/5 p-3",
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold break-words">
                          {item.productName}
                        </p>
                        {/* La nota es el campo de abajo: aquí solo las sublíneas. */}
                        <SaleLineModifiers
                          modifiers={item.modifiers}
                          className="mt-1"
                        />
                      </div>
                      <span className="shrink-0 text-sm tabular-nums">
                        {formatPrice(item.productPrice * item.quantity)}
                      </span>
                    </div>
                    {rejectedItem?.item === item ? (
                      <p role="alert" className="text-sm text-destructive">
                        {rejectedItem.message}
                      </p>
                    ) : null}
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs text-muted-foreground">
                        {formatPrice(item.productPrice)} c/u
                      </span>
                      <div className="flex items-center gap-2">
                        {saleModifiers.catalog.products[item.productId]
                          ?.needsSelector ? (
                          <Button
                            variant="outline"
                            size="icon"
                            disabled={busy || !editable}
                            aria-label={`Editar opciones de ${item.productName}`}
                            title="Editar opciones"
                            onClick={() => editOptions(index)}
                          >
                            <SlidersHorizontal aria-hidden />
                          </Button>
                        ) : null}
                        <Button
                          variant="outline"
                          size="icon"
                          disabled={busy || !editable}
                          aria-label={`Quitar uno de ${item.productName}`}
                          onClick={() => (
                            (roundIdRef.current = null),
                            draft.edit(
                              draft.items
                                .map((row, rowIndex) =>
                                  rowIndex === index
                                    ? { ...row, quantity: row.quantity - 1 }
                                    : row,
                                )
                                .filter((row) => row.quantity > 0),
                            )
                          )}
                        >
                          <Minus aria-hidden />
                        </Button>
                        <span className="min-w-6 text-center text-sm font-bold tabular-nums">
                          {item.quantity}
                        </span>
                        <Button
                          variant="outline"
                          size="icon"
                          disabled={busy || !editable}
                          aria-label={`Agregar uno de ${item.productName}`}
                          onClick={() => (
                            (roundIdRef.current = null),
                            draft.edit(
                              draft.items.map((row, rowIndex) =>
                                rowIndex === index
                                  ? { ...row, quantity: row.quantity + 1 }
                                  : row,
                              ),
                            )
                          )}
                        >
                          <Plus aria-hidden />
                        </Button>
                      </div>
                    </div>
                    <Input
                      aria-label={`Nota para ${item.productName}`}
                      placeholder="Nota para cocina o barra"
                      maxLength={200}
                      value={item.notes ?? ""}
                      disabled={busy || !editable}
                      onChange={(event) => (
                        (roundIdRef.current = null),
                        draft.edit(
                          draft.items.map((row, rowIndex) =>
                            rowIndex === index
                              ? { ...row, notes: event.target.value }
                              : row,
                          ),
                        )
                      )}
                    />
                  </div>
                ))
              ) : (
                <div className="flex flex-col items-start gap-2 rounded-lg bg-muted p-4 text-sm text-muted-foreground">
                  <ShoppingBasket className="size-5" aria-hidden />
                  <p>
                    Agrega productos para empezar. Se enviarán juntos a cocina y
                    barra.
                  </p>
                </div>
              )}
            </section>
            {sentItems.length ? (
              <section
                aria-labelledby="sent-heading"
                className="flex flex-col gap-4"
              >
                <h3 id="sent-heading" className="text-sm font-bold">
                  Ya enviado{" "}
                  <span className="float-right font-normal tabular-nums">
                    {formatPrice(accountTotal)}
                  </span>
                </h3>
                {rounds.map((round) => {
                  const items = sentItems.filter(
                    (item) => item.round === round,
                  );
                  const roundDetails = session.order?.rounds?.find(
                    (entry) => entry.number === round,
                  );
                  return (
                    <div key={round} className="flex flex-col gap-3">
                      <p className="text-xs text-muted-foreground">
                        Pedido {round}
                        {roundDetails
                          ? ` · ${roundDetails.responsible.name || "Sin nombre"} · ${shortLocalizeDate(new Date(roundDetails.createdAt))}`
                          : ""}
                      </p>
                      {items.map((item) => (
                        <div
                          key={item.id}
                          className="flex flex-col gap-1 border-b pb-3 text-sm"
                        >
                          <div className="flex justify-between gap-2">
                            <span className="min-w-0 break-words">
                              {item.quantity} × {item.productName}
                            </span>
                            <span className="shrink-0 tabular-nums">
                              {formatPrice(item.total)}
                            </span>
                          </div>
                          <SaleLineModifiers
                            modifiers={item.modifiers}
                            priceSource={item.priceSource}
                            notes={item.notes}
                          />
                          {roundDetails?.items.find(
                            (roundItem) => roundItem.orderItemId === item.id,
                          )?.kitchen ? (
                            <p className="text-xs text-muted-foreground">
                              Kitchen:{" "}
                              {
                                roundDetails.items.find(
                                  (roundItem) =>
                                    roundItem.orderItemId === item.id,
                                )!.kitchen!.name
                              }
                            </p>
                          ) : null}
                          <p className="text-xs text-muted-foreground">
                            Enviado
                          </p>
                          {roundDetails?.items.find(
                            (roundItem) => roundItem.orderItemId === item.id,
                          )?.cancelledQuantity ? (
                            <p className="text-xs text-muted-foreground">
                              {
                                roundDetails.items.find(
                                  (roundItem) =>
                                    roundItem.orderItemId === item.id,
                                )!.cancelledQuantity
                              }{" "}
                              cancelado(s) de{" "}
                              {
                                roundDetails.items.find(
                                  (roundItem) =>
                                    roundItem.orderItemId === item.id,
                                )!.quantity
                              }
                            </p>
                          ) : null}
                          {editable && item.quantity > 0 ? (
                            <CancelOrderItemDialog
                              orderRoundItemId={
                                roundDetails?.items.find(
                                  (roundItem) =>
                                    roundItem.orderItemId === item.id,
                                )?.id
                              }
                              availableQuantity={item.quantity}
                            />
                          ) : null}
                        </div>
                      ))}
                      {kitchenTickets
                        .filter((ticket) => ticket.round.number === round)
                        .map((ticket) => (
                          <div
                            key={ticket.id}
                            className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 p-3 text-sm"
                          >
                            <Printer className="size-4" aria-hidden />
                            <span className="min-w-0 flex-1 font-medium">
                              Comanda · {ticket.kitchen.name}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {ticket.activeJob?.status ??
                                ticket.lastJob?.status ??
                                (ticket.attentionReason ===
                                "NO_PRINTER_CONFIGURED"
                                  ? "Sin impresora"
                                  : ticket.attentionReason === "NOT_PRINTED"
                                    ? "Sin imprimir"
                                    : "Sin platos vigentes")}
                            </span>
                            {ticket.canPrint ? (
                              <Button
                                type="button"
                                size="sm"
                                disabled={printingTicketId === ticket.id}
                                onClick={() => void requestPrint(ticket, false)}
                              >
                                {printingTicketId === ticket.id ? (
                                  <Loader2
                                    className="animate-spin"
                                    aria-hidden
                                  />
                                ) : (
                                  <Printer aria-hidden />
                                )}
                                Imprimir
                              </Button>
                            ) : null}
                            {ticket.canReprint ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={printingTicketId === ticket.id}
                                onClick={() => void requestPrint(ticket, true)}
                              >
                                {printingTicketId === ticket.id ? (
                                  <Loader2
                                    className="animate-spin"
                                    aria-hidden
                                  />
                                ) : (
                                  <Printer aria-hidden />
                                )}
                                Reimprimir
                              </Button>
                            ) : null}
                          </div>
                        ))}
                    </div>
                  );
                })}
                {deliveryFee > 0 ? (
                  <p className="flex justify-between gap-2 border-b pb-3 text-sm">
                    <span>Envío</span>
                    <span className="tabular-nums">
                      {formatPrice(deliveryFee)}
                    </span>
                  </p>
                ) : null}
              </section>
            ) : null}
          </div>
          <footer className="flex shrink-0 flex-col gap-3 border-t p-4">
            <Button
              variant="outline"
              className="min-h-12 w-full"
              disabled={busy || accountTotal <= 0}
              onClick={() => openPayment()}
            >
              <ReceiptText aria-hidden />
              {session.status === "BILL_REQUESTED"
                ? "Ver cobro en caja"
                : "Cobrar cuenta"}{" "}
              · {formatPrice(accountTotal)}
            </Button>
            <div className="flex items-center justify-between text-sm">
              <span>Total por enviar</span>
              <strong className="text-lg tabular-nums">
                {formatPrice(draftTotal)}
              </strong>
            </div>
            <Button
              disabled={!editable || !count || busy}
              className="min-h-12 w-full"
              onClick={() => finish(true)}
            >
              {busy ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : (
                <Send aria-hidden />
              )}
              Enviar pedido
            </Button>
            {editable && session.id && !count && !sentItems.length ? (
              <Button
                variant="outline"
                className="min-h-12 w-full"
                disabled={busy}
                onClick={() => finish(false, true)}
              >
                {releaseLabel(channel)}
              </Button>
            ) : null}
          </footer>
        </section>
      </div>
      <SaleSelectorHost
        target={selector}
        saleModifiers={saleModifiers}
        showNotes
        previewMerge={(target, candidate) =>
          previewTableMerge(
            draft.items,
            { productId: target.product.id, ...candidate },
            target.meta,
          )
        }
        onClose={() => setSelector(null)}
        onConfirm={(target, { selections, quantity, notes, line }) => {
          const incoming = lineFromSelection(
            { ...target.product, isDish: target.meta.isDish },
            line,
            selections,
            quantity,
            notes,
          );
          roundIdRef.current = null;
          const result = mergeTableLine(draft.items, incoming, {
            editingIndex: target.meta.editingIndex,
            isDish: target.meta.isDish,
            source: "selector",
          });
          if (result.noteTooLong) return;
          draft.edit(result.lines);
          setSelector(null);
        }}
      />
      {mobileView === "products" ? (
        <div className="shrink-0 border-t bg-card p-3 pb-[max(12px,env(safe-area-inset-bottom))] md:hidden">
          <Button
            className="min-h-12 w-full"
            onClick={() => setMobileView("order")}
          >
            <ShoppingBasket aria-hidden />
            Ver pedido
            {count
              ? ` · ${count} · ${formatPrice(draftTotal)}`
              : sentItems.length
                ? ` · ${formatPrice(accountTotal)}`
                : ""}
          </Button>
        </div>
      ) : null}
    </main>
  );
}
