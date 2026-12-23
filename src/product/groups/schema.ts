import * as z from "zod";

const OptionName = z.string().trim().min(1).max(30);

export const ProductGroupOptionsSchema = z
  .array(
    z.object({
      id: z.string().uuid(),
      name: OptionName,
      values: z
        .array(z.object({ id: z.string().uuid(), name: OptionName }))
        .min(1)
        .max(30),
    }),
  )
  .min(1)
  .max(3);
