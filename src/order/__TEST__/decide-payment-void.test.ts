import { describe, expect, test } from "vitest";
import { decidePaymentVoid } from "@/order/use-cases/decide-payment-void";
import { PAYMENT_VOID_MESSAGES } from "@/order/payment-void-schema";

const base = {
  reason: "monto mal digitado",
  order: { paymentStatus: "PARTIAL" as const, hasDocument: false },
  payment: { voidedAt: null as Date | null },
  shiftStatus: "OPEN" as const,
};

describe("decidePaymentVoid", () => {
  test("anula un abono vigente de un pedido no pagado con la caja abierta", () => {
    expect(decidePaymentVoid(base)).toEqual({ success: true });
    expect(
      decidePaymentVoid({
        ...base,
        order: { paymentStatus: "PENDING", hasDocument: false },
      }),
    ).toEqual({ success: true });
  });

  test("no anula con la caja del abono cerrada", () => {
    expect(decidePaymentVoid({ ...base, shiftStatus: "CLOSED" })).toEqual({
      success: false,
      reason: "shift_closed",
      message: PAYMENT_VOID_MESSAGES.shift_closed,
    });
    expect(decidePaymentVoid({ ...base, shiftStatus: null })).toMatchObject({
      reason: "shift_closed",
    });
  });

  test("no anula un abono de un pedido pagado ni uno ya anulado", () => {
    expect(
      decidePaymentVoid({
        ...base,
        order: { paymentStatus: "PAID", hasDocument: false },
      }),
    ).toMatchObject({ success: false, reason: "order_paid" });
    expect(
      decidePaymentVoid({
        ...base,
        order: { paymentStatus: "PARTIAL", hasDocument: true },
      }),
    ).toMatchObject({ reason: "order_paid" });
    expect(
      decidePaymentVoid({ ...base, payment: { voidedAt: new Date() } }),
    ).toMatchObject({ success: false, reason: "already_voided" });
    // Un reintento de un abono ya anulado responde igual aunque el pedido se haya pagado después.
    expect(
      decidePaymentVoid({
        ...base,
        order: { paymentStatus: "PAID", hasDocument: true },
        payment: { voidedAt: new Date() },
        shiftStatus: "CLOSED",
      }),
    ).toMatchObject({ reason: "already_voided" });
  });

  test("rechaza un motivo de menos de 10 caracteres", () => {
    expect(decidePaymentVoid({ ...base, reason: "corto" })).toMatchObject({
      success: false,
      reason: "reason_too_short",
      message: "Escribe el motivo (al menos 10 caracteres)",
    });
    expect(
      decidePaymentVoid({ ...base, reason: "   corto    " }),
    ).toMatchObject({ reason: "reason_too_short" });
  });
});
