"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw, Search } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { PageHeader } from "@/shared/components/ui/page-header";
import { Skeleton } from "@/shared/components/ui/skeleton";
import type { ErrorResponse, successResponse } from "@/lib/types";
import type {
  CollectibleListResult,
  CollectibleOrderRow,
} from "@/order/collection-schema";
import {
  COLLECTIBLE_FILTERS,
  emptyCollectibleText,
  loadedAtText,
  noMatchText,
} from "@/order/use-cases/describe-collectible-list";
import {
  orderDetailHref,
  pendingOrdersHref,
  type PendingOrdersQuery,
} from "./links";
import { PendingOrderCards, PendingOrdersTable } from "./pending-order-rows";
import {
  PendingOrdersSummary,
  PendingOrdersSummarySkeleton,
} from "./pending-orders-summary";

export type LoadCollectibleOrders = (query: {
  search?: string;
  state?: "pending" | "partial" | "overpaid" | "zero_balance";
  page?: number;
}) => Promise<successResponse<CollectibleListResult> | ErrorResponse>;

type FilterValue = (typeof COLLECTIBLE_FILTERS)[number]["value"];
type Status = "ready" | "loading" | "error";

const SEARCH_DELAY_MS = 350;

const toRequest = (query: {
  search: string;
  state: FilterValue;
  page: number;
}) => ({
  search: query.search.trim() || undefined,
  state: query.state === "all" ? undefined : query.state,
  page: query.page,
});

/**
 * Lista de «Pedidos por cobrar». No hay realtime: la lista y su resumen
 * cambian al cargar, al pulsar **Actualizar** o al volver a la pestaña.
 */
export function PendingOrdersScreen({
  initialResult,
  initialQuery,
  integrationName,
  loadOrders,
  syncUrl = true,
}: {
  /** `null` si la lectura inicial falló: se muestra el error, nunca una lista vacía. */
  initialResult: CollectibleListResult | null;
  initialQuery: { search: string; state: FilterValue; page: number };
  integrationName: string | null;
  loadOrders: LoadCollectibleOrders;
  syncUrl?: boolean;
}) {
  const router = useRouter();
  const [search, setSearch] = useState(initialQuery.search);
  const [state, setState] = useState<FilterValue>(initialQuery.state);
  const [page, setPage] = useState(initialQuery.page);
  const [data, setData] = useState<CollectibleListResult | null>(initialResult);
  // Celular: páginas siguientes que «Cargar más» agrega debajo de la actual.
  const [more, setMore] = useState<CollectibleOrderRow[]>([]);
  const [status, setStatus] = useState<Status>(
    initialResult ? "ready" : "error",
  );
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const sequence = useRef(0);
  const current = useRef({ search, state, page });
  current.current = { search, state, page };

  const query: PendingOrdersQuery = { search, state, page };

  const load = useCallback(
    async (
      next: { search: string; state: FilterValue; page: number },
      mode: "replace" | "refresh" | "append" = "replace",
    ) => {
      const id = ++sequence.current;
      if (mode === "replace") setStatus("loading");
      if (mode === "refresh") setRefreshing(true);
      if (mode === "append") setLoadingMore(true);
      try {
        const response = await loadOrders(toRequest(next));
        if (id !== sequence.current) return;
        if (!response.success) {
          setStatus("error");
          return;
        }
        if (mode === "append") {
          setMore((rows) => [...rows, ...response.data.rows]);
          setData((previous) =>
            previous
              ? {
                  ...previous,
                  summary: response.data.summary,
                  totalRows: response.data.totalRows,
                  loadedAt: response.data.loadedAt,
                }
              : response.data,
          );
        } else {
          setData(response.data);
          setMore([]);
        }
        setStatus("ready");
      } catch {
        if (id === sequence.current) setStatus("error");
      } finally {
        if (id === sequence.current) {
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [loadOrders],
  );

  // El navegador conserva la consulta en la URL para el botón «atrás».
  useEffect(() => {
    if (!syncUrl) return;
    window.history.replaceState(
      window.history.state,
      "",
      pendingOrdersHref({ search, state, page }),
    );
  }, [syncUrl, search, state, page]);

  // La búsqueda espera a que se deje de escribir.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      setPage(1);
      void load({ search, state: current.current.state, page: 1 });
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
    // Solo reacciona a lo que se escribe; el filtro y la página cargan por su cuenta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  // Al volver a la pestaña o a la pantalla, la lista y el resumen se recargan.
  useEffect(() => {
    const reload = () => {
      if (document.visibilityState === "visible")
        void load(current.current, "refresh");
    };
    document.addEventListener("visibilitychange", reload);
    window.addEventListener("pageshow", reload);
    return () => {
      document.removeEventListener("visibilitychange", reload);
      window.removeEventListener("pageshow", reload);
    };
  }, [load]);

  const changeFilter = (value: FilterValue) => {
    setState(value);
    setPage(1);
    void load({ search, state: value, page: 1 });
  };
  const goToPage = (value: number) => {
    setPage(value);
    void load({ search, state, page: value });
  };
  const clearSearch = () => {
    setSearch("");
    setPage(1);
    void load({ search: "", state, page: 1 });
  };

  const rows = data ? [...data.rows, ...more] : [];
  const totalPages = data
    ? Math.max(1, Math.ceil(data.totalRows / data.pageSize))
    : 1;
  const hasMore =
    !!data && (page - 1) * data.pageSize + rows.length < data.totalRows;
  const filtering = !!search.trim() || state !== "all";
  const loading = status === "loading";

  return (
    <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 p-4 md:p-8">
      <PageHeader>
        <PageHeader.Main>
          <PageHeader.Heading>
            <PageHeader.Title>Pedidos por cobrar</PageHeader.Title>
          </PageHeader.Heading>
        </PageHeader.Main>
      </PageHeader>

      {data ? (
        <PendingOrdersSummary summary={data.summary} />
      ) : status === "loading" ? (
        <PendingOrdersSummarySkeleton />
      ) : null}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
        {data ? (
          <p role="status" aria-live="polite">
            {loadedAtText(data.loadedAt)}
          </p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11"
          disabled={refreshing || loading}
          onClick={() => void load(current.current, "refresh")}
        >
          {refreshing ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <RefreshCw aria-hidden />
          )}
          Actualizar
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex flex-col gap-2">
          <Label htmlFor="pending-orders-search">
            Buscar por cliente, documento o pedido
          </Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="pending-orders-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Rosa Quispe, 45678912 o web-1001"
              className="pl-9"
              maxLength={100}
            />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="pending-orders-filter">Estado</Label>
          <select
            id="pending-orders-filter"
            value={state}
            onChange={(event) =>
              changeFilter(event.target.value as FilterValue)
            }
            className="min-h-11 rounded-lg border border-input bg-background px-3 text-sm"
          >
            {COLLECTIBLE_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading ? (
        <div
          role="status"
          aria-label="Cargando pedidos por cobrar"
          className="flex flex-col gap-3"
        >
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-14 w-full" />
          ))}
        </div>
      ) : status === "error" ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-lg border border-destructive/40 p-5"
        >
          <p className="font-semibold">
            No se pudieron cargar los pedidos por cobrar
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void load(current.current)}
          >
            Reintentar
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-lg border p-6">
          <p className="max-w-prose">
            {filtering
              ? search.trim()
                ? noMatchText(search.trim())
                : "No hay pedidos por cobrar con ese estado"
              : emptyCollectibleText(integrationName)}
          </p>
          {filtering ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setState("all");
                setSearch("");
                setPage(1);
                void load({ search: "", state: "all", page: 1 });
              }}
            >
              Limpiar búsqueda
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          <PendingOrdersTable
            rows={data?.rows ?? []}
            query={query}
            onOpen={(id) => router.push(orderDetailHref(id))}
          />
          <PendingOrderCards rows={rows} query={query} />

          <nav
            aria-label="Paginación"
            className="hidden items-center justify-between gap-3 md:flex"
          >
            <p className="text-sm text-muted-foreground">
              Página {page} de {totalPages}
            </p>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={page <= 1}
                onClick={() => goToPage(page - 1)}
              >
                Anterior
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => goToPage(page + 1)}
              >
                Siguiente
              </Button>
            </div>
          </nav>
          {hasMore ? (
            <Button
              type="button"
              variant="outline"
              className="md:hidden"
              disabled={loadingMore}
              onClick={() =>
                void load(
                  {
                    search,
                    state,
                    page:
                      page +
                      1 +
                      Math.floor(more.length / (data?.pageSize ?? 20)),
                  },
                  "append",
                )
              }
            >
              {loadingMore ? (
                <Loader2 className="animate-spin" aria-hidden />
              ) : null}
              Cargar más
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}
