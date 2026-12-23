import * as z from "zod";
import { PhotoSchema } from "@/product/schema";

export const PRODUCT_GROUP_LIMITS = {
  options: 3,
  valuesPerOption: 30,
  variants: 100,
  nameLength: 30,
} as const;

const NameSchema = z
  .string()
  .trim()
  .min(1)
  .max(PRODUCT_GROUP_LIMITS.nameLength);

const IdSchema = z
  .string()
  .min(1)
  .refine((id) => !id.includes("|"), "El id no puede contener |");

/** Hasta dos decimales; rechaza el exceso en lugar de redondearlo. */
export const MoneySchema = z
  .number()
  .finite()
  .nonnegative()
  .refine(
    (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
    "Usa hasta dos decimales",
  );

export const SkuSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-zA-Z0-9_]+$/, {
    message: "SKU solo puede contener carácteres alfanuméricos y guión abajo",
  });

/** Valida las opciones al escribir y al leer el JSON guardado. */
export const ProductGroupOptionsSchema = z
  .array(
    z.object({
      id: IdSchema,
      name: NameSchema,
      values: z
        .array(z.object({ id: IdSchema, name: NameSchema }))
        .min(1)
        .max(PRODUCT_GROUP_LIMITS.valuesPerOption),
    }),
  )
  .min(1)
  .max(PRODUCT_GROUP_LIMITS.options);

const VariantBase = {
  productId: z.string().uuid(),
  valueIds: z.array(z.string().uuid()).min(1).max(3),
  sku: SkuSchema.nullable(),
  price: MoneySchema.refine((value) => value > 0),
  purchasePrice: MoneySchema.nullable(),
  hidden: z.boolean(),
};

export const SaveProductGroupSchema = z.object({
  groupId: z.string().uuid(),
  /** Ausente al crear o convertir; `updatedAt` visto al editar. */
  expectedUpdatedAt: z.string().datetime().optional(),
  name: z.string().trim().min(3).max(200),
  description: z.string(),
  /** Ausente = no se toca; null = sin destino. */
  kitchenId: z.string().uuid().nullable().optional(),
  categoryIds: z.array(z.string()),
  /** Ausente = no se tocan. */
  modifierIds: z.array(z.string().min(1)).max(100).optional(),
  /** Ausente = cada variante conserva la suya; null = se quita de todas. */
  photo: PhotoSchema.nullable().optional(),
  options: ProductGroupOptionsSchema,
  variants: z
    .array(
      z.discriminatedUnion("kind", [
        z.object({
          kind: z.literal("new"),
          ...VariantBase,
          initialStock: z.number().int().nonnegative(),
        }),
        z.object({ kind: z.literal("existing"), ...VariantBase }),
      ]),
    )
    .min(1)
    .max(PRODUCT_GROUP_LIMITS.variants),
  deletedProductIds: z.array(z.string().uuid()),
});

export type SaveProductGroupInput = z.infer<typeof SaveProductGroupSchema>;
