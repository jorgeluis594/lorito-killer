import { describe, expect, test } from "vitest";
import {
  saleDateFilter,
  salesOrderStatusFilter,
} from "@/order/use-cases/sales-order-status-filter";

const paid = {
  status: { not: "CANCELLED" },
  OR: [{ paymentStatus: "PAID" }, { status: "COMPLETED" }],
};
const range = { gte: new Date("2026-10-09"), lte: new Date("2026-10-10") };

describe("salesOrderStatusFilter", () => {
  test("paid cuenta cobradas y conserva COMPLETED histórico", () => {
    expect(salesOrderStatusFilter("paid")).toEqual(paid);
  });

  test("paid con rango ubica la venta por la fecha del cobro", () => {
    expect(salesOrderStatusFilter("paid", range)).toEqual({
      AND: [paid, saleDateFilter(range)],
    });
    expect(saleDateFilter(range)).toEqual({
      OR: [
        { paidAt: range },
        {
          paidAt: null,
          OR: [
            { payments: { some: { createdAt: range } } },
            { payments: { none: {} }, createdAt: range },
          ],
        },
      ],
    });
  });

  test("un pedido con abonos en dos días cuenta una sola vez con la fecha del pago que salda", () => {
    const filter = saleDateFilter(range);
    // La fecha del pago que salda (paidAt) es la única que ubica la venta:
    // la rama por fecha de pagos solo aplica a pedidos sin paidAt.
    const [byPaidAt, legacy] = filter.OR as Array<Record<string, unknown>>;
    expect(byPaidAt).toEqual({ paidAt: range });
    expect(legacy.paidAt).toBeNull();
  });

  test("un pedido con abonos sin saldar no cuenta como venta", () => {
    // PARTIAL no está PAID ni COMPLETED: queda fuera aunque tenga abonos en el rango.
    const filter = salesOrderStatusFilter("paid", range);
    expect(filter).toEqual({ AND: [paid, saleDateFilter(range)] });
    expect(paid.OR).toEqual([
      { paymentStatus: "PAID" },
      { status: "COMPLETED" },
    ]);
  });

  test("un pedido histórico sin paidAt conserva su fecha de venta", () => {
    const [, legacy] = saleDateFilter(range).OR as Array<
      Record<string, unknown>
    >;
    expect(legacy).toEqual({
      paidAt: null,
      OR: [
        { payments: { some: { createdAt: range } } },
        { payments: { none: {} }, createdAt: range },
      ],
    });
  });

  test("cancelled filtra por estado CANCELLED", () => {
    expect(salesOrderStatusFilter("cancelled")).toEqual({
      status: "CANCELLED",
    });
    expect(salesOrderStatusFilter("cancelled", range)).toEqual({
      status: "CANCELLED",
      createdAt: range,
    });
  });

  test("all une cobradas y canceladas", () => {
    expect(salesOrderStatusFilter("all")).toEqual({
      OR: [paid, { status: "CANCELLED" }],
    });
  });

  test("sin estado no restringe", () => {
    expect(salesOrderStatusFilter(undefined)).toEqual({});
  });
});
