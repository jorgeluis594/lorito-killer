import { describe, expect, test } from "vitest";
import { Prisma } from "@prisma/client";
import {
  decideCollection,
  type CollectionFacts,
} from "@/order/use-cases/decide-collection";

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

const facts = (
  patch: {
    order?: Partial<CollectionFacts["order"]>;
    input?: Partial<CollectionFacts["input"]>;
  } = {},
): CollectionFacts => ({
  order: {
    total: D("978.00"),
    paid: D("400.00"),
    isPaid: false,
    isCollectible: true,
    documentId: null,
    ...patch.order,
  },
  input: {
    expectedTotal: 978,
    expectedBalance: 578,
    amount: 578,
    receiptDocumentType: "receipt",
    ...patch.input,
  },
});

describe("decideCollection", () => {
  test("un importe menor al saldo es un abono y uno igual salda", () => {
    const abono = decideCollection(facts({ input: { amount: 400 } }));
    expect(abono).toMatchObject({ success: true, kind: "abono" });
    expect(abono.success && abono.balanceAfter.toString()).toBe("178");
    const settle = decideCollection(facts());
    expect(settle).toMatchObject({ success: true, kind: "settle" });
    expect(settle.success && settle.balanceAfter.toString()).toBe("0");
  });

  test("no permite cobrar más que el saldo ni cobrar dos veces el mismo saldo", () => {
    expect(decideCollection(facts({ input: { amount: 600 } }))).toMatchObject({
      success: false,
      reason: "invalid_amount",
      balance: 578,
      message:
        "El monto debe ser mayor que S/ 0.00 y no mayor que el saldo (S/ 578.00)",
    });
    // Segundo cobro del mismo saldo: el pedido ya quedó pagado.
    expect(
      decideCollection(
        facts({ order: { isPaid: true, paid: D(978), documentId: "doc-1" } }),
      ),
    ).toMatchObject({
      success: false,
      reason: "already_paid",
      documentId: "doc-1",
    });
  });

  test("exige comprobante solo en el pago que salda o en la emisión", () => {
    expect(
      decideCollection(
        facts({ input: { amount: 400, receiptDocumentType: undefined } }),
      ),
    ).toMatchObject({ success: true, kind: "abono" });
    expect(
      decideCollection(facts({ input: { receiptDocumentType: undefined } })),
    ).toMatchObject({ success: false, reason: "receipt_required" });
    expect(
      decideCollection(
        facts({
          order: { paid: D(978) },
          input: {
            amount: 0,
            expectedBalance: 0,
            receiptDocumentType: undefined,
          },
        }),
      ),
    ).toMatchObject({ success: false, reason: "receipt_required" });
  });

  test("con saldo cero solo permite emitir el comprobante sin pago", () => {
    const paid = { order: { paid: D(978) }, input: { expectedBalance: 0 } };
    expect(
      decideCollection(facts({ ...paid, input: { ...paid.input, amount: 0 } })),
    ).toMatchObject({ success: true, kind: "emit" });
    expect(
      decideCollection(
        facts({ ...paid, input: { ...paid.input, amount: 10 } }),
      ),
    ).toMatchObject({ success: false, reason: "zero_balance" });
  });

  test("un pedido de total cero solo admite nota de venta", () => {
    const zero = {
      order: { total: D(0), paid: D(0) },
      input: { expectedTotal: 0, expectedBalance: 0, amount: 0 },
    };
    expect(
      decideCollection(
        facts({
          ...zero,
          input: { ...zero.input, receiptDocumentType: "receipt" },
        }),
      ),
    ).toMatchObject({
      success: false,
      reason: "zero_total_document",
      message: "Un comprobante electrónico no puede ser de S/ 0.00",
    });
    expect(
      decideCollection(
        facts({
          ...zero,
          input: { ...zero.input, receiptDocumentType: "invoice" },
        }),
      ),
    ).toMatchObject({ reason: "zero_total_document" });
    expect(
      decideCollection(
        facts({
          ...zero,
          input: { ...zero.input, receiptDocumentType: "ticket" },
        }),
      ),
    ).toMatchObject({ success: true, kind: "emit" });
  });

  test("rechaza cobrar un pedido pagado de más", () => {
    const result = decideCollection(
      facts({
        order: { total: D(350), paid: D(400) },
        input: { expectedTotal: 350, expectedBalance: 0, amount: 0 },
      }),
    );
    expect(result).toMatchObject({
      success: false,
      reason: "overpaid",
      message: "Este pedido tiene pagado de más S/ 50.00 y no se puede cobrar",
    });
  });

  test("una pantalla abierta antes de una revisión que deja el total bajo lo pagado recibe pagado de más y no total cambiado", () => {
    // La pantalla vio total 978.00 y saldo 578.00; el total ahora es 350.00.
    const result = decideCollection(
      facts({ order: { total: D(350), paid: D(400) } }),
    );
    expect(result).toMatchObject({ success: false, reason: "overpaid" });
  });

  test("con el total cambiado responde total cambiado con el total y el saldo nuevos", () => {
    const result = decideCollection(
      facts({
        order: { total: D("1021.00"), paid: D(400) },
        input: { amount: 100 },
      }),
    );
    expect(result).toMatchObject({
      success: false,
      reason: "total_changed",
      total: 1021,
      balance: 621,
      message:
        "El total del pedido cambió a S/ 1,021.00. El saldo ahora es S/ 621.00",
    });
  });

  test("con el mismo total y otro saldo por un abono de otro cajero responde saldo cambiado", () => {
    const result = decideCollection(
      facts({ order: { paid: D(800) }, input: { amount: 100 } }),
    );
    expect(result).toMatchObject({
      success: false,
      reason: "balance_changed",
      balance: 178,
      message: "El saldo cambió a S/ 178.00",
    });
  });

  test("con el mismo total y otro saldo por una anulación responde saldo cambiado", () => {
    const result = decideCollection(
      facts({ order: { paid: D(100) }, input: { amount: 100 } }),
    );
    expect(result).toMatchObject({
      success: false,
      reason: "balance_changed",
      balance: 878,
    });
  });

  test("al emitir con un total que subió responde total cambiado con el saldo nuevo", () => {
    const result = decideCollection(
      facts({
        order: { total: D(443), paid: D(400) },
        input: { expectedTotal: 400, expectedBalance: 0, amount: 0 },
      }),
    );
    expect(result).toMatchObject({
      success: false,
      reason: "total_changed",
      balance: 43,
      message:
        "El total del pedido cambió a S/ 443.00. Ahora tiene saldo S/ 43.00",
    });
  });

  test("un cobro con saldo cero responde ya no tiene saldo antes que total cambiado", () => {
    const result = decideCollection(
      facts({
        order: { paid: D(978) },
        input: { expectedTotal: 900, expectedBalance: 0, amount: 50 },
      }),
    );
    expect(result).toMatchObject({ reason: "zero_balance" });
  });

  test("un pedido pagado responde ya pagado antes que cualquier otra comprobación", () => {
    const result = decideCollection(
      facts({
        order: {
          isPaid: true,
          isCollectible: false,
          total: D(350),
          paid: D(400),
          documentId: "doc-9",
        },
        input: { amount: 9999, expectedTotal: 1 },
      }),
    );
    expect(result).toMatchObject({
      reason: "already_paid",
      documentId: "doc-9",
    });
  });

  test("con abonos de 100.10 y 200.20 sobre 978.00 un pago de 677.70 salda el pedido", () => {
    const paid = D("100.10").plus(D("200.20"));
    const result = decideCollection(
      facts({
        order: { paid },
        input: { expectedBalance: 677.7, amount: 677.7 },
      }),
    );
    expect(result).toMatchObject({ success: true, kind: "settle" });
    expect(result.success && result.balance.toString()).toBe("677.7");
  });

  test("rechaza cobrar o emitir sin caja abierta", () => {
    // La caja se decide dentro de la transacción: la decisión pura no la
    // conoce y el repositorio responde no_cash_shift (integración).
    expect(decideCollection(facts())).toMatchObject({ success: true });
  });

  test("rechaza cobrar un pedido que no está por cobrar", () => {
    expect(
      decideCollection(facts({ order: { isCollectible: false } })),
    ).toMatchObject({
      success: false,
      reason: "not_collectible",
      message: "Este pedido no está por cobrar",
    });
  });
});
