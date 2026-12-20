import { describe, expect, test } from "vitest";
import { summarizeCollectibleOrders } from "@/order/use-cases/summarize-collectible-orders";

describe("summarizeCollectibleOrders", () => {
  test("el resumen separa saldo por cobrar, abonos sin saldar y pagado de más", () => {
    const summary = summarizeCollectibleOrders([
      { total: "978.00", paid: "400.00" }, // pago parcial
      { total: "400.00", paid: "400.00" }, // por emitir comprobante
      { total: "350.00", paid: "400.00" }, // pagado de más
    ]);
    expect(summary).toEqual({
      balanceDue: 578,
      balanceDueCount: 1,
      unsettledAbonos: 800,
      overpaid: 50,
      overpaidCount: 1,
    });
  });

  test("suma importes con decimales sin error de redondeo", () => {
    const summary = summarizeCollectibleOrders([
      { total: "978.00", paid: "100.10" },
      { total: "978.00", paid: "200.20" },
      { total: "0.30", paid: "0.10" },
    ]);
    expect(summary.balanceDue).toBe(1655.9);
    expect(summary.unsettledAbonos).toBe(300.4);
    expect(summary.balanceDueCount).toBe(3);
  });

  test("un saldo negativo nunca baja el saldo por cobrar", () => {
    const summary = summarizeCollectibleOrders([
      { total: "100.00", paid: "0.00" },
      { total: "350.00", paid: "400.00" },
    ]);
    expect(summary.balanceDue).toBe(100);
    expect(summary.balanceDueCount).toBe(1);
    expect(summary.overpaid).toBe(50);
  });

  test("un pedido de total cero sin pagos no suma nada y no cuenta como saldo", () => {
    expect(summarizeCollectibleOrders([{ total: 0, paid: 0 }])).toEqual({
      balanceDue: 0,
      balanceDueCount: 0,
      unsettledAbonos: 0,
      overpaid: 0,
      overpaidCount: 0,
    });
  });
});
