import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/printing/print-order-receipt", () => ({}));

import { PendingOrdersScreen } from "../components/pending-orders/pending-orders-screen";
import { CollectionScreen } from "../components/pending-orders/collection-screen";
import { CollectionResultView } from "../components/pending-orders/collection-result";
import {
  abonoResult,
  listResult,
  mixedRows,
  orderView,
  partialView,
  row,
} from "../components/pending-orders/pending-orders.fixtures";

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, "\u0001")
    .replace(/\u0001+/g, " ")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ");

const list = (
  result: ReturnType<typeof listResult> | null,
  overrides: Partial<React.ComponentProps<typeof PendingOrdersScreen>> = {},
) =>
  renderToStaticMarkup(
    <PendingOrdersScreen
      initialResult={result}
      initialQuery={{ search: "", state: "all", page: 1 }}
      integrationName="Tienda Web"
      loadOrders={vi.fn()}
      syncUrl={false}
      {...overrides}
    />,
  );

const actions = {
  load: vi.fn(),
  confirm: vi.fn(),
  verify: vi.fn(),
  lookupCustomer: vi.fn(),
};
const collect = (
  view: ReturnType<typeof orderView>,
  props: Partial<React.ComponentProps<typeof CollectionScreen>> = {},
) =>
  renderToStaticMarkup(
    <CollectionScreen
      initialView={view}
      origin="list"
      listQuery={{}}
      documents={["ticket", "receipt", "invoice"]}
      cashShift={{ id: "shift-1", name: "Caja de Ana" }}
      canCollectCash
      canAdjustStock
      actions={actions}
      {...props}
    />,
  );

describe("lista de Pedidos por cobrar", () => {
  test("muestra total, pagado, saldo, estado y Sin vendedor asignado, sin insignia en la fila", () => {
    const result = listResult([row()]);
    const html = list(result);
    const content = text(html);
    expect(content).toContain("web-1001");
    expect(content).toContain("S/ 978.00 S/ 0.00 S/ 978.00");
    expect(content).toContain("Pendiente");
    expect(content).toContain("Sin vendedor asignado");
    expect(content).toContain("Saldo por cobrar S/ 978.00 · 1 pedido");
    expect(content).not.toContain("Tienda Web");
    expect(html).toMatch(
      /<a[^>]*href="\/dashboard\/orders\/order-1\?from=pending_orders"[^>]*>web-1001/,
    );
  });

  test("el resumen separa saldo por cobrar, abonos sin saldar y pagado de más", () => {
    const content = text(list(listResult(mixedRows())));
    expect(content).toContain("Saldo por cobrar S/ 1,556.00 · 2 pedidos");
    expect(content).toContain("Abonos recibidos sin saldar S/ 800.00");
    expect(content).toContain("Pagado de más S/ 50.00 · 1 pedido");
    expect(content).toContain(
      "Dinero recibido de más; no se volverá venta hasta resolverse",
    );
  });

  test("el resumen muestra tres líneas y la columna Saldo con S/ 0.00 y —", () => {
    const html = list(listResult(mixedRows()));
    const table = html.slice(html.indexOf("<table"), html.indexOf("</table>"));
    const cells = [
      ...table.matchAll(/<td[^>]*tabular-nums[^>]*>([^<]*)<\/td>/g),
    ].map((m) => m[1].replace(/\u00a0/g, " "));
    // Total, Pagado y Saldo de cada fila.
    expect(cells).toEqual([
      "S/ 978.00",
      "S/ 0.00",
      "S/ 978.00",
      "S/ 978.00",
      "S/ 400.00",
      "S/ 578.00",
      "S/ 400.00",
      "S/ 400.00",
      "S/ 0.00",
      "S/ 350.00",
      "S/ 400.00",
      "—",
    ]);
    expect(cells).toContain("—");
    expect(cells).toContain("S/ 0.00");
  });

  test("cada estado ofrece su acción y pagado de más no se cobra", () => {
    const content = text(list(listResult(mixedRows())));
    expect(content).toContain("Cobrar");
    expect(content).toContain("Emitir comprobante");
    expect(content).toContain("Pagado de más: S/ 50.00");
    expect(content).toContain("No cobrar · avisa al administrador");
    const html = list(
      listResult([
        row({
          id: "o",
          state: "overpaid",
          paid: 400,
          total: 350,
          balance: -50,
        }),
      ]),
    );
    expect(html).not.toContain("/collect");
  });

  test("un mozo no ve pagos, saldo ni Cobrar: la lista exige payments:create y no se renderiza sin él", async () => {
    const { routePermissions } = await import(
      "@/authorization/route-permissions"
    );
    const { hasPermission } = await import("@/authorization/helpers");
    const entry = routePermissions.find(
      (r) => r.path === "/dashboard/pending_orders",
    )!;
    expect(entry.permission).toEqual({
      resource: "payments",
      action: "create",
    });
    expect(hasPermission("WAITER", "payments", "create")).toBe(false);
    expect(hasPermission("SELLER", "payments", "create")).toBe(true);
  });

  test("Actualizado a las con Actualizar bajo el resumen", () => {
    const content = text(list(listResult([row()])));
    expect(content).toContain("Actualizado a las 10:40");
    expect(content).toContain("Actualizar");
  });

  test("sin pedidos explica qué aparece aquí, con y sin nombre de integración", () => {
    expect(text(list(listResult([])))).toContain(
      "No hay pedidos por cobrar. Aquí aparecen los pedidos de Tienda Web pendientes de pago o de comprobante",
    );
    expect(text(list(listResult([]), { integrationName: null }))).toContain(
      "los pedidos de la integración externa pendientes",
    );
  });

  test("sin resultados nombra la búsqueda y ofrece Limpiar búsqueda", () => {
    const content = text(
      list(listResult([]), {
        initialQuery: { search: "Quispe", state: "all", page: 1 },
      }),
    );
    expect(content).toContain(
      "No hay pedidos por cobrar que coincidan con «Quispe»",
    );
    expect(content).toContain("Limpiar búsqueda");
  });

  test("un error al cargar nunca se muestra como una lista vacía", () => {
    const content = text(list(null));
    expect(content).toContain("No se pudieron cargar los pedidos por cobrar");
    expect(content).toContain("Reintentar");
    expect(content).not.toContain("No hay pedidos por cobrar.");
  });

  test("el filtro ofrece los cinco estados", () => {
    const html = list(listResult([row()]));
    for (const label of [
      "Todos",
      "Pendiente",
      "Pago parcial",
      "Pagado de más",
      "Por emitir comprobante",
    ])
      expect(html).toContain(`>${label}</option>`);
  });

  test("en el celular hay Cargar más solo si faltan pedidos", () => {
    const rows = Array.from({ length: 20 }, (_, i) =>
      row({ id: `o${i}`, externalRef: `web-${i}` }),
    );
    expect(text(list(listResult(rows, { totalRows: 45 })))).toContain(
      "Cargar más",
    );
    expect(text(list(listResult(rows.slice(0, 3))))).not.toContain(
      "Cargar más",
    );
  });
});

describe("pantalla de cobro", () => {
  test("un abono de 400.00 sobre 578.00 muestra Saldo después del abono y Registrar abono", () => {
    const content = text(collect(partialView(), { initialAmount: "400.00" }));
    expect(content).toContain("Saldo después del abono: S/ 178.00");
    expect(content).toContain("Registrar abono · S/ 400.00");
    expect(content).toContain(
      "Es un abono: no emite comprobante ni descuenta stock",
    );
    expect(content).not.toContain("Confirmar pago");
  });

  test("en un abono el pie muestra el monto y el saldo después, nunca el total", () => {
    const content = text(collect(partialView(), { initialAmount: "400" }));
    const footer = content.slice(content.indexOf("Abono Saldo después"));
    expect(footer).toContain("Saldo después del abono: S/ 178.00 S/ 400.00");
    expect(footer).not.toContain("978.00");
  });

  test("el comprobante se contrae en un abono y conserva el RUC", () => {
    const abono = collect(partialView(), { initialAmount: "400" });
    expect(text(abono)).toContain(
      "Comprobante: se emite con el pago que salda el pedido",
    );
    expect(abono).not.toContain('aria-label="Comprobante"');
    const settle = collect(partialView());
    expect(settle).toContain('aria-label="Comprobante"');
    expect(text(settle)).toContain(
      "Salda el pedido: se emitirá el comprobante y se descontará el stock",
    );
    expect(text(settle)).toContain("Pago final");
    expect(text(settle)).toContain("Confirmar pago · S/ 578.00");
  });

  test("las líneas muestran descripción, modificadores y Obs, sin costos de una línea de la integración", () => {
    const content = text(collect(orderView()));
    expect(content).toContain("Evento del sábado · Entrega 15:00");
    expect(content).toContain("· Punto de cocción: Bien cocido");
    expect(content).toContain("Obs: sin cebolla");
    expect(content).toContain("Total del pedido S/ 978.00");
    expect(content).toContain("Pagado S/ 0.00");
    expect(content).toContain("Saldo S/ 978.00");
  });

  test("muestra el vendedor sin cambiarlo al cobrar", () => {
    expect(text(collect(orderView()))).toContain("Sin vendedor asignado");
    expect(
      text(collect(orderView({ seller: { id: "u1", name: "Ana Torres" } }))),
    ).toContain("Vendedor: Ana Torres");
  });

  test("un pedido con abonos de cajas ya cerradas muestra el aviso y deja cobrar", () => {
    const html = collect(
      partialView().hasClosedShiftAbonos
        ? partialView()
        : { ...partialView(), hasClosedShiftAbonos: true },
    );
    expect(text(html)).toContain(
      "Este pedido tiene abonos de cajas ya cerradas. Confirma con el cliente lo pagado antes de cobrar",
    );
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*type="submit"/);
    expect(text(collect(partialView()))).not.toContain("cajas ya cerradas");
  });

  test("sin caja abierta deshabilita el cobro", () => {
    const html = collect(partialView(), { cashShift: null });
    expect(text(html)).toContain("Abre la caja para cobrar");
    expect(html).toContain('href="/dashboard/cash_shifts"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Confirmar pago/);
  });

  test("un vendedor no cobra en efectivo", () => {
    const html = collect(partialView(), { canCollectCash: false });
    expect(html).not.toContain(">Efectivo<");
    expect(html).not.toContain(">Combinado<");
    expect(html).toContain("Yape / Plin");
  });

  test("Por emitir comprobante abre el modo emisión sin monto ni medio de pago", () => {
    const view = orderView({ paid: 978, balance: 0, state: "zero_balance" });
    const html = collect(view);
    const content = text(html);
    expect(content).toContain("Sin monto por cobrar");
    expect(content).toContain("Emitir comprobante · S/ 978.00");
    expect(content).toContain("Saldo S/ 0.00");
    expect(html).not.toContain("Monto a cobrar");
    expect(html).not.toContain('aria-label="Medio de pago"');
    expect(html).toContain('aria-label="Comprobante"');
    // Un solo paso en el celular: nada oculto ni «Continuar al pago».
    expect(content).not.toContain("Continuar al pago");
  });

  test("con total 0.00 boleta y factura quedan deshabilitadas", () => {
    const view = orderView({
      total: 0,
      paid: 0,
      balance: 0,
      state: "zero_balance",
      lines: [],
    });
    const html = collect(view);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Boleta/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Factura/);
    expect(text(html)).toContain(
      "Un comprobante electrónico no puede ser de S/ 0.00",
    );
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Nota de venta/);
  });

  test("oculta Cobrar en un pedido pagado de más y explica qué hacer", () => {
    const view = orderView({
      total: 350,
      paid: 400,
      balance: -50,
      state: "overpaid",
    });
    const html = collect(view);
    const content = text(html);
    expect(content).toContain("Pagado de más: S/ 50.00");
    expect(content).toContain("No entregues dinero desde la caja");
    expect(html).not.toContain('type="submit"');
  });

  test("un cobro sin respuesta bloquea Cobrar hasta consultar", () => {
    const html = collect(partialView(), {
      initialUncertain: { kind: "collect", collectionId: "c-1" },
    });
    expect(text(html)).toContain(
      "No sabemos si el pago se registró. Consulta antes de volver a cobrar",
    );
    expect(text(html)).toContain("Consultar estado del pago");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Confirmar pago/);
  });

  test("una emisión sin respuesta ofrece Consultar estado del comprobante", () => {
    const view = orderView({ paid: 978, balance: 0, state: "zero_balance" });
    const content = text(
      collect(view, {
        initialUncertain: { kind: "emit", collectionId: "c-2" },
      }),
    );
    expect(content).toContain(
      "No sabemos si el comprobante se emitió. Consulta antes de volver a emitir",
    );
    expect(content).toContain("Consultar estado del comprobante");
  });

  test("la flecha vuelve al origen y conserva la consulta de la lista", () => {
    const fromList = collect(partialView(), {
      listQuery: { search: "web", page: 2 },
    });
    expect(fromList).toContain('aria-label="Volver a Pedidos por cobrar"');
    expect(fromList).toContain(
      'href="/dashboard/pending_orders?search=web&amp;page=2"',
    );
    const fromDetail = collect(partialView(), { origin: "detail" });
    expect(fromDetail).toContain('aria-label="Volver al pedido"');
  });

  test("las pantallas de resultado dicen Abono registrado, Pago confirmado y Comprobante emitido", () => {
    const show = (
      result: React.ComponentProps<typeof CollectionResultView>["result"],
    ) =>
      text(
        renderToStaticMarkup(
          <CollectionResultView
            result={result}
            total={978}
            methodLabel="Yape / Plin"
            listQuery={{}}
            print={vi.fn()}
          />,
        ),
      );
    const abono = show(abonoResult);
    expect(abono).toContain("Abono registrado");
    expect(abono).toContain("Saldo restante S/ 578.00");
    expect(abono).toContain("Volver a Pedidos por cobrar");
    expect(abono).toContain("Ver pedido");
    expect(abono).not.toContain("Imprimir Comprobante");

    const settled = show({
      kind: "settled",
      orderId: "o",
      documentId: "d",
      documentType: "receipt",
      total: 978,
    });
    expect(settled).toContain("Pago confirmado");
    expect(settled).toContain("Imprimir Comprobante");

    const emitted = show({
      kind: "emitted",
      orderId: "o",
      documentId: "d",
      documentType: "receipt",
      total: 978,
    });
    expect(emitted).toContain("Comprobante emitido");
    expect(emitted).toContain("Imprimir Comprobante");
  });
});
