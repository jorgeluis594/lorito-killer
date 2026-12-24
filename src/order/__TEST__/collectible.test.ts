import { describe, expect, test } from "vitest";
import { Prisma } from "@prisma/client";
import { collectibleOrderWhere, collectibleState } from "@/order/collectible";
import {
  currentPaymentWhere,
  isCurrentPayment,
} from "@/order/current-payments";

const d = (value: string) => new Prisma.Decimal(value);
const state = (total: string, paid: string, hasDocument = false) =>
  collectibleState({ total: d(total), paid: d(paid), hasDocument });

describe("collectibleState", () => {
  test("deriva pendiente, parcial, pagado de más, por emitir y pagado de total y pagos vigentes", () => {
    expect(state("100.00", "0")).toBe("pending");
    expect(state("100.00", "40.00")).toBe("partial");
    expect(state("100.00", "100.00")).toBe("zero_balance");
    expect(state("100.00", "100.01")).toBe("overpaid");
    expect(state("100.00", "100.00", true)).toBe("paid");
    expect(state("0", "0", true)).toBe("paid");
  });

  test("un pedido de total cero sin pagos está por emitir comprobante", () => {
    expect(state("0", "0")).toBe("zero_balance");
    expect(state("0.00", "0.00")).toBe("zero_balance");
  });

  test("suma decimales sin error de coma flotante", () => {
    const paid = d("100.10").plus(d("200.20")).plus(d("677.70"));
    expect(
      collectibleState({ total: d("978.00"), paid, hasDocument: false }),
    ).toBe("zero_balance");
    expect(
      collectibleState({
        total: d("0.30"),
        paid: d("0.10").plus(d("0.20")),
        hasDocument: false,
      }),
    ).toBe("zero_balance");
  });

  test("un pagado de más con documento sigue siendo pagado", () => {
    expect(state("10.00", "15.00", true)).toBe("paid");
  });
});

describe("collectibleOrderWhere", () => {
  test("filtra por empresa, referencia externa, sin sesión, sin documento y ni anulado ni completado", () => {
    expect(collectibleOrderWhere("company-1")).toEqual({
      companyId: "company-1",
      externalRef: { not: null },
      tableSession: null,
      documents: { none: {} },
      status: { notIn: ["CANCELLED", "COMPLETED"] },
    });
  });
});

describe("pagos vigentes", () => {
  test("un pago es vigente mientras no tenga fecha de anulación", () => {
    expect(currentPaymentWhere).toEqual({ voidedAt: null });
    expect(isCurrentPayment({ voidedAt: null })).toBe(true);
    expect(isCurrentPayment({})).toBe(true);
    expect(isCurrentPayment({ voidedAt: new Date() })).toBe(false);
  });
});
