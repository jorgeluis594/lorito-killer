export type RevisionDecision =
  | { outcome: "apply" }
  | { outcome: "replay" }
  | {
      outcome: "reject";
      code: "REVISION_EN_CONFLICTO" | "REVISION_OBSOLETA" | "PEDIDO_CON_COMPROBANTE";
      message: string;
    };

type Input = {
  /** Revisión aplicada al pedido; null si todavía no tuvo ninguna. */
  applied: { ref: string | null; number: number | null };
  incoming: { ref: string; number: number };
  hasDocument: boolean;
};

/**
 * Decide qué hacer con una revisión de líneas (`api-integraciones.md §5.3`), en
 * este orden: misma referencia y mismo número → reintento (200, aunque el
 * pedido ya tenga comprobante); misma referencia con otro número, o mismo
 * número con otra referencia → conflicto; número menor al aplicado → obsoleta;
 * con comprobante → rechazada; si no, se aplica.
 */
export function decideRevision({
  applied,
  incoming,
  hasDocument,
}: Input): RevisionDecision {
  const hasApplied = applied.number !== null;

  if (hasApplied) {
    const sameRef = applied.ref === incoming.ref;
    const sameNumber = applied.number === incoming.number;

    if (sameRef && sameNumber) return { outcome: "replay" };

    if (sameRef || sameNumber) {
      return {
        outcome: "reject",
        code: "REVISION_EN_CONFLICTO",
        message:
          "La revisión entra en conflicto con la ya aplicada: comparten número o referencia. Renumérala",
      };
    }

    if (incoming.number < (applied.number as number)) {
      return {
        outcome: "reject",
        code: "REVISION_OBSOLETA",
        message: "Ya se aplicó una revisión más nueva",
      };
    }
  }

  if (hasDocument) {
    return {
      outcome: "reject",
      code: "PEDIDO_CON_COMPROBANTE",
      message: "El pedido ya tiene un comprobante y no admite revisiones",
    };
  }

  return { outcome: "apply" };
}
