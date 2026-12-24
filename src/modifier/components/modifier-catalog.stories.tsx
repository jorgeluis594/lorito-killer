import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import ModifierCatalog from "./modifier-catalog";
import type { CatalogModifierDto } from "@/modifier/use-cases/describe-modifier";

const base: Omit<CatalogModifierDto, "id" | "name"> = {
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
};

const extraQueso: CatalogModifierDto = {
  ...base,
  id: "queso",
  name: "Extra queso",
};

const salsas: CatalogModifierDto = {
  ...base,
  id: "salsas",
  name: "Salsas",
  kind: "options",
  cost: null,
  maxSelect: 2,
  productCount: 3,
  options: [
    { id: "o1", name: "Mayonesa", cost: "1.00", active: true, sortOrder: 0 },
    { id: "o2", name: "Ají", cost: "1.50", active: true, sortOrder: 1 },
  ],
};

const punto: CatalogModifierDto = {
  ...base,
  id: "punto",
  name: "Punto de cocción",
  kind: "options",
  cost: null,
  minSelect: 1,
  maxSelect: 1,
  productCount: 4,
  externalRef: "ext-punto",
  managed: true,
  options: [
    { id: "p1", name: "Jugoso", cost: "0.00", active: true, sortOrder: 0 },
    {
      id: "p2",
      name: "Término medio",
      cost: "0.00",
      active: true,
      sortOrder: 1,
    },
    { id: "p3", name: "Bien cocido", cost: "0.00", active: true, sortOrder: 2 },
  ],
};

const siempre: CatalogModifierDto = {
  ...base,
  id: "empaque",
  name: "Empaque para llevar",
  cost: "1.00",
  minSelect: 1,
  productCount: 6,
};

const inactivo: CatalogModifierDto = {
  ...base,
  id: "viejo",
  name: "Sin papas",
  cost: "-2.00",
  active: false,
};

const meta = {
  title: "Modificadores/Catálogo",
  component: ModifierCatalog,
  parameters: { layout: "padded" },
  decorators: [
    (Story) => (
      <div className="max-w-2xl">
        <Story />
      </div>
    ),
  ],
  args: { modifiers: [extraQueso, salsas, siempre], integrationName: null },
} satisfies Meta<typeof ModifierCatalog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ConModificadores: Story = {};

export const ConGestionados: Story = {
  args: {
    modifiers: [extraQueso, salsas, punto, siempre],
    integrationName: "Tienda Web",
  },
};

export const GestionadoSinNombreConfigurado: Story = {
  args: { modifiers: [extraQueso, punto] },
};

export const ConInactivos: Story = {
  args: {
    modifiers: [extraQueso, inactivo],
    initialFilters: { status: "all" },
  },
};

export const SinModificadores: Story = { args: { modifiers: [] } };

export const SinResultados: Story = {
  args: { initialFilters: { query: "pizza" } },
};

export const Cargando: Story = { args: { modifiers: [], loading: true } };

export const ErrorAlCargar: Story = {
  args: { modifiers: [], loadError: true },
};

export const CargarMas: Story = {
  args: {
    modifiers: Array.from({ length: 25 }, (_, index) => ({
      ...extraQueso,
      id: `m${index}`,
      name: `Modificador de ejemplo ${String(index + 1).padStart(2, "0")}`,
      productCount: index % 5,
    })),
  },
};
