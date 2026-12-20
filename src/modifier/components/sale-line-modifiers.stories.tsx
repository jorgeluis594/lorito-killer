import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import SaleLineModifiers from "./sale-line-modifiers";
import type { OrderItemModifierSnapshot } from "@/order/types";

const snapshot = (
  overrides: Partial<OrderItemModifierSnapshot>,
): OrderItemModifierSnapshot => ({
  modifierId: "mod",
  optionId: "opt",
  modifierName: "Modificador",
  optionName: null,
  quantity: 1,
  cost: 0,
  modifierExternalRef: null,
  optionExternalRef: null,
  sortOrder: 0,
  ...overrides,
});

const modifiers = [
  snapshot({
    modifierId: "punto",
    optionId: "bien-cocido",
    modifierName: "Punto de cocción",
    optionName: "Bien cocido",
    sortOrder: 0,
  }),
  snapshot({
    modifierId: "queso",
    optionId: "queso-implicit",
    modifierName: "Extra queso",
    quantity: 2,
    cost: 3,
    sortOrder: 1,
  }),
  snapshot({
    modifierId: "salsas",
    optionId: "mayonesa",
    modifierName: "Salsas",
    optionName: "Mayonesa",
    sortOrder: 2,
  }),
  snapshot({
    modifierId: "salsas",
    optionId: "aji",
    modifierName: "Salsas",
    optionName: "Ají",
    sortOrder: 3,
  }),
  snapshot({
    modifierId: "papas",
    optionId: "sin-papas",
    modifierName: "Sin papas",
    cost: -2,
    sortOrder: 4,
  }),
];

const meta = {
  title: "Modifier/SaleLineModifiers",
  component: SaleLineModifiers,
  decorators: [
    (Story) => (
      <div className="w-80 rounded-md border p-3">
        <p className="font-semibold">Hamburguesa clásica</p>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SaleLineModifiers>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Catalog: Story = {
  args: { modifiers, priceSource: "catalog", notes: "sin cebolla" },
};

export const Provided: Story = {
  args: { modifiers, priceSource: "provided" },
};

export const OnlyNote: Story = {
  args: { modifiers: [], notes: "bien helada" },
};
