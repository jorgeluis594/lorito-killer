export const PENDING_ORDERS_PATH = "/dashboard/pending_orders";

/** Búsqueda, filtro y página que la lista conserva al ir al detalle o al cobro y volver. */
export type PendingOrdersQuery = Readonly<{
  search?: string;
  state?: string;
  page?: number;
}>;

export function pendingOrdersQueryString(query: PendingOrdersQuery): string {
  const params = new URLSearchParams();
  if (query.search?.trim()) params.set("search", query.search.trim());
  if (query.state && query.state !== "all") params.set("state", query.state);
  if (query.page && query.page > 1) params.set("page", String(query.page));
  const text = params.toString();
  return text ? `?${text}` : "";
}

export const pendingOrdersHref = (query: PendingOrdersQuery = {}) =>
  `${PENDING_ORDERS_PATH}${pendingOrdersQueryString(query)}`;

/** Detalle del pedido; `from` lo usa la pantalla de detalle para su flecha. */
export const orderDetailHref = (orderId: string) =>
  `/dashboard/orders/${orderId}?from=pending_orders`;

export type CollectOrigin = "list" | "detail";

/** Pantalla de cobro. Lleva la consulta de la lista para volver a la misma posición. */
export function collectHref(
  orderId: string,
  origin: CollectOrigin,
  query: PendingOrdersQuery = {},
): string {
  const params = new URLSearchParams(
    pendingOrdersQueryString(query).replace(/^\?/, ""),
  );
  params.set("from", origin);
  return `${PENDING_ORDERS_PATH}/${orderId}/collect?${params.toString()}`;
}

/** Lee `from`, búsqueda, filtro y página de los parámetros de la URL. */
export function readCollectOrigin(params: {
  from?: string | string[];
  search?: string | string[];
  state?: string | string[];
  page?: string | string[];
}): { origin: CollectOrigin; query: PendingOrdersQuery } {
  const one = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;
  const page = Number(one(params.page));
  return {
    origin: one(params.from) === "detail" ? "detail" : "list",
    query: {
      search: one(params.search),
      state: one(params.state),
      page: Number.isInteger(page) && page > 1 ? page : undefined,
    },
  };
}
