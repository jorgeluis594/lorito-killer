/**
 * Borrador del editor de variantes, portado de Yoyos (`shared/product-variants.ts`).
 * Las filas se identifican por `ref` y por ids de valor, nunca por texto: renombrar,
 * reordenar o agregar opciones conserva lo editado. Los ids de producto de las filas
 * nuevas se generan al crearlas, así un reintento envía los mismos.
 */
import {
  PRODUCT_GROUP_LIMITS,
  type SaveProductGroupInput,
} from "@/product/groups/schema";
import type { ProductGroup, ProductVariant } from "@/product/groups/types";
import { variantValues } from "@/product/groups/use-cases/variant-identity";
import { SkuSchema } from "@/product/groups/schema";

export type EditorBase = Readonly<{
  sku: string | null;
  price: number;
  purchasePrice: number | null;
  stock: number;
}>;
export type EditorValue = Readonly<{
  id: string;
  name: string;
  saved: boolean;
  marked: boolean;
}>;
export type EditorOption = Readonly<{
  id: string;
  name: string;
  saved: boolean;
  marked: boolean;
  values: readonly EditorValue[];
  /** Solo para una opción agregada a un grupo guardado: el valor que reciben sus variantes. */
  valueForExistingVariants: string | null;
}>;
export type EditorRow = Readonly<{
  ref: string;
  productId: string;
  /** `existing`: ya es un producto (guardado, convertido o vinculado); `new`: se crea. */
  kind: "new" | "existing";
  /** Ya pertenece al grupo guardado. */
  saved: boolean;
  combination: Readonly<Record<string, string>>;
  sku: string | null;
  price: number;
  purchasePrice: number | null;
  stock: number;
  hidden: boolean;
  marked: boolean;
  original: Readonly<{
    sku: string | null;
    price: number;
    purchasePrice: number | null;
    hidden: boolean;
  }> | null;
}>;
export type EditorDraft = Readonly<{
  /** El grupo ya está guardado. */
  saved: boolean;
  /** El producto suelto que se convierte: su fila conserva id, stock y ventas. */
  current: Readonly<{ productId: string }> | null;
  /** Al crear: la fila que tomó la cantidad y el código escritos en la ficha. */
  firstRef: string | null;
  base: EditorBase;
  options: readonly EditorOption[];
  rows: readonly EditorRow[];
  nextRef: number;
}>;

export type EditFailureReason =
  | "TOO_MANY_OPTIONS"
  | "TOO_MANY_VALUES"
  | "TOO_MANY_VARIANTS"
  | "OPTION_WITHOUT_VALUES"
  | "OPTION_NOT_FOUND"
  | "VALUE_NOT_FOUND"
  | "ROW_NOT_FOUND"
  | "OPTION_NOT_NEW"
  | "DUPLICATE_COMBINATION"
  | "DUPLICATE_ID"
  | "VALUE_FOR_EXISTING_VARIANTS"
  | "SAVED_VARIANT"
  | "SAVED_OPTION"
  | "CURRENT_PRODUCT"
  | "NOT_LINKABLE"
  | "UNSAVED_VARIANT"
  | "SAVED_WITH_STOCK"
  | "LAST_VARIANT";
export type EditFailure = Readonly<{
  code: EditFailureReason;
  projected?: number;
  maximum?: number;
}>;
export type Edit =
  | { success: true; data: EditorDraft }
  | { success: false; error: EditFailure };
export type RowRemoval = "self" | "value" | "option";
export type RowPatch = Partial<
  Readonly<{
    sku: string | null;
    price: number;
    purchasePrice: number | null;
    stock: number;
    hidden: boolean;
  }>
>;
export type Uncreated = readonly Readonly<{
  combination: Readonly<Record<string, string>>;
  label: string;
}>[];

const {
  options: maxOptions,
  valuesPerOption: maxValues,
  variants: maxVariants,
} = PRODUCT_GROUP_LIMITS;

const fail = (
  code: EditFailureReason,
  extra: Partial<EditFailure> = {},
): Edit => ({
  success: false,
  error: { code, ...extra },
});
const done = (draft: EditorDraft): Edit => ({ success: true, data: draft });

type LabelOption = Readonly<{
  id: string;
  values: readonly Readonly<{ id: string; name: string }>[];
}>;

/** «Rojo / 40»: los valores de la combinación en el orden de las opciones. */
export const combinationLabel = (
  options: readonly LabelOption[],
  combination: Readonly<Record<string, string>>,
): string =>
  options
    .flatMap(
      (option) =>
        option.values.find((value) => value.id === combination[option.id])
          ?.name ?? [],
    )
    .join(" / ");

export function createDraft(
  base: EditorBase,
  current: { productId: string } | null = null,
): EditorDraft {
  return {
    saved: false,
    current,
    firstRef: null,
    base,
    options: [],
    rows: [],
    nextRef: 1,
  };
}

export function draftFromGroup(
  group: ProductGroup,
  variants: readonly ProductVariant[],
): EditorDraft {
  const first = variants[0];
  const original = (variant: ProductVariant) => ({
    sku: variant.sku ?? null,
    price: variant.price,
    purchasePrice: variant.purchasePrice || null,
    hidden: variant.hidden,
  });
  return {
    saved: true,
    current: null,
    firstRef: null,
    base: { ...original(first), stock: 0 },
    options: group.options.map((option) => ({
      id: option.id,
      name: option.name,
      saved: true,
      marked: false,
      valueForExistingVariants: null,
      values: option.values.map((value) => ({
        id: value.id,
        name: value.name,
        saved: true,
        marked: false,
      })),
    })),
    rows: variants.map((variant) => {
      const values = variantValues(group.options, variant.variantKey) ?? [];
      return {
        ref: variant.id!,
        productId: variant.id!,
        kind: "existing" as const,
        saved: true,
        combination: Object.fromEntries(
          group.options.flatMap((option, index) =>
            values[index] ? [[option.id, values[index].id]] : [],
          ),
        ),
        ...original(variant),
        stock: variant.stock,
        marked: false,
        original: original(variant),
      };
    }),
    nextRef: 1,
  };
}

// Estado derivado

const liveValues = (option: EditorOption) =>
  option.values.filter((value) => !value.marked);
const liveOptions = (draft: EditorDraft) =>
  draft.options.filter((option) => !option.marked);

/** El valor que una opción quitada deja en las filas que sobreviven. */
function keptValueId(option: EditorOption): string | null {
  const live = liveValues(option);
  return (
    live.find((value) => value.id === option.valueForExistingVariants)?.id ??
    live[0]?.id ??
    null
  );
}

export function removalOf(
  draft: EditorDraft,
  row: EditorRow,
): RowRemoval | null {
  if (
    draft.options.some((option) =>
      option.values.some(
        (value) => value.marked && value.id === row.combination[option.id],
      ),
    )
  )
    return "value";
  if (
    draft.options.some(
      (option) =>
        option.marked && row.combination[option.id] !== keptValueId(option),
    )
  )
    return "option";
  return row.marked ? "self" : null;
}

export function orderedRows(draft: EditorDraft): readonly EditorRow[] {
  const position = (row: EditorRow) => [
    draft.saved && !row.saved ? 1 : 0,
    ...draft.options.map((option) =>
      option.values.findIndex(
        (value) => value.id === row.combination[option.id],
      ),
    ),
  ];
  return [...draft.rows].sort((a, b) => {
    const [left, right] = [position(a), position(b)];
    const at = left.findIndex((part, index) => part !== right[index]);
    return at === -1 ? 0 : left[at] - right[at];
  });
}

export const liveRows = (draft: EditorDraft) =>
  orderedRows(draft).filter((row) => removalOf(draft, row) === null);

export const rowLabel = (draft: EditorDraft, row: EditorRow): string =>
  combinationLabel(draft.options, row.combination);

export const variantCounter = (
  draft: EditorDraft,
): Readonly<{ count: number; maximum: number }> => ({
  count: liveRows(draft).length,
  maximum: maxVariants,
});

// Agregar

type Source = Readonly<{ price: number; purchasePrice: number | null }>;

/** La primera variante que comparte los demás valores de la combinación, de preferencia visible. */
function sourceFor(
  draft: EditorDraft,
  combination: Readonly<Record<string, string>>,
  except?: string,
): Source {
  const rows = liveRows(draft);
  const shared = (row: EditorRow) =>
    draft.options.filter(
      (option) =>
        option.id !== except &&
        row.combination[option.id] === combination[option.id],
    ).length;
  const best = Math.max(0, ...rows.map(shared));
  const candidates = rows.filter((row) => shared(row) === best);
  const picked =
    candidates.find((row) => !row.hidden) ?? candidates[0] ?? rows[0];
  return picked ?? draft.base;
}

const newRow = (
  ref: number,
  combination: Readonly<Record<string, string>>,
  source: Source,
): EditorRow => ({
  ref: `new-${ref}`,
  productId: crypto.randomUUID(),
  kind: "new",
  saved: false,
  combination,
  sku: null,
  price: source.price,
  purchasePrice: source.purchasePrice,
  stock: 0,
  hidden: false,
  marked: false,
  original: null,
});

/** Combinaciones de las listas de valores, la primera opción más lenta, producidas de a una. */
function* combinations(
  lists: readonly (readonly [string, readonly string[]])[],
): Generator<Record<string, string>> {
  if (lists.some(([, values]) => values.length === 0)) return;
  const counters = lists.map(() => 0);
  while (true) {
    yield Object.fromEntries(
      lists.map(([optionId, values], index) => [
        optionId,
        values[counters[index]],
      ]),
    );
    let at = lists.length - 1;
    while (at >= 0 && ++counters[at] === lists[at][1].length)
      counters[at--] = 0;
    if (at < 0) return;
  }
}

const withRows = (
  draft: EditorDraft,
  rows: readonly EditorRow[],
  added: number,
  extra: Partial<EditorDraft> = {},
): EditorDraft => ({
  ...draft,
  rows,
  nextRef: draft.nextRef + added,
  ...extra,
});

/** Ids de opción y de valor comparten un espacio: un id no es opción y valor a la vez. */
const idsOf = (draft: EditorDraft) =>
  new Set(
    draft.options.flatMap((option) => [
      option.id,
      ...option.values.map((value) => value.id),
    ]),
  );

export function addOption(
  draft: EditorDraft,
  input: Readonly<{
    id: string;
    name: string;
    values: readonly Readonly<{ id: string; name: string }>[];
    valueForExistingVariants?: string;
  }>,
): Edit {
  if (input.values.length === 0) return fail("OPTION_WITHOUT_VALUES");
  const taken = idsOf(draft);
  const inputIds = [input.id, ...input.values.map((value) => value.id)];
  if (
    new Set(inputIds).size !== inputIds.length ||
    inputIds.some((id) => taken.has(id))
  )
    return fail("DUPLICATE_ID");
  if (draft.options.length >= maxOptions)
    return fail("TOO_MANY_OPTIONS", { maximum: maxOptions });
  if (input.values.length > maxValues)
    return fail("TOO_MANY_VALUES", { maximum: maxValues });
  const chosen =
    input.values.find((value) => value.id === input.valueForExistingVariants) ??
    input.values[0];
  const option: EditorOption = {
    id: input.id,
    name: input.name,
    saved: false,
    marked: false,
    valueForExistingVariants: draft.saved ? chosen.id : null,
    values: input.values.map((value) => ({
      id: value.id,
      name: value.name,
      saved: false,
      marked: false,
    })),
  };
  const live = liveRows(draft);
  const generating = draft.rows.length === 0 && !draft.saved;
  const projected = generating
    ? input.values.length
    : live.length * input.values.length;
  if (projected > maxVariants)
    return fail("TOO_MANY_VARIANTS", { projected, maximum: maxVariants });
  const options = [...draft.options, option];
  const next = { ...draft, options };
  if (generating) {
    // La primera combinación conserva lo escrito antes; las demás copian solo los precios.
    const rows = input.values.map((value, index): EditorRow => {
      const row = newRow(
        draft.nextRef + index,
        { [option.id]: value.id },
        draft.base,
      );
      if (index > 0) return row;
      return {
        ...row,
        sku: draft.base.sku,
        stock: draft.base.stock,
        ...(draft.current
          ? { productId: draft.current.productId, kind: "existing" as const }
          : {}),
      };
    });
    return done(
      withRows(next, rows, rows.length, {
        firstRef: draft.current ? null : rows[0].ref,
      }),
    );
  }
  const gained = draft.rows.map((row) => ({
    ...row,
    combination: { ...row.combination, [option.id]: chosen.id },
  }));
  let ref = draft.nextRef;
  const copies = live.flatMap((row) =>
    input.values
      .filter((value) => value.id !== chosen.id)
      .map((value) =>
        newRow(ref++, { ...row.combination, [option.id]: value.id }, row),
      ),
  );
  return done(withRows(next, [...gained, ...copies], copies.length));
}

const mapOption = (
  draft: EditorDraft,
  optionId: string,
  change: (option: EditorOption) => EditorOption,
): EditorDraft => ({
  ...draft,
  options: draft.options.map((option) =>
    option.id === optionId ? change(option) : option,
  ),
});

/**
 * Cambia el valor que reciben las variantes guardadas de una opción agregada a un
 * grupo guardado. Las filas guardadas y las copias intercambian valores, así que
 * refs, ediciones e ids se quedan con su fila.
 */
export function setValueForExistingVariants(
  draft: EditorDraft,
  optionId: string,
  valueId: string,
): Edit {
  const option = draft.options.find((candidate) => candidate.id === optionId);
  const current = option && keptValueId(option);
  if (!option) return fail("OPTION_NOT_FOUND");
  if (option.saved || !draft.saved || !current) return fail("OPTION_NOT_NEW");
  if (!liveValues(option).some((value) => value.id === valueId))
    return fail("VALUE_NOT_FOUND");
  const swap = (id: string | undefined) =>
    id === current ? valueId : id === valueId ? current : id;
  // Una marca de quitar pertenece a la combinación, no a la fila.
  const combinationKey = (combination: Readonly<Record<string, string>>) =>
    draft.options.map((candidate) => combination[candidate.id]).join(",");
  const markedBefore = new Set(
    draft.rows
      .filter((row) => !row.saved && row.marked)
      .map((row) => combinationKey(row.combination)),
  );
  const rows = draft.rows.map((row) => {
    const combination = {
      ...row.combination,
      [optionId]: swap(row.combination[optionId]) as string,
    };
    return {
      ...row,
      combination,
      marked: !row.saved && markedBefore.has(combinationKey(combination)),
    };
  });
  return done({
    ...mapOption(draft, optionId, (candidate) => ({
      ...candidate,
      valueForExistingVariants: valueId,
    })),
    rows,
  });
}

export function addValue(
  draft: EditorDraft,
  optionId: string,
  value: Readonly<{ id: string; name: string }>,
): Edit {
  const target = draft.options.find((option) => option.id === optionId);
  if (!target) return fail("OPTION_NOT_FOUND");
  if (liveValues(target).length >= maxValues)
    return fail("TOO_MANY_VALUES", { maximum: maxValues });
  if (idsOf(draft).has(value.id)) return fail("DUPLICATE_ID");
  const others = liveOptions(draft).filter((option) => option.id !== optionId);
  const created = others.reduce(
    (product, option) => product * liveValues(option).length,
    1,
  );
  const projected = liveRows(draft).length + created;
  if (projected > maxVariants)
    return fail("TOO_MANY_VARIANTS", { projected, maximum: maxVariants });
  const options = draft.options.map((option) =>
    option.id === optionId
      ? {
          ...option,
          values: [
            ...option.values,
            { id: value.id, name: value.name, saved: false, marked: false },
          ],
        }
      : option,
  );
  const fixed = Object.fromEntries(
    draft.options
      .filter((option) => option.marked && option.id !== optionId)
      .map((option) => [option.id, keptValueId(option) ?? ""]),
  );
  let ref = draft.nextRef;
  const rows = [
    ...combinations(
      others.map(
        (option) =>
          [option.id, liveValues(option).map((other) => other.id)] as const,
      ),
    ),
  ].map((combination) => {
    const full = { ...fixed, ...combination, [optionId]: value.id };
    return newRow(ref++, full, sourceFor(draft, full, optionId));
  });
  return done(
    withRows({ ...draft, options }, [...draft.rows, ...rows], rows.length),
  );
}

const keyOf = (
  draft: EditorDraft,
  combination: Readonly<Record<string, string>>,
) =>
  liveOptions(draft)
    .map((option) => combination[option.id])
    .join(",");

/** Combinaciones que las opciones permiten y no tienen fila. Usa el producto de los conteos. */
export function uncreatedCount(draft: EditorDraft): number {
  const options = liveOptions(draft);
  if (options.length === 0) return 0;
  return Math.max(
    0,
    options.reduce(
      (product, option) => product * liveValues(option).length,
      1,
    ) - liveRows(draft).length,
  );
}

/** Todas las combinaciones sin crear, en orden guardado. */
export function uncreatedCombinations(draft: EditorDraft): Uncreated {
  const options = liveOptions(draft);
  if (options.length === 0) return [];
  const taken = new Set(
    liveRows(draft).map((row) => keyOf(draft, row.combination)),
  );
  const fixed = Object.fromEntries(
    draft.options
      .filter((option) => option.marked)
      .map((option) => [option.id, keptValueId(option) ?? ""]),
  );
  return [
    ...combinations(
      options.map(
        (option) => [option.id, liveValues(option).map((v) => v.id)] as const,
      ),
    ),
  ]
    .filter((combination) => !taken.has(keyOf(draft, combination)))
    .map((combination) => {
      const full = { ...fixed, ...combination };
      return { combination: full, label: combinationLabel(options, full) };
    });
}

export function addCombination(
  draft: EditorDraft,
  combination: Readonly<Record<string, string>>,
): Edit {
  if (
    liveRows(draft).some(
      (row) => keyOf(draft, row.combination) === keyOf(draft, combination),
    )
  )
    return fail("DUPLICATE_COMBINATION");
  const projected = liveRows(draft).length + 1;
  if (projected > maxVariants)
    return fail("TOO_MANY_VARIANTS", { projected, maximum: maxVariants });
  return done(
    withRows(
      draft,
      [
        ...draft.rows,
        newRow(draft.nextRef, combination, sourceFor(draft, combination)),
      ],
      1,
    ),
  );
}

// Renombrar, mover y editar

const moved = <T>(
  items: readonly T[],
  from: number,
  to: number,
): readonly T[] => {
  if (from < 0) return items;
  const rest = items.filter((_, index) => index !== from);
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, items[from]);
  return rest;
};

export const renameOption = (
  draft: EditorDraft,
  optionId: string,
  name: string,
): EditorDraft => mapOption(draft, optionId, (option) => ({ ...option, name }));
export const renameValue = (
  draft: EditorDraft,
  valueId: string,
  name: string,
): EditorDraft => ({
  ...draft,
  options: draft.options.map((option) => ({
    ...option,
    values: option.values.map((value) =>
      value.id === valueId ? { ...value, name } : value,
    ),
  })),
});
export const moveValue = (
  draft: EditorDraft,
  optionId: string,
  valueId: string,
  to: number,
): EditorDraft =>
  mapOption(draft, optionId, (option) => ({
    ...option,
    values: moved(
      option.values,
      option.values.findIndex((value) => value.id === valueId),
      to,
    ),
  }));

const mapRows = (
  draft: EditorDraft,
  change: (row: EditorRow) => EditorRow,
  only?: ReadonlySet<string>,
): EditorDraft => ({
  ...draft,
  rows: draft.rows.map((row) =>
    !only || only.has(row.ref) ? change(row) : row,
  ),
});

export const setRow = (
  draft: EditorDraft,
  ref: string,
  patch: RowPatch,
): EditorDraft =>
  mapRows(draft, (row) => ({ ...row, ...patch }), new Set([ref]));

/** **Aplicar a todas**: copia un precio de venta o de compra a todas las filas vivas. */
export function applyToAll(
  draft: EditorDraft,
  patch: Pick<RowPatch, "price" | "purchasePrice">,
): EditorDraft {
  return mapRows(
    draft,
    (row) => ({ ...row, ...patch }),
    new Set(liveRows(draft).map((row) => row.ref)),
  );
}

/**
 * El producto suelto que se convierte pasa a otra combinación: las dos filas
 * intercambian producto, stock, código y precios.
 */
export function chooseCurrentRow(draft: EditorDraft, ref: string): EditorDraft {
  const from = draft.rows.find(
    (row) => draft.current && row.productId === draft.current.productId,
  );
  const to = draft.rows.find((row) => row.ref === ref);
  if (!from || !to || from === to || to.saved) return draft;
  const identity = (row: EditorRow) => ({
    productId: row.productId,
    kind: row.kind,
    sku: row.sku,
    stock: row.stock,
    price: row.price,
    purchasePrice: row.purchasePrice,
  });
  return mapRows(draft, (row) =>
    row === from
      ? { ...row, ...identity(to) }
      : row === to
        ? { ...row, ...identity(from) }
        : row,
  );
}

/** Vincula un producto existente a una fila nueva: la fila toma su precio, stock y código. */
export function linkExisting(
  draft: EditorDraft,
  ref: string,
  product: Readonly<{
    id: string;
    price: number;
    purchasePrice: number | null;
    stock: number;
    sku: string | null;
  }>,
): Edit {
  const row = draft.rows.find((candidate) => candidate.ref === ref);
  if (!row) return fail("ROW_NOT_FOUND");
  if (row.saved || row.kind === "existing") return fail("NOT_LINKABLE");
  return done(
    mapRows(
      draft,
      (candidate) => ({
        ...candidate,
        productId: product.id,
        kind: "existing",
        price: product.price,
        purchasePrice: product.purchasePrice,
        stock: product.stock,
        sku: product.sku,
      }),
      new Set([ref]),
    ),
  );
}

// Quitar: nada desaparece antes de guardar, se marca y se puede deshacer

/** Solo una combinación sin guardar se marca: una guardada se elimina desde su propia fila. */
export function removeRow(draft: EditorDraft, ref: string): Edit {
  const row = draft.rows.find((candidate) => candidate.ref === ref);
  if (!row) return fail("ROW_NOT_FOUND");
  if (row.saved) return fail("SAVED_VARIANT");
  if (row.productId === draft.current?.productId)
    return fail("CURRENT_PRODUCT");
  return done(
    carryFirst(
      mapRows(
        draft,
        (candidate) => ({ ...candidate, marked: true }),
        new Set([ref]),
      ),
    ),
  );
}

/**
 * Al crear, si se quita la fila que tomó la cantidad y el código escritos, pasan
 * a la primera fila que queda, salvo lo que ya se escribió en ella.
 */
function carryFirst(draft: EditorDraft): EditorDraft {
  const from = draft.rows.find((row) => row.ref === draft.firstRef);
  const to = liveRows(draft)[0];
  if (!from || !to || removalOf(draft, from) === null) return draft;
  return {
    ...mapRows(draft, (row) =>
      row === to
        ? {
            ...row,
            sku: row.sku ?? from.sku,
            stock: row.stock === 0 ? from.stock : row.stock,
          }
        : row === from
          ? { ...row, sku: null, stock: 0 }
          : row,
    ),
    firstRef: to.ref,
  };
}

/** Por qué un valor no se puede quitar, o `null` si se puede. */
export function removalBlock(
  draft: EditorDraft,
  valueId: string,
): "stock" | "last" | "current" | "existing" | null {
  const option = draft.options.find((candidate) =>
    candidate.values.some((value) => value.id === valueId),
  );
  if (!option) return null;
  if (
    draft.rows.some(
      (row) =>
        row.productId === draft.current?.productId &&
        row.combination[option.id] === valueId,
    )
  )
    return "current";
  if (draft.saved && !option.saved && keptValueId(option) === valueId)
    return "existing";
  if (option.values.find((value) => value.id === valueId)?.saved) {
    // Quitar un valor guardado elimina sus variantes: cada una debe poder eliminarse.
    if (
      draft.rows.some(
        (row) =>
          row.saved &&
          row.stock !== 0 &&
          row.combination[option.id] === valueId &&
          removalOf(draft, row) === null,
      )
    )
      return "stock";
    if (liveRows(markValue(draft, valueId, true)).length === 0) return "last";
  }
  return null;
}

const markValue = (
  draft: EditorDraft,
  valueId: string,
  marked: boolean,
): EditorDraft => ({
  ...draft,
  options: draft.options.map((option) => ({
    ...option,
    values: option.values.map((value) =>
      value.id === valueId ? { ...value, marked } : value,
    ),
  })),
});

/** Un valor sin guardar, o uno guardado cuyas variantes se pueden eliminar; nunca el del producto que se convierte. */
export function removeValue(draft: EditorDraft, valueId: string): Edit {
  const option = draft.options.find((candidate) =>
    candidate.values.some((value) => value.id === valueId),
  );
  if (!option) return fail("VALUE_NOT_FOUND");
  const block = removalBlock(draft, valueId);
  if (block === "stock") return fail("SAVED_WITH_STOCK");
  if (block === "last") return fail("LAST_VARIANT");
  if (block === "current") return fail("CURRENT_PRODUCT");
  if (block === "existing") return fail("VALUE_FOR_EXISTING_VARIANTS");
  return done(carryFirst(markValue(draft, valueId, true)));
}

/**
 * **Eliminar** en una fila guardada: se marca y se elimina al guardar. El stock
 * y la última variante se comprueban aquí; las ventas y los packs, al guardar.
 */
export function removeSavedRow(draft: EditorDraft, ref: string): Edit {
  const row = draft.rows.find((candidate) => candidate.ref === ref);
  if (!row) return fail("ROW_NOT_FOUND");
  if (!row.saved) return fail("UNSAVED_VARIANT");
  if (row.stock !== 0) return fail("SAVED_WITH_STOCK");
  const next = mapRows(
    draft,
    (candidate) => ({ ...candidate, marked: true }),
    new Set([ref]),
  );
  if (liveRows(next).length === 0) return fail("LAST_VARIANT");
  return done(next);
}

/** Variantes guardadas que se eliminarán al guardar, en el orden de la tabla. */
export const pendingDeletions = (draft: EditorDraft): readonly EditorRow[] =>
  orderedRows(draft).filter(
    (row) => row.saved && removalOf(draft, row) !== null,
  );

/** Devuelve una variante marcada para eliminar, y los valores quitados que la sostenían. */
export function restoreRow(draft: EditorDraft, ref: string): EditorDraft {
  const row = draft.rows.find((candidate) => candidate.ref === ref);
  if (!row) return draft;
  return {
    ...mapRows(
      draft,
      (candidate) => ({ ...candidate, marked: false }),
      new Set([ref]),
    ),
    options: draft.options.map((option) => ({
      ...option,
      values: option.values.map((value) =>
        value.id === row.combination[option.id]
          ? { ...value, marked: false }
          : value,
      ),
    })),
  };
}

/** Solo una opción sin guardar: quitar una guardada queda fuera de esta versión. */
export function removeOption(draft: EditorDraft, optionId: string): Edit {
  const option = draft.options.find((candidate) => candidate.id === optionId);
  if (!option) return fail("OPTION_NOT_FOUND");
  if (option.saved) return fail("SAVED_OPTION");
  // Al convertir, las filas que sobreviven son las del valor del producto actual.
  const current = draft.rows.find(
    (row) => row.productId === draft.current?.productId,
  );
  return done(
    carryFirst(
      mapOption(draft, optionId, (candidate) => ({
        ...candidate,
        marked: true,
        valueForExistingVariants:
          current?.combination[optionId] ?? candidate.valueForExistingVariants,
      })),
    ),
  );
}
export const undoRemoveOption = (
  draft: EditorDraft,
  optionId: string,
): EditorDraft =>
  mapOption(draft, optionId, (option) => ({ ...option, marked: false }));

// Lo que se envía al guardar

/** Las opciones sin un valor vivo no se envían: no tienen variantes. */
const bodyOptions = (draft: EditorDraft) =>
  liveOptions(draft).filter((option) => liveValues(option).length > 0);

export type GroupMeta = Pick<
  SaveProductGroupInput,
  | "groupId"
  | "expectedUpdatedAt"
  | "name"
  | "description"
  | "kitchenId"
  | "categoryIds"
  | "modifierIds"
  | "photo"
>;

export function buildSaveInput(
  draft: EditorDraft,
  meta: GroupMeta,
): SaveProductGroupInput {
  const options = bodyOptions(draft);
  return {
    ...meta,
    options: options.map((option) => ({
      id: option.id,
      name: option.name.trim(),
      values: liveValues(option).map((value) => ({
        id: value.id,
        name: value.name.trim(),
      })),
    })),
    // El producto de la ficha va primero: el servidor toma de él el destino y los modificadores de los vinculados.
    variants: [...liveRows(draft)]
      .sort(
        (a, b) =>
          Number(b.productId === draft.current?.productId) -
          Number(a.productId === draft.current?.productId),
      )
      .map((row) => {
        const common = {
          productId: row.productId,
          valueIds: options.map((option) => row.combination[option.id]),
          sku: row.sku?.trim() || null,
          price: row.price,
          purchasePrice: row.purchasePrice,
          hidden: row.hidden,
        };
        return row.kind === "new"
          ? { kind: "new" as const, ...common, initialStock: row.stock }
          : { kind: "existing" as const, ...common };
      }),
    deletedProductIds: draft.rows
      .filter((row) => row.saved && removalOf(draft, row) !== null)
      .map((row) => row.productId),
  };
}

/** Problemas que el servidor también rechazaría, por producto, para marcar la fila antes de enviar. */
export function rowIssues(draft: EditorDraft): Record<string, string> {
  const issues: Record<string, string> = {};
  for (const row of liveRows(draft)) {
    if (!(row.price > 0))
      issues[row.productId] = "Escribe un precio mayor que cero";
    else if (row.sku?.trim() && !SkuSchema.safeParse(row.sku.trim()).success)
      issues[row.productId] =
        "El código solo puede contener letras, números y guion bajo";
  }
  return issues;
}
