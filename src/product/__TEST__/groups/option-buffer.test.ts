import { describe, expect, test } from "vitest";
import {
  createDraft,
  liveRows,
  orderedRows,
  rowLabel,
  type EditorDraft,
} from "@/product/groups/use-cases/variant-draft";
import {
  applyOptionBuffer,
  bufferChanged,
  bufferFromOption,
  newOptionBuffer,
  optionIssues,
  type OptionBuffer,
} from "@/product/groups/use-cases/option-buffer";

const base = { sku: null, price: 39.9, purchasePrice: null, stock: 4 };
let counter = 0;
const id = () =>
  `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
const buffer = (
  name: string,
  texts: readonly string[],
  overrides: Partial<OptionBuffer> = {},
): OptionBuffer => ({
  ...newOptionBuffer(id()),
  name,
  values: texts.map((text) => ({ id: id(), text })),
  ...overrides,
});
const withOption = (
  draft: EditorDraft,
  name: string,
  texts: readonly string[],
): EditorDraft => {
  const result = applyOptionBuffer(draft, buffer(name, texts));
  if (!result.success) throw new Error(result.error.code);
  return result.data;
};

test("applies a new option with trimmed names and no blank values", () => {
  const result = applyOptionBuffer(
    createDraft(base),
    buffer("  Talla ", [" S", "", "M "]),
  );
  expect(result.success && result.data.options[0]).toMatchObject({
    name: "Talla",
    values: [{ name: "S" }, { name: "M" }],
  });
});

test("reports a name that repeats another option and values that repeat ignoring case and spaces", () => {
  const draft = withOption(createDraft(base), "Talla", ["S", "M"]);
  expect(optionIssues(draft, buffer("talla ", ["Azul"]))).toEqual([
    { kind: "NAME_DUPLICATE", name: "talla" },
  ]);
  const repeated = buffer("Color", ["m", "M "]);
  expect(optionIssues(draft, repeated)).toEqual([
    { kind: "VALUE_DUPLICATE", valueId: repeated.values[1].id, text: "M" },
  ]);
});

test("reports an empty name, no values and names over thirty characters", () => {
  const draft = createDraft(base);
  expect(optionIssues(draft, buffer("", ["S"]))).toEqual([
    { kind: "NAME_REQUIRED" },
  ]);
  expect(optionIssues(draft, buffer("Talla", []))).toEqual([
    { kind: "NO_VALUES" },
  ]);
  const long = buffer("x".repeat(31), ["S"]);
  expect(optionIssues(draft, long)).toEqual([{ kind: "NAME_TOO_LONG" }]);
});

test("reports more than thirty values", () => {
  const issues = optionIssues(
    createDraft(base),
    buffer(
      "Talla",
      Array.from({ length: 31 }, (_, index) => `T${index}`),
    ),
  );
  expect(issues).toContainEqual({ kind: "TOO_MANY_VALUES", maximum: 30 });
});

test("reports 120 combinations with the value counts of every option when a new product passes the limit", () => {
  const draft = withOption(
    withOption(createDraft(base), "Talla", ["S", "M", "L", "XL", "XXL"]),
    "Color",
    ["Negro", "Azul", "Rojo", "Blanco", "Verde", "Gris"],
  );
  expect(
    optionIssues(
      draft,
      buffer("Manga", ["Corta", "Larga", "Tres cuartos", "Sin manga"]),
    ),
  ).toEqual([
    {
      kind: "TOO_MANY_VARIANTS",
      maximum: 100,
      projected: 120,
      saved: false,
      current: 30,
      counts: [
        { name: "Talla", count: 5 },
        { name: "Color", count: 6 },
        { name: "Manga", count: 4 },
      ],
    },
  ]);
});

test("reports current and new variants when a saved product passes the limit", () => {
  const saved: EditorDraft = {
    ...withOption(
      withOption(createDraft(base), "Talla", [
        "S",
        "M",
        "L",
        "XL",
        "XXL",
        "XXXL",
        "A",
        "B",
        "C",
        "D",
        "E",
        "F",
        "G",
        "H",
      ]),
      "Color",
      ["Negro", "Azul", "Rojo", "Blanco", "Verde", "Gris", "Rosa"],
    ),
    saved: true,
  };
  const option = saved.options[0];
  const more = {
    ...bufferFromOption(option),
    values: [...bufferFromOption(option).values, { id: id(), text: "XXXXL" }],
  };
  const [issue] = optionIssues(saved, more);
  expect(issue).toMatchObject({
    kind: "TOO_MANY_VARIANTS",
    saved: true,
    current: 98,
    projected: 105,
  });
});

test("renames, adds and moves the values of a saved option in one step", () => {
  const draft = withOption(createDraft(base), "Talla", ["S", "M"]);
  const option = draft.options[0];
  const edited: OptionBuffer = {
    ...bufferFromOption(option),
    name: "Tallas",
    values: [
      { id: id(), text: "XS" },
      { id: option.values[1].id, text: "Mediana" },
      { id: option.values[0].id, text: "S" },
    ],
  };
  expect(optionIssues(draft, edited)).toEqual([]);
  const applied = applyOptionBuffer(draft, edited);
  expect(applied.success && applied.data.options[0]).toMatchObject({
    name: "Tallas",
    values: [{ name: "XS" }, { name: "Mediana" }, { name: "S" }],
  });
  expect(
    applied.success &&
      orderedRows(applied.data).map((row) => rowLabel(applied.data, row)),
  ).toEqual(["XS", "Mediana", "S"]);
});

test("a buffer is changed only when it differs from the draft", () => {
  const draft = withOption(createDraft(base), "Talla", ["S", "M"]);
  const same = bufferFromOption(draft.options[0]);
  expect(bufferChanged(draft, same)).toBe(false);
  expect(bufferChanged(draft, { ...same, name: "Tallas" })).toBe(true);
  expect(bufferChanged(draft, newOptionBuffer(id()))).toBe(false);
  expect(
    bufferChanged(draft, { ...newOptionBuffer(id()), name: "Color" }),
  ).toBe(true);
});

test("quitar un valor aplicado y sin guardar lo saca de la opción y de las variantes", () => {
  const draft = withOption(createDraft(base), "Color", ["Rojo", "Negro"]);
  const option = draft.options[0];
  const edited: OptionBuffer = {
    ...bufferFromOption(option),
    values: bufferFromOption(option).values.filter(
      (value) => value.text !== "Negro",
    ),
  };
  expect(optionIssues(draft, edited)).toEqual([]);
  const applied = applyOptionBuffer(draft, edited);
  expect(applied.success).toBe(true);
  if (!applied.success) return;
  expect(
    liveRows(applied.data).map((row) => rowLabel(applied.data, row)),
  ).toEqual(["Rojo"]);
});

describe("reabrir una opción tras quitar un valor", () => {
  const removeAndReopen = () => {
    const draft = withOption(createDraft(base), "Talla", ["S", "M", "L"]);
    const option = draft.options[0];
    const edited = applyOptionBuffer(draft, {
      ...bufferFromOption(option),
      values: bufferFromOption(option).values.filter((v) => v.text !== "M"),
    });
    if (!edited.success) throw new Error(edited.error.code);
    return edited.data;
  };

  test("el valor quitado no vuelve como fantasma", () => {
    const draft = removeAndReopen();
    expect(
      bufferFromOption(draft.options[0]).values.map((v) => v.text),
    ).toEqual(["S", "L"]);
  });

  test("volver a escribirlo lo agrega como valor nuevo", () => {
    const draft = removeAndReopen();
    const reopened = bufferFromOption(draft.options[0]);
    const retyped = applyOptionBuffer(draft, {
      ...reopened,
      values: [...reopened.values, { id: id(), text: "M" }],
    });
    expect(retyped.success).toBe(true);
    if (!retyped.success) return;
    expect(
      retyped.data.options[0].values
        .filter((v) => !v.marked)
        .map((v) => v.name),
    ).toEqual(["S", "L", "M"]);
  });

  test("renombrar tras reabrir cambia el valor sin duplicarlo", () => {
    const draft = removeAndReopen();
    const reopened = bufferFromOption(draft.options[0]);
    const renamed = applyOptionBuffer(draft, {
      ...reopened,
      values: reopened.values.map((v) =>
        v.text === "L" ? { ...v, text: "XL" } : v,
      ),
    });
    expect(renamed.success).toBe(true);
    if (!renamed.success) return;
    expect(
      renamed.data.options[0].values
        .filter((v) => !v.marked)
        .map((v) => v.name),
    ).toEqual(["S", "XL"]);
  });
});

const savedOption = (count: number): EditorDraft => {
  const draft = withOption(
    createDraft(base),
    "Talla",
    Array.from({ length: count }, (_, index) => `T${index}`),
  );
  return {
    ...draft,
    saved: true,
    options: draft.options.map((o) => ({
      ...o,
      saved: true,
      values: o.values.map((v) => ({ ...v, saved: true })),
    })),
    rows: draft.rows.map((r) => ({ ...r, saved: true })),
  };
};

test("quitar un valor guardado en el editor lo marca al pulsar Listo y sus variantes se eliminan", () => {
  const draft = savedOption(3);
  const option = draft.options[0];
  const edited: OptionBuffer = {
    ...bufferFromOption(option),
    values: bufferFromOption(option).values.slice(0, 2),
  };
  expect(optionIssues(draft, edited)).toEqual([]);
  const applied = applyOptionBuffer(draft, edited);
  expect(applied.success).toBe(true);
  if (!applied.success) return;
  expect(applied.data.options[0].values.map((v) => v.marked)).toEqual([
    false,
    false,
    true,
  ]);
  expect(liveRows(applied.data)).toHaveLength(2);
  // Reabrir no devuelve el valor quitado.
  expect(bufferFromOption(applied.data.options[0]).values).toHaveLength(2);
});

test("con 30 valores, tras quitar uno, agregar el último pasa y uno más da un aviso en lugar de no hacer nada", () => {
  const draft = savedOption(30);
  const option = draft.options[0];
  const original = bufferFromOption(option);
  const removed = applyOptionBuffer(draft, {
    ...original,
    values: original.values.slice(0, -1),
  });
  if (!removed.success) throw new Error(removed.error.code);
  const reopened = bufferFromOption(removed.data.options[0]);
  const again: OptionBuffer = {
    ...reopened,
    values: [...reopened.values, { id: id(), text: "Nuevo" }],
  };
  expect(optionIssues(removed.data, again)).toEqual([]);
  expect(applyOptionBuffer(removed.data, again).success).toBe(true);
  const over: OptionBuffer = {
    ...again,
    values: [...again.values, { id: id(), text: "Otro" }],
  };
  expect(optionIssues(removed.data, over)).toEqual([
    { kind: "TOO_MANY_VALUES", maximum: 30 },
  ]);
});
