import { describe, expect, test } from "vitest";
import { decideRevision } from "@/integration/use-cases/decide-revision";

const applied = (ref: string | null, number: number | null) => ({ ref, number });

describe("decideRevision", () => {
  test("una revisión con otra revisionReferencia y el mismo revisionNumero responde REVISION_EN_CONFLICTO y no cambia nada", () => {
    expect(
      decideRevision({
        applied: applied("rev-a", 2),
        incoming: { ref: "rev-b", number: 2 },
        hasDocument: false,
      }),
    ).toMatchObject({ outcome: "reject", code: "REVISION_EN_CONFLICTO" });
  });

  test("la misma revisionReferencia con otro revisionNumero responde REVISION_EN_CONFLICTO", () => {
    for (const number of [1, 3]) {
      expect(
        decideRevision({
          applied: applied("rev-a", 2),
          incoming: { ref: "rev-a", number },
          hasDocument: false,
        }),
      ).toMatchObject({ outcome: "reject", code: "REVISION_EN_CONFLICTO" });
    }
  });

  test("un número menor al aplicado es obsoleto y la misma referencia y número es un reintento", () => {
    expect(
      decideRevision({
        applied: applied("rev-3", 3),
        incoming: { ref: "rev-2", number: 2 },
        hasDocument: false,
      }),
    ).toMatchObject({ outcome: "reject", code: "REVISION_OBSOLETA" });

    expect(
      decideRevision({
        applied: applied("rev-3", 3),
        incoming: { ref: "rev-3", number: 3 },
        hasDocument: false,
      }),
    ).toEqual({ outcome: "replay" });
  });

  test("un reintento de la revisión aplicada responde 200 aunque el pedido ya tenga comprobante", () => {
    expect(
      decideRevision({
        applied: applied("rev-2", 2),
        incoming: { ref: "rev-2", number: 2 },
        hasDocument: true,
      }),
    ).toEqual({ outcome: "replay" });
  });

  test("una revisión nueva sobre un pedido con comprobante responde PEDIDO_CON_COMPROBANTE", () => {
    expect(
      decideRevision({
        applied: applied("rev-2", 2),
        incoming: { ref: "rev-3", number: 3 },
        hasDocument: true,
      }),
    ).toMatchObject({ outcome: "reject", code: "PEDIDO_CON_COMPROBANTE" });
    expect(
      decideRevision({
        applied: applied(null, null),
        incoming: { ref: "rev-1", number: 1 },
        hasDocument: true,
      }),
    ).toMatchObject({ outcome: "reject", code: "PEDIDO_CON_COMPROBANTE" });
  });

  test("una revisión más nueva sin comprobante se aplica, también la primera", () => {
    expect(
      decideRevision({
        applied: applied("rev-2", 2),
        incoming: { ref: "rev-3", number: 3 },
        hasDocument: false,
      }),
    ).toEqual({ outcome: "apply" });
    expect(
      decideRevision({
        applied: applied(null, null),
        incoming: { ref: "rev-1", number: 1 },
        hasDocument: false,
      }),
    ).toEqual({ outcome: "apply" });
  });

  test("el conflicto se evalúa antes que lo obsoleto y que el comprobante", () => {
    expect(
      decideRevision({
        applied: applied("rev-3", 3),
        incoming: { ref: "rev-3", number: 1 },
        hasDocument: true,
      }),
    ).toMatchObject({ code: "REVISION_EN_CONFLICTO" });
    expect(
      decideRevision({
        applied: applied("rev-3", 3),
        incoming: { ref: "rev-1", number: 1 },
        hasDocument: true,
      }),
    ).toMatchObject({ code: "REVISION_OBSOLETA" });
  });
});
