import * as z from "zod";
import { NAME_MAX, OPTIONS_PER_MODIFIER_MAX } from "@/integration/limits";

/** Costo con signo y hasta dos decimales; cabe en `Decimal(10, 2)`. */
const COST_PATTERN = /^-?\d{1,8}(\.\d{1,2})?$/;
const COST_MESSAGE = "El costo debe tener como máximo dos decimales";

const CostSchema = z.preprocess(
  (value) => (typeof value === "number" ? String(value) : value),
  z
    .string({ required_error: COST_MESSAGE, invalid_type_error: COST_MESSAGE })
    .trim()
    .regex(COST_PATTERN, COST_MESSAGE),
);

const NameSchema = z
  .string({ required_error: "Escribe un nombre" })
  .trim()
  .min(1, "Escribe un nombre")
  .max(NAME_MAX, `El nombre admite hasta ${NAME_MAX} caracteres`);

export const ModifierOptionFormSchema = z.object({
  id: z.string().min(1).optional(),
  name: NameSchema,
  cost: CostSchema,
  active: z.boolean(),
});

/**
 * Formulario del catálogo del ERP (`saveModifier`). Las reglas que dependen del
 * contenido (mínimo, máximo, opciones activas, nombre repetido) las aplican
 * `planModifierEdit` y la transacción.
 */
export const ModifierFormSchema = z
  .object({
    id: z.string().min(1).optional(),
    /** `updatedAt` que vio quien edita (ISO); obligatorio al editar. */
    expectedUpdatedAt: z.string().datetime().optional(),
    name: NameSchema,
    kind: z.enum(["single", "options"]),
    /** Costo único: solo con `kind = "single"`. */
    cost: CostSchema.optional(),
    options: z.array(ModifierOptionFormSchema).max(OPTIONS_PER_MODIFIER_MAX),
    minSelect: z.number().int().min(0),
    maxSelect: z.number().int().min(0).nullable(),
    active: z.boolean(),
  })
  .superRefine((form, ctx) => {
    if (form.id && !form.expectedUpdatedAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["expectedUpdatedAt"],
        message:
          "Falta la versión del modificador. Recarga e inténtalo de nuevo",
      });
    }
    if (form.kind === "single" && form.cost === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cost"],
        message: COST_MESSAGE,
      });
    }
  });

export type ModifierFormInput = z.input<typeof ModifierFormSchema>;
export type ModifierFormValues = z.output<typeof ModifierFormSchema>;
