import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { variantKey } from "@/product/groups/use-cases/variant-identity";
import type { ProductGroup, ProductVariant } from "@/product/groups/types";
import { VariantSelectorBody } from "./variant-selector";

// Datos ficticios: una tienda de calzado.
const group: ProductGroup = {
  id: "g",
  companyId: "c",
  name: "Zapatilla de ejemplo",
  updatedAt: new Date(0),
  options: [
    {
      id: "color",
      name: "Color",
      values: [
        { id: "rojo", name: "Rojo" },
        { id: "negro", name: "Negro" },
      ],
    },
    {
      id: "talla",
      name: "Talla",
      values: [
        { id: "40", name: "40" },
        { id: "41", name: "41" },
        { id: "42", name: "42" },
      ],
    },
  ],
};

const variant = (
  color: string,
  size: string,
  price: number,
  stock: number,
): ProductVariant =>
  ({
    id: `${color}-${size}`,
    type: "SingleProduct",
    name: `Zapatilla de ejemplo - ${color} / ${size}`,
    price,
    stock,
    unitType: "UNIT",
    groupId: "g",
    variantKey: variantKey([color, size]),
  }) as unknown as ProductVariant;

// Rojo: 40 y 41. Negro: solo 42, sin stock.
const variants = [
  variant("rojo", "40", 189, 3),
  variant("rojo", "41", 189, 2),
  variant("negro", "42", 199, 0),
];

const meta = {
  title: "Product/VariantSelector",
  component: VariantSelectorBody,
  args: { group, variants, onConfirm: () => {}, onCancel: () => {} },
  decorators: [
    (Story) => (
      <div className="flex max-h-[720px] w-[420px] max-w-full flex-col rounded-xl border bg-background">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof VariantSelectorBody>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Falta la talla: el botón dice «Elige talla» y no se puede pulsar. */
export const Incomplete: Story = { args: { initialChosen: { color: "rojo" } } };

/** Combinación completa: precio, stock y botón con el precio. */
export const Complete: Story = {
  args: { initialChosen: { color: "rojo", talla: "41" } },
};

/** Sin stock se puede agregar, como cualquier producto; el cobro la rechaza. */
export const OutOfStock: Story = {
  args: { initialChosen: { color: "negro", talla: "42" } },
};

/** Con Negro elegido, las tallas 40 y 41 no existen y quedan deshabilitadas. */
export const MissingCombination: Story = {
  args: { initialChosen: { color: "negro" } },
};

/** Con modificadores obligatorios el botón dice «Continuar». */
export const WithModifiers: Story = {
  args: {
    initialChosen: { color: "rojo", talla: "40" },
    continues: () => true,
  },
};
