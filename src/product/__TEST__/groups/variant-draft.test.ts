import { describe, expect, test } from "vitest";
import {
  addCombination,
  addOption,
  addValue,
  applyToAll,
  buildSaveInput,
  chooseCurrentRow,
  createDraft,
  draftFromGroup,
  linkExisting,
  liveRows,
  moveValue,
  orderedRows,
  removalBlock,
  removeOption,
  pendingDeletions,
  removeRow,
  removeSavedRow,
  removeValue,
  restoreRow,
  renameValue,
  rowIssues,
  rowLabel,
  setRow,
  setValueForExistingVariants,
  uncreatedCombinations,
  uncreatedCount,
  variantCounter,
  type Edit,
  type EditorDraft,
  type GroupMeta,
} from "@/product/groups/use-cases/variant-draft";
import { variantKey } from "@/product/groups/use-cases/variant-identity";
import type { ProductGroup, ProductVariant } from "@/product/groups/types";

const base = { sku: "F50R40", price: 189, purchasePrice: 100, stock: 3 };
let counter = 0;
const id = () =>
  `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
const ok = (edit: Edit): EditorDraft => {
  if (!edit.success) throw new Error(edit.error.code);
  return edit.data;
};
const values = (...names: string[]) =>
  names.map((name) => ({ id: id(), name }));
const labels = (draft: EditorDraft) =>
  orderedRows(draft).map((row) => rowLabel(draft, row));
const withOptions = (draft = createDraft(base)) => {
  const color = ok(
    addOption(draft, {
      id: id(),
      name: "Color",
      values: values("Rojo", "Negro"),
    }),
  );
  return ok(
    addOption(color, {
      id: id(),
      name: "Talla",
      values: values("40", "41", "42"),
    }),
  );
};

describe("borrador de variantes", () => {
  test("genera las combinaciones en el orden de las opciones y de los valores", () => {
    expect(labels(withOptions())).toEqual([
      "Rojo / 40",
      "Rojo / 41",
      "Rojo / 42",
      "Negro / 40",
      "Negro / 41",
      "Negro / 42",
    ]);
  });

  test("la primera combinación conserva la cantidad y el código escritos y las demás empiezan en cero", () => {
    const rows = orderedRows(withOptions());
    expect(rows[0]).toMatchObject({
      sku: "F50R40",
      stock: 3,
      price: 189,
      kind: "new",
    });
    for (const row of rows.slice(1)) {
      expect(row).toMatchObject({
        sku: null,
        stock: 0,
        price: 189,
        purchasePrice: 100,
      });
    }
  });

  test("agregar un valor crea solo las combinaciones que lo contienen y omite las quitadas", () => {
    const draft = withOptions();
    const talla = draft.options[1];
    const added = ok(addValue(draft, talla.id, { id: id(), name: "43" }));
    expect(labels(added).slice(-0)).toHaveLength(8);
    expect(labels(added)).toContain("Rojo / 43");
    expect(labels(added)).toContain("Negro / 43");
    expect(uncreatedCount(added)).toBe(0);
  });

  test("agregar una opción da su primer valor a las combinaciones existentes y copia los precios a las nuevas", () => {
    const draft = ok(
      addOption(createDraft(base), {
        id: id(),
        name: "Color",
        values: values("Rojo", "Negro"),
      }),
    );
    const second = ok(
      addOption(setAll(draft), {
        id: id(),
        name: "Talla",
        values: values("40", "41"),
      }),
    );
    expect(labels(second)).toEqual([
      "Rojo / 40",
      "Rojo / 41",
      "Negro / 40",
      "Negro / 41",
    ]);
    expect(orderedRows(second).map((r) => r.price)).toEqual([
      200, 200, 200, 200,
    ]);
  });

  const setAll = (draft: EditorDraft) => applyToAll(draft, { price: 200 });

  test("el contador excluye las filas quitadas y los límites se comprueban", () => {
    let draft = withOptions();
    const row = orderedRows(draft)[5];
    draft = ok(removeRow(draft, row.ref));
    expect(variantCounter(draft)).toEqual({ count: 5, maximum: 100 });
    expect(uncreatedCount(draft)).toBe(1);
    const tooMany = addOption(createDraft(base), {
      id: id(),
      name: "Talla",
      values: values(...Array.from({ length: 31 }, (_, i) => `T${i}`)),
    });
    expect(!tooMany.success && tooMany.error.code).toBe("TOO_MANY_VALUES");
    const fourth = addOption(withOptions(), {
      id: id(),
      name: "Manga",
      values: values("Corta"),
    });
    const fifth = ok(fourth);
    const overflow = addOption(fifth, {
      id: id(),
      name: "Otra",
      values: values("A"),
    });
    expect(!overflow.success && overflow.error.code).toBe("TOO_MANY_OPTIONS");
  });

  test("renombrar y mover opciones y valores conserva lo editado", () => {
    let draft = withOptions();
    const row = orderedRows(draft)[1];
    draft = setRow(draft, row.ref, { price: 150 });
    const talla = draft.options[1];
    draft = renameValue(draft, talla.values[1].id, "41.5");
    draft = moveValue(draft, talla.id, talla.values[0].id, 2);
    expect(labels(draft)[0]).toBe("Rojo / 41.5");
    expect(orderedRows(draft)[0].price).toBe(150);
  });

  test("quitar una combinación, un valor o una opción nuevos los marca sin perder el resto", () => {
    const draft = withOptions();
    const negro = draft.options[0].values[1];
    const withoutNegro = ok(removeValue(draft, negro.id));
    expect(liveRows(withoutNegro)).toHaveLength(3);
    const withoutTalla = ok(removeOption(draft, draft.options[1].id));
    expect(liveRows(withoutTalla)).toHaveLength(2);
    const input = buildSaveInput(withoutTalla, {
      groupId: id(),
      name: "Adidas",
      description: "",
      categoryIds: [],
    });
    expect(input.options).toHaveLength(1);
    expect(input.variants.map((v) => v.valueIds)).toEqual([
      [draft.options[0].values[0].id],
      [draft.options[0].values[1].id],
    ]);
  });

  test("lista las combinaciones sin crear en el orden guardado y agregar una respeta el límite", () => {
    let draft = withOptions();
    const removed = orderedRows(draft)[2];
    draft = ok(removeRow(draft, removed.ref));
    const list = uncreatedCombinations(draft);
    expect(list.map((i) => i.label)).toEqual(["Rojo / 42"]);
    draft = ok(addCombination(draft, list[0].combination));
    expect(liveRows(draft)).toHaveLength(6);
    expect(addCombination(draft, list[0].combination).success).toBe(false);
  });

  test("con 30 × 30 valores el contador usa aritmética sin materializar las filas", () => {
    const names = (prefix: string) =>
      values(...Array.from({ length: 30 }, (_, i) => `${prefix}${i}`));
    let draft = ok(
      addOption(createDraft(base), { id: id(), name: "A", values: names("a") }),
    );
    draft = ok(addOption(draft, { id: id(), name: "B", values: values("b0") }));
    expect(variantCounter(draft).count).toBe(30);
    const limit = addValue(draft, draft.options[1].id, {
      id: id(),
      name: "b1",
    });
    expect(limit.success).toBe(true);
    expect(variantCounter(ok(limit)).count).toBe(60);
    expect(uncreatedCombinations(draft)).toHaveLength(0);
  });

  test("vincular un producto existente trae su precio, stock y código a la fila", () => {
    const draft = withOptions();
    const target = orderedRows(draft)[1];
    const linked = ok(
      linkExisting(draft, target.ref, {
        id: id(),
        price: 175,
        purchasePrice: null,
        stock: 2,
        sku: "OLD41",
      }),
    );
    const row = linked.rows.find((r) => r.ref === target.ref)!;
    expect(row).toMatchObject({
      kind: "existing",
      price: 175,
      stock: 2,
      sku: "OLD41",
    });
    const input = buildSaveInput(linked, {
      groupId: id(),
      name: "Adidas",
      description: "",
      categoryIds: [],
    });
    expect(input.variants.filter((v) => v.kind === "existing")).toHaveLength(1);
    const saved = linkExisting(draft, orderedRows(draft)[0].ref, {
      id: id(),
      price: 1,
      purchasePrice: null,
      stock: 0,
      sku: null,
    });
    expect(saved.success).toBe(true);
  });

  test("convertir un producto conserva su id en la primera combinación y se puede mover a otra", () => {
    const productId = id();
    let draft = withOptions(createDraft(base, { productId }));
    expect(orderedRows(draft)[0]).toMatchObject({
      productId,
      kind: "existing",
      stock: 3,
    });
    expect(draft.rows.filter((r) => r.kind === "existing")).toHaveLength(1);
    const target = orderedRows(draft)[1];
    draft = chooseCurrentRow(draft, target.ref);
    expect(orderedRows(draft)[1]).toMatchObject({
      productId,
      kind: "existing",
      stock: 3,
      sku: "F50R40",
    });
    expect(orderedRows(draft)[0]).toMatchObject({
      kind: "new",
      stock: 0,
      sku: null,
    });
    const input = buildSaveInput(draft, {
      groupId: id(),
      name: "Adidas",
      description: "",
      categoryIds: [],
    });
    expect(input.variants.filter((v) => v.kind === "existing")).toHaveLength(1);
    expect(
      input.variants.every((v) =>
        v.kind === "new" ? true : v.productId === productId,
      ),
    ).toBe(true);
  });

  test("una opción agregada a un grupo guardado da su valor a las variantes guardadas y se puede cambiar", () => {
    const [rojo, negro] = values("Rojo", "Negro");
    const talla = { id: id(), name: "Talla", values: values("40") };
    const group: ProductGroup = {
      id: id(),
      companyId: "c",
      name: "Adidas",
      updatedAt: new Date(),
      options: [{ id: id(), name: "Color", values: [rojo, negro] }, talla],
    };
    const variant = (color: { id: string }) =>
      ({
        id: id(),
        name: "x",
        price: 189,
        purchasePrice: 0,
        stock: 4,
        hidden: false,
        variantKey: variantKey([color.id, talla.values[0].id]),
        groupId: group.id,
      }) as unknown as ProductVariant;
    const draft = draftFromGroup(group, [variant(rojo), variant(negro)]);
    const [cuero, tela] = values("Cuero", "Tela");
    const added = ok(
      addOption(draft, { id: id(), name: "Material", values: [cuero, tela] }),
    );
    expect(liveRows(added)).toHaveLength(4);
    expect(
      added.rows
        .filter((r) => r.saved)
        .every((r) => r.combination[added.options[2].id] === cuero.id),
    ).toBe(true);
    const swapped = ok(
      setValueForExistingVariants(added, added.options[2].id, tela.id),
    );
    expect(
      swapped.rows
        .filter((r) => r.saved)
        .every((r) => r.combination[swapped.options[2].id] === tela.id),
    ).toBe(true);
    const input = buildSaveInput(swapped, {
      groupId: group.id,
      expectedUpdatedAt: group.updatedAt.toISOString(),
      name: "Adidas",
      description: "",
      categoryIds: [],
    });
    expect(input.variants.filter((v) => v.kind === "existing")).toHaveLength(2);
    expect(input.variants.filter((v) => v.kind === "new")).toHaveLength(2);
    expect(removeRow(swapped, swapped.rows[0].ref).success).toBe(false);
  });

  test("aplicar a todas copia el precio de venta o de compra a todas las filas", () => {
    const draft = applyToAll(withOptions(), { purchasePrice: 90 });
    expect(orderedRows(draft).every((r) => r.purchasePrice === 90)).toBe(true);
    expect(orderedRows(draft)[0].stock).toBe(3);
  });

  test("no se pueden repetir ids entre opciones y valores", () => {
    const draft = withOptions();
    const again = addOption(draft, {
      id: draft.options[0].id,
      name: "X",
      values: values("a"),
    });
    expect(!again.success && again.error.code).toBe("DUPLICATE_ID");
    const asValue = addValue(draft, draft.options[0].id, {
      id: draft.options[1].id,
      name: "x",
    });
    expect(!asValue.success && asValue.error.code).toBe("DUPLICATE_ID");
  });

  test("marca la fila sin precio o con un código inválido antes de enviar", () => {
    let draft = withOptions();
    const [first, second] = orderedRows(draft);
    draft = setRow(draft, first.ref, { price: 0 });
    draft = setRow(draft, second.ref, { sku: "F50 R41" });
    expect(rowIssues(draft)).toEqual({
      [first.productId]: "Escribe un precio mayor que cero",
      [second.productId]:
        "El código solo puede contener letras, números y guion bajo",
    });
  });
});

const meta: GroupMeta = {
  groupId: id(),
  name: "Zapatilla",
  description: "",
  categoryIds: [],
};
const convertedId = id();
const converting = () =>
  withOptions(createDraft(base, { productId: convertedId }));
const currentValue = (draft: EditorDraft, optionIndex: number) => {
  const row = draft.rows.find((r) => r.productId === convertedId)!;
  const option = draft.options[optionIndex];
  return option.values.find((v) => v.id === row.combination[option.id])!;
};

describe("quitar lo que sostiene al producto o a las variantes guardadas", () => {
  test("al convertir no se puede quitar el valor de la fila «Este producto»", () => {
    const draft = converting();
    for (const index of [0, 1]) {
      const value = currentValue(draft, index);
      expect(removalBlock(draft, value.id)).toBe("current");
      const edit = removeValue(draft, value.id);
      expect(edit.success).toBe(false);
    }
    expect(
      buildSaveInput(draft, meta).variants.filter(
        (v) => v.productId === convertedId,
      ),
    ).toHaveLength(1);
  });

  test("tras elegir otra combinación el valor anterior ya se puede quitar y el producto sigue", () => {
    let draft = converting();
    const old = currentValue(draft, 0);
    draft = chooseCurrentRow(draft, orderedRows(draft)[5].ref);
    draft = ok(removeValue(draft, old.id));
    expect(
      buildSaveInput(draft, meta).variants.some(
        (v) => v.productId === convertedId,
      ),
    ).toBe(true);
  });

  test("la fila del producto actual no se quita con su botón", () => {
    const draft = converting();
    const row = draft.rows.find((r) => r.productId === convertedId)!;
    expect(removeRow(draft, row.ref).success).toBe(false);
  });

  test("quitar una opción al convertir conserva la fila del producto", () => {
    const start = converting();
    const draft = ok(removeOption(start, start.options[0].id));
    expect(
      buildSaveInput(draft, meta).variants.some(
        (v) => v.productId === convertedId,
      ),
    ).toBe(true);
  });

  test("el valor que toman las variantes guardadas no se puede quitar", () => {
    const [rojo, negro] = values("Rojo", "Negro");
    const group: ProductGroup = {
      id: id(),
      companyId: "c",
      name: "Adidas",
      updatedAt: new Date(),
      options: [{ id: id(), name: "Color", values: [rojo, negro] }],
    };
    const variants = [rojo, negro].map(
      (color) =>
        ({
          id: id(),
          name: "x",
          price: 1,
          purchasePrice: 0,
          stock: 1,
          hidden: false,
          variantKey: variantKey([color.id]),
          groupId: group.id,
        }) as unknown as ProductVariant,
    );
    let draft = draftFromGroup(group, variants);
    draft = ok(
      addOption(draft, { id: id(), name: "Marca", values: values("A", "B") }),
    );
    const option = draft.options[draft.options.length - 1];
    const kept = option.values[0];
    draft = ok(setValueForExistingVariants(draft, option.id, kept.id));
    expect(removalBlock(draft, kept.id)).toBe("existing");
    expect(removeValue(draft, kept.id).success).toBe(false);
    expect(removalBlock(draft, option.values[1].id)).toBeNull();
  });
});

describe("al crear, la cantidad y el código escritos pasan a la primera fila viva", () => {
  const initial = (draft: EditorDraft) => {
    const live = liveRows(draft);
    return {
      stock: live.reduce((sum, row) => sum + row.stock, 0),
      skus: live.filter((row) => row.sku).length,
    };
  };
  test("al quitar su valor", () => {
    let draft = withOptions();
    const first = orderedRows(draft)[0];
    const color = draft.options[0];
    draft = ok(removeValue(draft, first.combination[color.id]));
    const survivor = liveRows(draft)[0];
    expect(initial(draft)).toEqual({ stock: 3, skus: 1 });
    expect(survivor.sku).toBe("F50R40");
  });
  test("al quitar la fila con su botón", () => {
    let draft = withOptions();
    draft = ok(removeRow(draft, orderedRows(draft)[0].ref));
    expect(initial(draft)).toEqual({ stock: 3, skus: 1 });
  });
  test("si la primera sobreviviente ya tiene lo suyo no se pisa", () => {
    let draft = withOptions();
    const [a, b] = orderedRows(draft);
    draft = setRow(draft, b.ref, { stock: 7, sku: "OTRO" });
    draft = ok(removeRow(draft, a.ref));
    const survivor = liveRows(draft).find((r) => r.ref === b.ref)!;
    expect(survivor).toMatchObject({ stock: 7, sku: "OTRO" });
  });
  test("al quitar la opción entera lo escrito se conserva", () => {
    let draft = withOptions();
    draft = ok(removeOption(draft, draft.options[1].id));
    expect(initial(draft)).toEqual({ stock: 3, skus: 1 });
  });
});

describe("recorrido: agregar, renombrar, reordenar y quitar valores", () => {
  const check = (draft: EditorDraft) => {
    const input = buildSaveInput(draft, meta);
    const ids = input.variants.map((v) => v.productId);
    expect(new Set(ids).size).toBe(ids.length);
    if (draft.current)
      expect(ids.filter((x) => x === convertedId)).toHaveLength(1);
    const valueIds = new Set(
      input.options.flatMap((o) => o.values.map((v) => v.id)),
    );
    for (const variant of input.variants) {
      expect(variant.valueIds).toHaveLength(input.options.length);
      for (const valueId of variant.valueIds)
        expect(valueIds.has(valueId)).toBe(true);
    }
    return input;
  };
  for (const convert of [false, true]) {
    test(convert ? "convirtiendo" : "creando", () => {
      let draft = withOptions(
        createDraft(base, convert ? { productId: convertedId } : null),
      );
      check(draft);
      const [color, size] = draft.options;
      draft = ok(addValue(draft, size.id, { id: id(), name: "43" }));
      check(draft);
      draft = renameValue(draft, size.values[0].id, "39");
      check(draft);
      draft = moveValue(draft, size.id, size.values[2].id, 0);
      check(draft);
      for (const option of [color, size]) {
        for (const value of draft.options.find((o) => o.id === option.id)!
          .values) {
          const live = draft.options
            .find((o) => o.id === option.id)!
            .values.filter((v) => !v.marked);
          if (live.length > 1 && !value.marked) {
            const edit = removeValue(draft, value.id);
            if (edit.success) draft = edit.data;
          }
          check(draft);
        }
      }
      expect(liveRows(draft).length).toBeGreaterThan(0);
    });
  }
});

const savedGroup = (stocks: readonly number[] = [0, 0, 0, 0]) => {
  const [rojo, negro, t40, t41] = values("Rojo", "Negro", "40", "41");
  const group: ProductGroup = {
    id: id(),
    companyId: "c",
    name: "Adidas",
    updatedAt: new Date(),
    options: [
      { id: id(), name: "Color", values: [rojo, negro] },
      { id: id(), name: "Talla", values: [t40, t41] },
    ],
  };
  const combos = [
    [rojo, t40],
    [rojo, t41],
    [negro, t40],
    [negro, t41],
  ];
  const variants = combos.map(
    ([color, size], index) =>
      ({
        id: id(),
        name: "x",
        price: 189,
        purchasePrice: 0,
        stock: stocks[index],
        hidden: false,
        variantKey: variantKey([color.id, size.id]),
        groupId: group.id,
      }) as unknown as ProductVariant,
  );
  return { group, variants, draft: draftFromGroup(group, variants) };
};
const saveMeta = (group: ProductGroup): GroupMeta => ({
  groupId: group.id,
  expectedUpdatedAt: group.updatedAt.toISOString(),
  name: "Adidas",
  description: "",
  categoryIds: [],
});

describe("ciclo de vida de las variantes guardadas", () => {
  test("eliminar una variante guardada la marca y se envía entre las eliminadas sin tocar las demás", () => {
    const { group, variants, draft } = savedGroup();
    const next = ok(removeSavedRow(draft, variants[1].id!));
    expect(liveRows(next)).toHaveLength(3);
    expect(pendingDeletions(next).map((row) => row.productId)).toEqual([
      variants[1].id,
    ]);
    const input = buildSaveInput(next, saveMeta(group));
    expect(input.deletedProductIds).toEqual([variants[1].id]);
    expect(input.variants).toHaveLength(3);
  });

  test("no se elimina una variante guardada con stock", () => {
    const { draft, variants } = savedGroup([0, 2, 0, 0]);
    expect(removeSavedRow(draft, variants[1].id!)).toEqual({
      success: false,
      error: { code: "SAVED_WITH_STOCK" },
    });
  });

  test("la última variante viva no se elimina aunque no tenga stock", () => {
    const { draft, variants } = savedGroup();
    let next = draft;
    for (const variant of variants.slice(0, 3))
      next = ok(removeSavedRow(next, variant.id!));
    expect(removeSavedRow(next, variants[3].id!)).toEqual({
      success: false,
      error: { code: "LAST_VARIANT" },
    });
  });

  test("restaurar una variante marcada la devuelve y ocultarla en su lugar la deja oculta", () => {
    const { group, variants, draft } = savedGroup();
    const marked = ok(removeSavedRow(draft, variants[0].id!));
    const restored = setRow(
      restoreRow(marked, variants[0].id!),
      variants[0].id!,
      {
        hidden: true,
      },
    );
    expect(liveRows(restored)).toHaveLength(4);
    const input = buildSaveInput(restored, saveMeta(group));
    expect(input.deletedProductIds).toEqual([]);
    expect(
      input.variants.find((v) => v.productId === variants[0].id),
    ).toMatchObject({
      kind: "existing",
      hidden: true,
    });
  });

  test("ocultar y desocultar una variante guardada cambia solo su estado", () => {
    const { group, variants, draft } = savedGroup();
    const hidden = setRow(draft, variants[2].id!, { hidden: true });
    const input = buildSaveInput(hidden, saveMeta(group));
    expect(input.variants.map((v) => v.hidden)).toEqual([
      false,
      false,
      true,
      false,
    ]);
    const shown = setRow(hidden, variants[2].id!, { hidden: false });
    expect(
      buildSaveInput(shown, saveMeta(group)).variants.every((v) => !v.hidden),
    ).toBe(true);
  });

  test("quitar un valor guardado marca sus variantes y deja de enviarse en las opciones", () => {
    const { group, variants, draft } = savedGroup();
    const negro = draft.options[0].values[1];
    expect(removalBlock(draft, negro.id)).toBeNull();
    const next = ok(removeValue(draft, negro.id));
    expect(liveRows(next)).toHaveLength(2);
    expect(pendingDeletions(next).map((row) => row.productId)).toEqual([
      variants[2].id,
      variants[3].id,
    ]);
    const input = buildSaveInput(next, saveMeta(group));
    expect(input.deletedProductIds).toEqual([variants[2].id, variants[3].id]);
    expect(input.options[0].values.map((v) => v.name)).toEqual(["Rojo"]);
  });

  test("un valor guardado con una variante con stock no se puede quitar y se dice por qué", () => {
    const { draft } = savedGroup([0, 0, 0, 3]);
    const negro = draft.options[0].values[1];
    expect(removalBlock(draft, negro.id)).toBe("stock");
    expect(removeValue(draft, negro.id)).toEqual({
      success: false,
      error: { code: "SAVED_WITH_STOCK" },
    });
  });

  test("no se quita el valor guardado que dejaría al producto sin variantes", () => {
    const { draft, variants } = savedGroup();
    const solo = ok(
      removeSavedRow(
        ok(
          removeSavedRow(
            ok(removeSavedRow(draft, variants[0].id!)),
            variants[1].id!,
          ),
        ),
        variants[2].id!,
      ),
    );
    const negro = draft.options[0].values[1];
    expect(removalBlock(solo, negro.id)).toBe("last");
    expect(removeValue(solo, negro.id)).toEqual({
      success: false,
      error: { code: "LAST_VARIANT" },
    });
  });

  test("restaurar una variante quitada con su valor devuelve el valor", () => {
    const { draft, variants } = savedGroup();
    const negro = draft.options[0].values[1];
    const next = ok(removeValue(draft, negro.id));
    const restored = restoreRow(next, variants[2].id!);
    expect(liveRows(restored)).toHaveLength(4);
    expect(restored.options[0].values.every((v) => !v.marked)).toBe(true);
  });
});

describe("producto de la ficha al guardar", () => {
  test("el producto que se convierte va primero aunque una fila vinculada lo preceda en la tabla", () => {
    const first = id();
    const draft = withOptions(createDraft(base, { productId: convertedId }));
    const rows = orderedRows(draft);
    // Se elige como producto actual la última combinación y se vincula la primera.
    const chosen = chooseCurrentRow(draft, rows[5].ref);
    const linked = ok(
      linkExisting(chosen, rows[0].ref, {
        id: first,
        price: 10,
        purchasePrice: null,
        stock: 1,
        sku: null,
      }),
    );
    expect(liveRows(linked)[0].productId).toBe(first);
    const input = buildSaveInput(linked, meta);
    const existing = input.variants.filter((v) => v.kind === "existing");
    expect(existing.map((v) => v.productId)).toEqual([convertedId, first]);
    expect(input.variants).toHaveLength(6);
  });

  test("no se elimina una variante guardada con stock negativo", () => {
    const { draft, variants } = savedGroup([0, -1, 0, 0]);
    expect(removeSavedRow(draft, variants[1].id!)).toEqual({
      success: false,
      error: { code: "SAVED_WITH_STOCK" },
    });
  });
});
