import type {
  SaleModifierView,
  SaleModifiersCatalog,
} from "@/modifier/use-cases/sale-selector";

/** Datos ficticios: una hamburguesería. */
export const PUNTO: SaleModifierView = {
  id: "punto",
  name: "Punto de cocción",
  minSelect: 1,
  maxSelect: 1,
  options: [
    { id: "jugoso", name: "Jugoso", cost: 0, implicit: false, sortOrder: 0 },
    { id: "bien-cocido", name: "Bien cocido", cost: 0, implicit: false, sortOrder: 1 },
  ],
};

export const QUESO: SaleModifierView = {
  id: "queso",
  name: "Extra queso",
  minSelect: 0,
  maxSelect: 1,
  options: [
    { id: "queso-implicit", name: "Extra queso", cost: 3, implicit: true, sortOrder: 0 },
  ],
};

export const SALSAS: SaleModifierView = {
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

/** Elección única opcional: ofrece «Ninguna». */
export const SALSA_UNICA: SaleModifierView = {
  id: "salsa-unica",
  name: "Salsa de la casa",
  minSelect: 0,
  maxSelect: 1,
  options: [
    { id: "ajo", name: "Ajo", cost: 0.5, implicit: false, sortOrder: 0 },
    { id: "rocoto", name: "Rocoto", cost: 0.5, implicit: false, sortOrder: 1 },
  ],
};

export const CUBIERTOS: SaleModifierView = {
  id: "cubiertos",
  name: "Cubiertos",
  minSelect: 1,
  maxSelect: 1,
  options: [
    { id: "cubiertos-implicit", name: "Cubiertos", cost: 0.5, implicit: true, sortOrder: 0 },
  ],
};

export const EXTRA_KILO: SaleModifierView = {
  id: "extra-kilo",
  name: "Corte fino",
  minSelect: 0,
  maxSelect: 1,
  options: [
    { id: "extra-kilo-implicit", name: "Corte fino", cost: 4, implicit: true, sortOrder: 0 },
  ],
};

const toEntry = ({ id: _id, ...rest }: SaleModifierView) => rest;

export const CATALOG: SaleModifiersCatalog = {
  modifiers: {
    [PUNTO.id]: toEntry(PUNTO),
    [QUESO.id]: toEntry(QUESO),
    [SALSAS.id]: toEntry(SALSAS),
    [SALSA_UNICA.id]: toEntry(SALSA_UNICA),
    [CUBIERTOS.id]: toEntry(CUBIERTOS),
    [EXTRA_KILO.id]: toEntry(EXTRA_KILO),
  },
  products: {
    hamburguesa: {
      modifierIds: [PUNTO.id, QUESO.id, SALSAS.id],
      needsSelector: true,
    },
    limonada: { modifierIds: [SALSAS.id], needsSelector: true },
    "para-llevar": { modifierIds: [CUBIERTOS.id], needsSelector: false },
    aderezo: { modifierIds: [SALSA_UNICA.id], needsSelector: true },
    carne: { modifierIds: [EXTRA_KILO.id], needsSelector: true },
  },
};

export const HAMBURGUESA = {
  id: "hamburguesa",
  name: "Hamburguesa clásica",
  price: 25,
  unit: "unit" as const,
};
