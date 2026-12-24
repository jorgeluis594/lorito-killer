import { describe, expect, test } from "vitest";
import { buildPayments } from "@/order/use-cases/build-payments";

const base = { cashShiftId: "shift-1" };

describe("buildPayments", () => {
  test("el vuelto se calcula sobre el monto del abono", () => {
    const result = buildPayments(
      { ...base, method: "cash", cashReceived: 500 },
      400,
      true,
    );
    expect(result).toEqual({
      success: true,
      data: [
        {
          amount: 400,
          cashShiftId: "shift-1",
          method: "cash",
          received_amount: 500,
          change: 100,
        },
      ],
    });
  });

  test("el efectivo recibido debe cubrir el monto a cobrar", () => {
    expect(
      buildPayments(
        { ...base, method: "cash", cashReceived: 399.9 },
        400,
        true,
      ),
    ).toMatchObject({ success: false });
    expect(
      buildPayments({ ...base, method: "cash", cashReceived: 500 }, 400, false),
    ).toMatchObject({ success: false });
  });

  test("el combinado debe sumar el monto a cobrar", () => {
    const contributions = {
      cash: 100,
      debit_card: 200,
      credit_card: 0,
      wallet: 0,
    };
    expect(
      buildPayments(
        { ...base, method: "combine", contributions, cashReceived: 150 },
        300,
        true,
      ),
    ).toMatchObject({
      success: true,
      data: [
        { method: "cash", amount: 100, received_amount: 150, change: 50 },
        { method: "debit_card", amount: 200 },
      ],
    });
    expect(
      buildPayments({ ...base, method: "combine", contributions }, 350, true),
    ).toMatchObject({
      success: false,
      message: "La suma de los pagos debe coincidir con el total",
    });
    expect(
      buildPayments(
        {
          ...base,
          method: "combine",
          contributions: { ...contributions, debit_card: 0, cash: 300 },
        },
        300,
        true,
      ),
    ).toMatchObject({
      success: false,
      message: "El pago combinado requiere al menos dos medios.",
    });
  });

  test("una billetera exige el nombre y guarda el código de operación", () => {
    expect(
      buildPayments({ ...base, method: "wallet" }, 100, true),
    ).toMatchObject({ success: false });
    expect(
      buildPayments(
        {
          ...base,
          method: "wallet",
          wallet: { name: "Yape", operationCode: "123" },
        },
        100,
        true,
      ),
    ).toMatchObject({
      success: true,
      data: [{ method: "wallet", name: "Yape", operationCode: "123" }],
    });
  });

  test("el combinado sin importes se rechaza", () => {
    expect(
      buildPayments({ ...base, method: "combine" }, 100, true),
    ).toMatchObject({ success: false });
  });
});
