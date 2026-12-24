import { Prisma } from "@prisma/client";
import type { OrderItemModifierSnapshot } from "@/order/types";
import type { IntegrationFailure } from "@/integration/types";
import { lineSubtotal } from "@/integration/use-cases/total-matches";

type Money = Prisma.Decimal.Value;

/** Importe del contrato: texto con exactamente dos decimales. */
export const formatAmount = (value: Money): string =>
  new Prisma.Decimal(value).toFixed(2);

export type PresentableModifier = Pick<
  OrderItemModifierSnapshot,
  | "modifierName"
  | "modifierExternalRef"
  | "optionName"
  | "optionExternalRef"
  | "quantity"
  | "cost"
>;

export type PresentableLine = Readonly<{
  id: string;
  externalRef: string;
  quantity: Money;
  unitPrice: Money;
  description: string | null;
  notes: string | null;
  modifiers: ReadonlyArray<PresentableModifier>;
  /** Posición de la línea en el cuerpo de la petición. */
  requestIndex: number;
}>;

export type PresentableOrder = Readonly<{
  id: string;
  externalRef: string;
  reused: boolean;
  total: Money;
  status: string;
  paymentStatus: string;
  lines: ReadonlyArray<PresentableLine>;
  /** Solo en la revisión (5.3): `revisionNumero` vigente tras la petición. */
  appliedRevision?: number;
}>;

export const presentModifier = (m: PresentableModifier) => ({
  modificador: m.modifierName,
  modificadorReferencia: m.modifierExternalRef ?? "",
  opcion: m.optionName,
  opcionReferencia: m.optionExternalRef,
  cantidad: m.quantity,
  costo: formatAmount(m.cost),
});

/**
 * Respuesta de 5.2 y 5.3. Las líneas salen en el orden del cuerpo recibido (por
 * `requestIndex`), no en el de la relectura de la base.
 */
export function presentOrder(order: PresentableOrder) {
  return {
    id: order.id,
    referenciaExterna: order.externalRef,
    reutilizado: order.reused,
    total: formatAmount(order.total),
    estado: order.status,
    estadoPago: order.paymentStatus,
    ...(order.appliedRevision !== undefined
      ? { revisionAplicada: order.appliedRevision }
      : {}),
    lineas: [...order.lines]
      .sort((a, b) => a.requestIndex - b.requestIndex)
      .map((line) => ({
        id: line.id,
        referenciaExterna: line.externalRef,
        cantidad: new Prisma.Decimal(line.quantity).toNumber(),
        precioUnitario: formatAmount(line.unitPrice),
        // Cantidad × precio redondeado a 2 decimales (mitad hacia arriba).
        subtotal: formatAmount(lineSubtotal(line)),
        descripcion: line.description,
        notas: line.notes,
        modificadores: line.modifiers.map(presentModifier),
      })),
  };
}

export type PresentableModifierSync = Readonly<{
  id: string;
  externalRef: string;
  created: boolean;
  active: boolean;
  /** Costo del modificador sin opciones; null si tiene opciones. */
  cost: Money | null;
  options: ReadonlyArray<{ id: string; externalRef: string; active: boolean }>;
}>;

/** Respuesta de 5.1: las opciones desactivadas incluidas; sin la implícita. */
export const presentModifierSync = (m: PresentableModifierSync) => ({
  id: m.id,
  referenciaExterna: m.externalRef,
  creado: m.created,
  activo: m.active,
  costo: m.cost === null ? null : formatAmount(m.cost),
  opciones: m.options.map((o) => ({
    id: o.id,
    referenciaExterna: o.externalRef,
    activo: o.active,
  })),
});

/** Cuerpo de error común: `{ error: { codigo, mensaje, detalle? } }`. */
export const presentError = (failure: IntegrationFailure) => ({
  error: {
    codigo: failure.code,
    mensaje: failure.message,
    ...(failure.details && failure.details.length > 0
      ? { detalle: failure.details }
      : {}),
  },
});
