import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
import { Button } from "@/shared/components/ui/button";
import ModifierSelector, { ModifierSelectorBody } from "./modifier-selector";
import type { SaleModifierView } from "@/modifier/use-cases/sale-selector";

// Datos ficticios: una hamburguesería.
const punto: SaleModifierView = {
  id: "punto",
  name: "Punto de cocción",
  minSelect: 1,
  maxSelect: 1,
  options: [
    { id: "jugoso", name: "Jugoso", cost: 0, implicit: false, sortOrder: 0 },
    { id: "cocido", name: "Bien cocido", cost: 0, implicit: false, sortOrder: 1 },
  ],
};
const queso: SaleModifierView = {
  id: "queso",
  name: "Extra queso",
  minSelect: 0,
  maxSelect: 1,
  options: [
    { id: "queso-implicit", name: "Extra queso", cost: 3, implicit: true, sortOrder: 0 },
  ],
};
const salsas: SaleModifierView = {
  id: "salsas",
  name: "Salsas",
  minSelect: 0,
  maxSelect: 2,
  options: [
    { id: "mayonesa", name: "Mayonesa", cost: 1, implicit: false, sortOrder: 0 },
    { id: "aji", name: "Ají", cost: 1.5, implicit: false, sortOrder: 1 },
    { id: "ketchup", name: "Ketchup", cost: 0, implicit: false, sortOrder: 2 },
  ],
};
const aderezo: SaleModifierView = {
  id: "aderezo",
  name: "Aderezo",
  minSelect: 0,
  maxSelect: 1,
  options: [
    { id: "ajo", name: "Ajo", cost: 0.5, implicit: false, sortOrder: 0 },
    { id: "rocoto", name: "Rocoto", cost: 0.5, implicit: false, sortOrder: 1 },
  ],
};
const cubiertos: SaleModifierView = {
  id: "cubiertos",
  name: "Cubiertos",
  minSelect: 1,
  maxSelect: 1,
  options: [
    { id: "cubiertos-implicit", name: "Cubiertos", cost: 0.5, implicit: true, sortOrder: 0 },
  ],
};
const corteFino: SaleModifierView = {
  id: "corte",
  name: "Corte fino",
  minSelect: 0,
  maxSelect: 1,
  options: [
    { id: "corte-implicit", name: "Corte fino", cost: 4, implicit: true, sortOrder: 0 },
  ],
};

const hamburguesa = { id: "hamburguesa", name: "Hamburguesa clásica", price: 25, unit: "unit" as const };

const meta = {
  title: "Modifier/ModifierSelector",
  component: ModifierSelectorBody,
  args: {
    product: hamburguesa,
    status: "ready",
    modifiers: [punto, queso, salsas],
    onConfirm: () => {},
    onCancel: () => {},
    onRetry: () => {},
  },
  decorators: [
    (Story) => (
      <div className="flex max-h-[720px] w-[420px] max-w-full flex-col rounded-xl border bg-background">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ModifierSelectorBody>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/** Editar una línea no enviada: parte de lo elegido y el botón dice «Actualizar línea». */
export const EditingLine: Story = {
  args: {
    initial: {
      selections: [
        { modifierId: "punto", optionId: "cocido", quantity: 1 },
        { modifierId: "queso", quantity: 1 },
        { modifierId: "salsas", optionId: "aji", quantity: 1 },
      ],
      quantity: 2,
      notes: "sin cebolla",
    },
  },
};

/** Elección única opcional: ofrece «Ninguna». */
export const OptionalSingleChoice: Story = {
  args: {
    product: { id: "papas", name: "Papas fritas", price: 8, unit: "unit" },
    modifiers: [aderezo],
  },
};

export const AlwaysIncluded: Story = {
  args: {
    product: { id: "cafe", name: "Café para llevar", price: 6, unit: "unit" },
    modifiers: [cubiertos, queso],
  },
};

export const NotesWillMerge: Story = {
  args: {
    product: { id: "limonada", name: "Limonada", price: 5, unit: "unit" },
    modifiers: [salsas],
    initial: {
      selections: [{ modifierId: "salsas", optionId: "mayonesa", quantity: 1 }],
      quantity: 1,
      notes: "sin hielo",
    },
    previewMerge: () => ({
      noteNotice: { existing: "bien helada", result: "bien helada · sin hielo" },
      noteTooLong: false,
    }),
  },
};

export const NotesTooLong: Story = {
  args: {
    ...NotesWillMerge.args,
    previewMerge: () => ({ noteNotice: null, noteTooLong: true }),
  },
};

/** Producto por peso: 0.500 kg a S/ 40.00 con un extra de S/ 4.00 / kg agrega S/ 22.00. */
export const ByWeight: Story = {
  args: {
    product: { id: "lomo", name: "Lomo fino", price: 40, unit: "kg" },
    modifiers: [corteFino],
    showNotes: false,
    initial: {
      selections: [{ modifierId: "corte", quantity: 1 }],
      quantity: 0.5,
      notes: "",
    },
  },
};

export const NoNoteField: Story = { args: { showNotes: false } };

export const Loading: Story = { args: { status: "loading", modifiers: [] } };

export const LoadFailed: Story = { args: { status: "error", modifiers: [] } };

function DialogDemo(props: Parameters<typeof ModifierSelectorBody>[0]) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Abrir selector</Button>
      <ModifierSelector
        {...props}
        open={open}
        onCancel={() => setOpen(false)}
        onConfirm={() => setOpen(false)}
      />
    </>
  );
}

/** Hoja inferior en el celular y diálogo en escritorio, con el pie fijo. */
export const InDialog: Story = {
  render: (args) => <DialogDemo {...args} />,
  decorators: [(Story) => <Story />],
};
