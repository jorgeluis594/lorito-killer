import { describe, expect, test } from "vitest";
import {
  attemptAfter,
  attemptFor,
  checkCollectionAmount,
  collectionFooter,
  collectionModeNote,
  describeCollectionFailure,
  isUnknownOutcome,
  soles,
  stockFailureMessage,
} from "../use-cases/describe-collection";
import {
  collectibleBalanceText,
  collectibleRowAction,
  collectibleStateLabel,
  collectibleSummaryLines,
  emptyCollectibleText,
  loadedAtText,
} from "../use-cases/describe-collectible-list";
import { collectionFailure } from "../collection-schema";

const S = soles;
const pending = { state: "partial" as const, balance: 578 };

describe("checkCollectionAmount", () => {
  test("un monto menor que el saldo es un abono y el saldo exacto salda", () => {
    expect(checkCollectionAmount(pending, "400.00").mode).toBe("abono");
    expect(checkCollectionAmount(pending, "578").mode).toBe("settle");
  });

  test("rechaza cero, vacío, más que el saldo y más de dos decimales", () => {
    for (const text of ["0", "", "578.01", "-5", "10.123", "abc"]) {
      const check = checkCollectionAmount(pending, text);
      expect(check.mode).toBeNull();
      expect(check.error).toBe(
        `El monto debe ser mayor que ${S(0)} y no mayor que el saldo (${S(578)})`,
      );
    }
  });

  test("un pedido por emitir comprobante no pide monto", () => {
    expect(
      checkCollectionAmount({ state: "zero_balance", balance: 0 }, "").mode,
    ).toBe("emit");
  });
});

describe("pie de la pantalla de cobro", () => {
  test("en un abono el pie muestra el monto y el saldo después, nunca el total", () => {
    const footer = collectionFooter({
      mode: "abono",
      methodLabel: "Efectivo",
      amount: 400,
      balance: 578,
      total: 978,
    });
    expect(footer.label).toBe("Abono · Efectivo");
    expect(footer.amountText).toBe(S(400));
    expect(footer.caption).toBe(`Saldo después del abono: ${S(178)}`);
    expect(footer.button).toBe(`Registrar abono · ${S(400)}`);
    expect(JSON.stringify(footer)).not.toContain("978");
  });

  test("el pago que salda dice Pago final y Salda el pedido", () => {
    const footer = collectionFooter({
      mode: "settle",
      methodLabel: "Yape / Plin",
      amount: 578,
      balance: 578,
      total: 978,
    });
    expect(footer).toMatchObject({
      label: "Pago final · Yape / Plin",
      caption: "Salda el pedido",
      button: `Confirmar pago · ${S(578)}`,
    });
  });

  test("la emisión muestra Sin monto por cobrar y el total del comprobante", () => {
    const footer = collectionFooter({
      mode: "emit",
      methodLabel: null,
      amount: 0,
      balance: 0,
      total: 978,
    });
    expect(footer.label).toBe("Sin monto por cobrar");
    expect(footer.button).toBe(`Emitir comprobante · ${S(978)}`);
  });

  test("la línea del modo anuncia qué hará el pago", () => {
    expect(collectionModeNote("abono")).toBe(
      "Es un abono: no emite comprobante ni descuenta stock",
    );
    expect(collectionModeNote("settle")).toBe(
      "Salda el pedido: se emitirá el comprobante y se descontará el stock",
    );
    expect(collectionModeNote(null)).toBeNull();
  });
});

describe("rechazos del cobro", () => {
  const total = collectionFailure(
    "total_changed",
    `El total del pedido cambió a ${S(1021)}. El saldo ahora es ${S(621)}`,
    { total: 1021, balance: 621 },
  );

  test("con el total cambiado ofrece Usar el saldo cuando iba a saldar y no cambia el monto", () => {
    const feedback = describeCollectionFailure(total, {
      kind: "collect",
      attemptedAmount: 578,
      viewBalance: 578,
      canAdjustStock: true,
    });
    expect(feedback.useBalance).toBe(621);
    expect(feedback.message).toBe(
      `${total.message}. ${S(578)} ahora sería un abono. Para saldar, cobra ${S(621)}`,
    );
    expect(feedback.amountError).toBeUndefined();
    expect(feedback.reload).toBe(true);
  });

  test("ofrece Usar el saldo también cuando el abono escrito supera el saldo nuevo", () => {
    const lower = collectionFailure(
      "total_changed",
      `El total del pedido cambió a ${S(900)}. El saldo ahora es ${S(300)}`,
      { total: 900, balance: 300 },
    );
    const feedback = describeCollectionFailure(lower, {
      kind: "collect",
      attemptedAmount: 400,
      viewBalance: 578,
      canAdjustStock: true,
    });
    expect(feedback.useBalance).toBe(300);
    expect(feedback.amountError).toBe(
      `El monto debe ser mayor que ${S(0)} y no mayor que el saldo (${S(300)})`,
    );
  });

  test("un abono menor que el saldo nuevo solo avisa el total nuevo", () => {
    const feedback = describeCollectionFailure(total, {
      kind: "collect",
      attemptedAmount: 100,
      viewBalance: 578,
      canAdjustStock: true,
    });
    expect(feedback.useBalance).toBeUndefined();
    expect(feedback.message).toBe(total.message);
  });

  test("al emitir con el total cambiado ofrece Cobrar el saldo", () => {
    const emit = collectionFailure(
      "total_changed",
      `El total del pedido cambió a ${S(1021)}. Ahora tiene saldo ${S(43)}`,
      { total: 1021, balance: 43 },
    );
    const feedback = describeCollectionFailure(emit, {
      kind: "emit",
      attemptedAmount: 0,
      viewBalance: 0,
      canAdjustStock: true,
    });
    expect(feedback.offerCollect).toBe(true);
    expect(feedback.message).toContain("Ahora tiene saldo");
  });

  test("sin saldo ofrece Emitir comprobante y un pedido pagado enlaza su comprobante", () => {
    const zero = describeCollectionFailure(
      collectionFailure(
        "zero_balance",
        "Este pedido ya no tiene saldo. Emite su comprobante",
      ),
      {
        kind: "collect",
        attemptedAmount: 5,
        viewBalance: 5,
        canAdjustStock: true,
      },
    );
    expect(zero.offerEmit).toBe(true);
    const paid = describeCollectionFailure(
      collectionFailure("already_paid", "Este pedido ya está pagado", {
        documentId: "doc-1",
      }),
      {
        kind: "collect",
        attemptedAmount: 5,
        viewBalance: 5,
        canAdjustStock: true,
      },
    );
    expect(paid.documentId).toBe("doc-1");
  });

  test("sin caja abierta enlaza a Caja chica", () => {
    const feedback = describeCollectionFailure(
      collectionFailure("no_cash_shift", "Abre la caja para cobrar"),
      {
        kind: "collect",
        attemptedAmount: 5,
        viewBalance: 5,
        canAdjustStock: true,
      },
    );
    expect(feedback.openCashShiftLink).toBe(true);
  });

  const stock = { productName: "Limonada", available: 2, required: 5 };
  test("falta de stock termina según el modo y según stock:create", () => {
    expect(stockFailureMessage(stock, "collect", true)).toBe(
      "No hay stock suficiente de Limonada (disponible 2, se necesitan 5). Registra un «Nuevo ajuste» de tipo «Incremento» en Movimientos de stock y vuelve a cobrar",
    );
    expect(stockFailureMessage(stock, "emit", true)).toMatch(
      /vuelve a emitir el comprobante$/,
    );
    expect(stockFailureMessage(stock, "collect", false)).toBe(
      "No hay stock suficiente de Limonada (disponible 2, se necesitan 5). Pide a un cajero o administrador que registre el ajuste",
    );
  });

  test("una respuesta sin reason es un estado desconocido", () => {
    expect(isUnknownOutcome({ success: false })).toBe(true);
    expect(isUnknownOutcome({ success: false, reason: "stock" })).toBe(false);
    expect(isUnknownOutcome({ success: true })).toBe(false);
  });
});

describe("lista de pedidos por cobrar", () => {
  test("el saldo muestra S/ 0.00 por emitir comprobante y — pagado de más", () => {
    expect(collectibleBalanceText({ state: "partial", balance: 578 })).toBe(
      S(578),
    );
    expect(collectibleBalanceText({ state: "zero_balance", balance: 0 })).toBe(
      S(0),
    );
    expect(collectibleBalanceText({ state: "overpaid", balance: -50 })).toBe(
      "—",
    );
  });

  test("el estado de pagado de más lleva lo que sobra", () => {
    expect(
      collectibleStateLabel({ state: "overpaid", total: 350, paid: 400 }),
    ).toBe(`Pagado de más: ${S(50)}`);
    expect(
      collectibleStateLabel({ state: "zero_balance", total: 5, paid: 5 }),
    ).toBe("Por emitir comprobante");
  });

  test("la acción de cada fila depende del estado", () => {
    expect(collectibleRowAction({ state: "pending" }).kind).toBe("collect");
    expect(collectibleRowAction({ state: "partial" }).kind).toBe("collect");
    expect(collectibleRowAction({ state: "zero_balance" })).toMatchObject({
      kind: "emit",
      label: "Emitir comprobante",
    });
    expect(collectibleRowAction({ state: "overpaid" })).toMatchObject({
      kind: "none",
      note: "No cobrar · avisa al administrador",
    });
  });

  test("el resumen separa saldo por cobrar, abonos sin saldar y pagado de más", () => {
    const lines = collectibleSummaryLines({
      balanceDue: 578,
      balanceDueCount: 1,
      unsettledAbonos: 800,
      overpaid: 50,
      overpaidCount: 1,
    });
    expect(lines.map((l) => l.text)).toEqual([
      `Saldo por cobrar ${S(578)} · 1 pedido`,
      `Abonos recibidos sin saldar ${S(800)}`,
      `Pagado de más ${S(50)} · 1 pedido`,
    ]);
    expect(lines[2].hint).toBe(
      "Dinero recibido de más; no se volverá venta hasta resolverse",
    );
  });

  test("sin pagado de más el resumen muestra dos líneas y pluraliza los pedidos", () => {
    const lines = collectibleSummaryLines({
      balanceDue: 3450,
      balanceDueCount: 7,
      unsettledAbonos: 0,
      overpaid: 0,
      overpaidCount: 0,
    });
    expect(lines).toHaveLength(2);
    expect(lines[0].text).toBe(`Saldo por cobrar ${S(3450)} · 7 pedidos`);
  });

  test("el vacío nombra la integración configurada o usa el texto genérico", () => {
    expect(emptyCollectibleText("Tienda Web")).toBe(
      "No hay pedidos por cobrar. Aquí aparecen los pedidos de Tienda Web pendientes de pago o de comprobante",
    );
    expect(emptyCollectibleText(null)).toContain("la integración externa");
  });

  test("la hora de carga se lee en la hora de Lima", () => {
    expect(loadedAtText(new Date("2026-12-20T15:40:00Z"))).toBe(
      "Actualizado a las 10:40",
    );
  });
});

describe("intentos de cobro", () => {
  const ids = () => {
    let n = 0;
    return () => `id-${++n}`;
  };

  test("reenviar el mismo intento reutiliza su collectionId", () => {
    const makeId = ids();
    const first = attemptFor(null, "collect", makeId);
    const retry = attemptFor(
      attemptAfter(first, { success: false }),
      "collect",
      makeId,
    );
    expect(retry.collectionId).toBe(first.collectionId);
  });

  test("un rechazo con reason o un cobro hecho cierran el intento y el siguiente usa otro collectionId", () => {
    const makeId = ids();
    const first = attemptFor(null, "collect", makeId);
    expect(
      attemptAfter(first, { success: false, reason: "total_changed" }),
    ).toBeNull();
    expect(attemptAfter(first, { success: true })).toBeNull();
    expect(attemptFor(null, "collect", makeId).collectionId).not.toBe(
      first.collectionId,
    );
  });

  test("emitir tras un intento de cobrar abre otro intento", () => {
    const makeId = ids();
    const collect = attemptFor(null, "collect", makeId);
    expect(attemptFor(collect, "emit", makeId).collectionId).not.toBe(
      collect.collectionId,
    );
  });
});
