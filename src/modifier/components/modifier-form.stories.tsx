"use client";

import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import ModifierForm from "./modifier-form";
import { ModifierPanelFooter } from "./modifier-panel";
import {
  emptyFormState,
  toFormState,
  type FormFieldErrors,
  type ModifierFormState,
} from "@/modifier/use-cases/modifier-form-state";
import type { CatalogModifierDto } from "@/modifier/use-cases/describe-modifier";

const salsas: CatalogModifierDto = {
  id: "salsas",
  name: "Salsas",
  kind: "options",
  cost: null,
  minSelect: 0,
  maxSelect: 2,
  active: true,
  externalRef: null,
  managed: false,
  productCount: 3,
  updatedAt: "2026-03-01T10:00:00.000Z",
  options: [
    { id: "o1", name: "Mayonesa", cost: "1.00", active: true, sortOrder: 0 },
    { id: "o2", name: "Ají", cost: "1.50", active: true, sortOrder: 1 },
    {
      id: "o3",
      name: "Chimichurri",
      cost: "2.00",
      active: false,
      sortOrder: 2,
    },
  ],
};

type StoryProps = {
  initial: ModifierFormState;
  errors?: FormFieldErrors;
  readOnly?: boolean;
  kindChanged?: boolean;
  isNew?: boolean;
};

function Panel({ initial, errors, readOnly, kindChanged, isNew }: StoryProps) {
  const [state, setState] = useState(initial);
  return (
    <div className="flex max-w-2xl flex-col gap-6 rounded-container border bg-card p-6">
      <ModifierForm
        state={state}
        onChange={setState}
        errors={errors}
        readOnly={readOnly}
        integrationName="Tienda Web"
        kindChanged={kindChanged}
      />
      <div className="flex justify-end gap-3 border-t pt-4">
        <ModifierPanelFooter
          readOnly={Boolean(readOnly)}
          isNew={Boolean(isNew)}
          saving={false}
          onCancel={() => {}}
          onSubmit={() => {}}
        />
      </div>
    </div>
  );
}

const meta = {
  title: "Modificadores/Panel",
  component: Panel,
  parameters: { layout: "padded" },
} satisfies Meta<typeof Panel>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Nuevo: Story = {
  args: { initial: emptyFormState(), isNew: true },
};

export const CostoUnicoSiempreIncluido: Story = {
  args: {
    initial: {
      ...emptyFormState(),
      name: "Empaque para llevar",
      cost: "1.00",
      alwaysIncluded: true,
    },
  },
};

export const ConOpciones: Story = { args: { initial: toFormState(salsas) } };

export const CambioDeTipo: Story = {
  args: {
    initial: { ...toFormState(salsas), kind: "single", cost: "3.00" },
    kindChanged: true,
  },
};

export const ConErrores: Story = {
  args: {
    initial: { ...toFormState(salsas), name: "" },
    errors: {
      name: "Ya hay un modificador con ese nombre",
      minSelect:
        "El mínimo (3) no puede superar las opciones activas (2). Baja el mínimo o reactiva una opción",
    },
  },
};

export const GestionadoSoloLectura: Story = {
  args: {
    initial: toFormState({
      ...salsas,
      name: "Punto de cocción",
      externalRef: "x",
      managed: true,
    }),
    readOnly: true,
  },
};
