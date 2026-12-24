import { describe, expect, test, vi } from "vitest";

const prismaMock = vi.hoisted(() => ({ transaction: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  default: () => ({}),
  basePrisma: () => ({ $transaction: prismaMock.transaction }),
}));
vi.mock("@/feature-flags", () => ({ isFeatureEnabled: vi.fn() }));
const logMock = vi.hoisted(() => ({
  info: vi.fn(),
  error: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("@/lib/log", () => ({ log: logMock }));

import {
  collectOrderPayment,
  CollectionFailedError,
  isCollectionIdConflict,
  type CollectionDeps,
} from "@/order/collection-repository";
import type { AuthorizedUser } from "@/authorization/server";
import type { CollectOrderPaymentInput } from "@/order/collection-schema";

const user = {
  id: "u1",
  companyId: "c1",
  role: "CASHIER",
  active: true,
  name: "Caja",
  email: "caja@example.test",
} as AuthorizedUser;
const input = {
  collectionId: "col",
  orderId: "ord",
  amount: 0,
} as CollectOrderPaymentInput;

const deps = (
  run: CollectionDeps["runInTransaction"],
): CollectionDeps & { sleeps: number[] } => {
  const sleeps: number[] = [];
  return {
    runInTransaction: run,
    isRestaurant: async () => false,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    sleeps,
  };
};
const conflict = (kind: "P2034" | "P2010" | "P2002") =>
  kind === "P2010"
    ? Object.assign(new Error("x"), { code: "P2010", meta: { code: "40001" } })
    : kind === "P2002"
      ? Object.assign(new Error("x"), {
          code: "P2002",
          meta: { target: ["orderId", "collectionId", "method"] },
        })
      : Object.assign(new Error("x"), { code: "P2034" });

describe("reintentos del cobro", () => {
  test.each(["P2034", "P2010", "P2002"] as const)(
    "reintenta un conflicto %s hasta tres intentos con espera aleatoria",
    async (kind) => {
      const run = vi
        .fn()
        .mockRejectedValueOnce(conflict(kind))
        .mockRejectedValueOnce(conflict(kind))
        .mockResolvedValueOnce({ success: true, data: "ok" });
      const d = deps(run);
      const outcome = await collectOrderPayment(user, input, d);
      expect(outcome).toMatchObject({ attempts: 3 });
      expect(run).toHaveBeenCalledTimes(3);
      expect(d.sleeps).toHaveLength(2);
      // 50–150 ms × intento.
      expect(d.sleeps[0]).toBeGreaterThanOrEqual(50);
      expect(d.sleeps[0]).toBeLessThanOrEqual(150);
      expect(d.sleeps[1]).toBeGreaterThanOrEqual(100);
      expect(d.sleeps[1]).toBeLessThanOrEqual(300);
    },
  );

  test("un P2002 del collectionId se registra como info y no como error", async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(conflict("P2002"))
      .mockResolvedValueOnce({ success: true, data: "ok" });
    const outcome = await collectOrderPayment(user, input, deps(run));
    expect(outcome.duplicateRetried).toBe(true);
    expect(logMock.info).toHaveBeenCalledWith(
      "order_payment_duplicate_submission",
      expect.objectContaining({ orderId: "ord", collectionId: "col" }),
    );
    expect(logMock.error).not.toHaveBeenCalled();
  });

  test("tras el tercer conflicto falla con el código y los intentos", async () => {
    const run = vi.fn().mockRejectedValue(conflict("P2034"));
    await expect(
      collectOrderPayment(user, input, deps(run)),
    ).rejects.toMatchObject({
      constructor: CollectionFailedError,
      code: "P2034",
      attempts: 3,
    });
    expect(run).toHaveBeenCalledTimes(3);
  });

  test("un error que no es un conflicto no se reintenta", async () => {
    const run = vi.fn().mockRejectedValue(new Error("boom"));
    await expect(
      collectOrderPayment(user, input, deps(run)),
    ).rejects.toBeInstanceOf(CollectionFailedError);
    expect(run).toHaveBeenCalledTimes(1);
  });

  test("un P2002 de otro índice no se trata como envío duplicado", () => {
    expect(
      isCollectionIdConflict(
        Object.assign(new Error("x"), {
          code: "P2002",
          meta: { target: ["email"] },
        }),
      ),
    ).toBe(false);
    expect(isCollectionIdConflict(conflict("P2002"))).toBe(true);
    expect(
      isCollectionIdConflict(
        Object.assign(new Error("x"), {
          code: "P2002",
          meta: { target: "Payment_orderId_collectionId_method_key" },
        }),
      ),
    ).toBe(true);
  });

  test("la transacción por defecto es Serializable sobre el cliente raíz con timeout de 15 s", async () => {
    prismaMock.transaction.mockResolvedValue({ success: true, data: "ok" });
    await collectOrderPayment(user, input);
    expect(prismaMock.transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        isolationLevel: "Serializable",
        timeout: 15000,
      }),
    );
  });
});
