import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import VariantsSection from "@/product/groups/components/variants-section";
import {
  draftFromGroup,
  removeSavedRow,
  setRow,
  type EditorDraft,
} from "@/product/groups/use-cases/variant-draft";
import { variantKey } from "@/product/groups/use-cases/variant-identity";
import type { ProductGroup, ProductVariant } from "@/product/groups/types";

const group: ProductGroup = {
  id: "g",
  companyId: "c",
  name: "Adidas F50 Club",
  updatedAt: new Date(0),
  options: [
    {
      id: "talla",
      name: "Talla",
      values: [
        { id: "40", name: "40" },
        { id: "41", name: "41" },
      ],
    },
  ],
};
const variants = ["40", "41"].map(
  (size) =>
    ({
      id: `p${size}`,
      name: `Adidas F50 Club - ${size}`,
      price: 189,
      purchasePrice: 0,
      stock: 0,
      hidden: false,
      groupId: "g",
      variantKey: variantKey([size]),
    }) as unknown as ProductVariant,
);

const render = (draft: EditorDraft, rowErrors = {}) =>
  renderToStaticMarkup(
    <VariantsSection
      draft={draft}
      readBase={() => ({ sku: null, price: 0, purchasePrice: null, stock: 0 })}
      currentProductId={null}
      rowErrors={rowErrors}
      onChange={() => undefined}
    />,
  );

describe("sección de variantes de un producto guardado", () => {
  const draft = draftFromGroup(group, variants);

  test("cada fila guardada ofrece Ocultar y Eliminar con el nombre de su combinación", () => {
    const html = render(draft);
    expect(html).toContain('aria-label="Ocultar 40"');
    expect(html).toContain('aria-label="Eliminar 41"');
    expect(html).not.toContain("Vinculado");
  });

  test("una fila oculta ofrece Desocultar y lo dice", () => {
    const html = render(setRow(draft, "p40", { hidden: true }));
    expect(html).toContain('aria-label="Desocultar 40"');
    expect(html).toContain("Oculta");
  });

  test("la variante marcada para eliminar muestra por qué se rechazó y ofrece ocultarla", () => {
    const marked = removeSavedRow(draft, "p40");
    if (!marked.success) throw new Error(marked.error.code);
    const html = render(marked.data, {
      p40: "40 ya tiene ventas. Puedes ocultarla",
    });
    expect(html).toContain("Se eliminarán al guardar");
    expect(html).toContain("40 ya tiene ventas. Puedes ocultarla");
    expect(html).toContain('aria-label="Ocultar 40 en lugar de eliminarla"');
    expect(html).toContain('aria-label="Deshacer eliminar 40"');
  });

  test("sin rechazo la variante marcada solo ofrece deshacer", () => {
    const marked = removeSavedRow(draft, "p40");
    if (!marked.success) throw new Error(marked.error.code);
    expect(render(marked.data)).not.toContain("en lugar de eliminarla");
  });
});

describe("variante marcada y rechazada por un pack", () => {
  test("no ofrece ocultar y dice qué hacer", async () => {
    const { DELETION_BLOCK_MESSAGE } = await import(
      "@/product/groups/use-cases/variant-identity"
    );
    const marked = removeSavedRow(draftFromGroup(group, variants), "p40");
    if (!marked.success) throw new Error(marked.error.code);
    const html = renderToStaticMarkup(
      <VariantsSection
        draft={marked.data}
        readBase={() => ({
          sku: null,
          price: 0,
          purchasePrice: null,
          stock: 0,
        })}
        currentProductId={null}
        rowErrors={{ p40: `40 ${DELETION_BLOCK_MESSAGE.package}` }}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain("Quítala del pack primero");
    expect(html).not.toContain("en lugar de eliminarla");
    expect(html).toContain('aria-label="Deshacer eliminar 40"');
  });
});
