import { z } from "zod";
import {
  COST_INTEGER_DIGITS_MAX,
  LINES_PER_REQUEST_MAX,
  LINE_DESCRIPTION_MAX,
  LINE_NOTES_MAX,
  NAME_MAX,
  OPTIONS_PER_MODIFIER_MAX,
  PRODUCTS_PER_MODIFIER_MAX,
  REFERENCE_MAX,
  SELECTIONS_PER_LINE_MAX,
} from "@/integration/limits";
import type { IntegrationErrorCode } from "@/integration/types";

/**
 * Esquemas del contrato (`api-integraciones.md`). Los objetos no usan
 * `.strict()`: el contrato solo responde 400 a JSON mal formado, campos
 * faltantes o formatos inválidos, así que un campo desconocido se ignora.
 * `companyId` no se valida aquí: `assertBodyCompany` lo lee aparte.
 *
 * Discrepancias con el OpenAPI, registradas para corregir en el contrato sin
 * cambiar el comportamiento: `precioUnitario` admite signo y `lineas[].cantidad`
 * admite cualquier número, porque los rechaza el caso de uso con
 * `422 PRECIO_INVALIDO` y `422 CANTIDAD_INVALIDA`.
 */

/** Código de error del contrato que lleva un problema del esquema. */
export type IssueParams = { code?: IntegrationErrorCode; valor?: unknown };

const AMOUNT_PATTERN = /^-?\d+\.\d{2}$/;
const COST_PATTERN = new RegExp(
  `^-?\\d{1,${COST_INTEGER_DIGITS_MAX}}\\.\\d{2}$`,
);

const AMOUNT_MESSAGE = "Un importe lleva exactamente dos decimales";

/** Importe con el patrón del contrato; sin tope de enteros. */
export const AmountSchema = z.string().regex(AMOUNT_PATTERN, AMOUNT_MESSAGE);

/** Total de un pedido: un total negativo no tiene sentido y responde 400. */
export const TotalSchema = AmountSchema.refine((value) => !value.startsWith("-"), {
  message: "El total no puede ser negativo",
});

/** Costo de modificador u opción: cabe en la columna `Decimal(10, 2)`. */
export const CostSchema = z
  .string()
  .regex(COST_PATTERN, `Un costo lleva dos decimales y hasta ${COST_INTEGER_DIGITS_MAX} enteros`);

const reference = z.string().min(1).max(REFERENCE_MAX);
const name = z.string().min(1).max(NAME_MAX);

/** Parámetro de ruta `referenciaExterna`. */
export const RouteReferenceSchema = reference;

const duplicateReferences = (
  items: ReadonlyArray<{ referenciaExterna: string }>,
  listName: string,
  ctx: z.RefinementCtx,
) => {
  const seen = new Set<string>();
  items.forEach((item, index) => {
    if (seen.has(item.referenciaExterna)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "La referenciaExterna está repetida",
        path: [listName, index, "referenciaExterna"],
        params: {
          code: "SOLICITUD_INVALIDA",
          valor: item.referenciaExterna,
        } satisfies IssueParams,
      });
    }
    seen.add(item.referenciaExterna);
  });
};

const OptionSchema = z.object({
  referenciaExterna: reference,
  nombre: name,
  costo: CostSchema,
  activo: z.boolean().default(true),
  orden: z.number().int().default(0),
});

export const ModifierSyncSchema = z
  .object({
    nombre: name,
    costo: CostSchema.optional(),
    opciones: z.array(OptionSchema).min(1).max(OPTIONS_PER_MODIFIER_MAX).optional(),
    minimo: z.number().int().min(0).default(0),
    maximo: z.number().int().min(0).nullable().default(null),
    activo: z.boolean().default(true),
    orden: z.number().int().default(0),
    productoIds: z.array(z.string().uuid()).max(PRODUCTS_PER_MODIFIER_MAX),
  })
  .superRefine((body, ctx) => {
    if (body.costo !== undefined && body.opciones !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Un modificador lleva costo u opciones, no ambos",
        path: ["costo"],
        params: { code: "COSTO_Y_OPCIONES" } satisfies IssueParams,
      });
      return;
    }
    if (body.costo === undefined && body.opciones === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Envía el costo o las opciones",
        path: ["costo"],
        params: { code: "SOLICITUD_INVALIDA" } satisfies IssueParams,
      });
      return;
    }
    if (body.opciones) duplicateReferences(body.opciones, "opciones", ctx);
    if (body.costo !== undefined) {
      // Sin opciones, `minimo` y `maximo` valen 0 o 1 (`maximo` nulo = sin límite sobre una sola opción).
      const invalid = (field: string, valor: number) =>
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Sin opciones, minimo y maximo valen 0 o 1, y minimo no supera a maximo",
          path: [field],
          params: { code: "SOLICITUD_INVALIDA", valor } satisfies IssueParams,
        });
      if (body.minimo > 1) invalid("minimo", body.minimo);
      if (body.maximo !== null && body.maximo > 1) invalid("maximo", body.maximo);
      if (body.maximo !== null && body.maximo <= 1 && body.minimo <= 1 && body.minimo > body.maximo) {
        invalid("minimo", body.minimo);
      }
    }
  });
export type ModifierSyncBody = z.infer<typeof ModifierSyncSchema>;

const SelectionSchema = z.object({
  modificadorReferencia: reference,
  opcionReferencia: reference.optional(),
  cantidad: z.number().int().min(1).default(1),
});

const LineSchema = z.object({
  referenciaExterna: reference,
  productoId: z.string().uuid(),
  descripcion: z.string().max(LINE_DESCRIPTION_MAX).optional(),
  notas: z.string().max(LINE_NOTES_MAX).optional(),
  // Cualquier número: el caso de uso responde 422 CANTIDAD_INVALIDA a una cantidad ≤ 0.
  cantidad: z.number(),
  // Con signo: el caso de uso responde 422 PRECIO_INVALIDO a un precio negativo.
  precioUnitario: AmountSchema,
  modificadores: z.array(SelectionSchema).max(SELECTIONS_PER_LINE_MAX).default([]),
});
export type IntegrationLineBody = z.infer<typeof LineSchema>;

const lines = z.array(LineSchema).min(1).max(LINES_PER_REQUEST_MAX);

export const CreateOrderSchema = z
  .object({
    referenciaExterna: reference,
    clienteId: z.string().uuid().optional(),
    vendedorId: z.string().uuid().optional(),
    total: TotalSchema,
    lineas: lines,
  })
  .superRefine((body, ctx) => duplicateReferences(body.lineas, "lineas", ctx));
export type CreateOrderBody = z.infer<typeof CreateOrderSchema>;

export const ReplaceOrderLinesSchema = z
  .object({
    revisionReferencia: reference,
    revisionNumero: z.number().int().min(1),
    total: TotalSchema,
    lineas: lines,
  })
  .superRefine((body, ctx) => duplicateReferences(body.lineas, "lineas", ctx));
export type ReplaceOrderLinesBody = z.infer<typeof ReplaceOrderLinesSchema>;
