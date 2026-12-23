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
  removeOption,
  removeRow,
  removeValue,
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
    expect(list.items.map((i) => i.label)).toEqual(["Rojo / 42"]);
    draft = ok(addCombination(draft, list.items[0].combination));
    expect(liveRows(draft)).toHaveLength(6);
    expect(addCombination(draft, list.items[0].combination).success).toBe(
      false,
    );
  });

  test("con 30 × 30 × 30 valores el contador usa aritmética y la lista sin crear se pagina", () => {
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
    expect(uncreatedCombinations(draft, { limit: 5 }).items).toHaveLength(0);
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
