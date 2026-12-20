import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import ProductModifiersField from "./product-modifiers-field";
import type { ProductModifiersState } from "./use-product-modifiers";
import type { CatalogModifierDto } from "@/modifier/use-cases/describe-modifier";

const modifier = (
  overrides: Partial<CatalogModifierDto> &
    Pick<CatalogModifierDto, "id" | "name">,
): CatalogModifierDto => ({
  kind: "single",
  cost: "3.00",
  minSelect: 0,
  maxSelect: 1,
  active: true,
  externalRef: null,
  managed: false,
  productCount: 0,
  updatedAt: "2026-03-01T10:00:00.000Z",
  options: [],
  ...overrides,
});

const catalog: CatalogModifierDto[] = [
  modifier({ id: "queso", name: "Extra queso" }),
  modifier({
    id: "punto",
    name: "Punto de cocción",
    kind: "options",
    cost: null,
    minSelect: 1,
    maxSelect: 1,
    options: [
      { id: "a", name: "Jugoso", cost: "0.00", active: true, sortOrder: 0 },
      {
        id: "b",
        name: "Término medio",
        cost: "0.00",
        active: true,
        sortOrder: 1,
      },
      {
        id: "c",
        name: "Bien cocido",
        cost: "0.00",
        active: true,
        sortOrder: 2,
      },
    ],
  }),
  modifier({
    id: "tienda",
    name: "Salsas",
    kind: "options",
    cost: null,
    externalRef: "ext-salsas",
    managed: true,
    options: [
      { id: "d", name: "Ají", cost: "1.00", active: true, sortOrder: 0 },
      { id: "e", name: "Mayonesa", cost: "1.00", active: true, sortOrder: 1 },
    ],
  }),
  modifier({ id: "salsas-erp", name: "Salsas" }),
  modifier({ id: "viejo", name: "Empaque antiguo", active: false }),
  modifier({ id: "sin-papas", name: "Sin papas", cost: "-8.00" }),
];

const baseState: ProductModifiersState = {
  status: "ready",
  catalog,
  integrationName: "Tienda Web",
  ids: ["tienda", "queso", "punto"],
  flags: {},
  dirty: false,
  setIds: () => {},
  reload: () => {},
  applyRejection: () => false,
  idsForSave: () => undefined,
};

const meta = {
  title: "Producto/Sección Modificadores",
  component: ProductModifiersField,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="max-w-2xl rounded-container border bg-card p-6">
        <Story />
      </div>
    ),
  ],
  args: { state: baseState, price: 25 },
} satisfies Meta<typeof ProductModifiersField>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ConGestionadaPrimero: Story = {};

export const SinAsignaciones: Story = {
  args: { state: { ...baseState, ids: [] } },
};

export const AsignacionInactiva: Story = {
  args: { state: { ...baseState, ids: ["queso", "viejo"] } },
};

export const FilaMarcadaPorElServidor: Story = {
  args: {
    state: {
      ...baseState,
      ids: ["queso", "viejo"],
      flags: { viejo: "Este modificador ya no se puede asignar" },
    },
  },
};

export const NombreRepetido: Story = {
  args: { state: { ...baseState, ids: ["tienda", "salsas-erp"] } },
};

export const AvisoDePrecioNegativo: Story = {
  args: { state: { ...baseState, ids: ["sin-papas"] }, price: 5 },
};

export const Cargando: Story = {
  args: { state: { ...baseState, status: "loading" } },
};

export const ErrorAlCargar: Story = {
  args: { state: { ...baseState, status: "error" } },
};
