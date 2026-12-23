import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import {
  VariantSelectorBody,
  type VariantSelectorBodyProps,
} from "@/product/groups/components/variant-selector";
import { variantKey } from "@/product/groups/use-cases/variant-identity";
import type { ProductGroup, ProductVariant } from "@/product/groups/types";

const group: ProductGroup = {
  id: "g",
  companyId: "c",
  name: "Adidas F50 Club",
  updatedAt: new Date(0),
  options: [
    {
      id: "color",
      name: "Color",
      values: [
        { id: "rojo", name: "Rojo" },
        { id: "negro", name: "Negro" },
      ],
    },
    {
      id: "talla",
      name: "Talla",
      values: [
        { id: "40", name: "40" },
        { id: "42", name: "42" },
      ],
    },
  ],
};

const variant = (
  color: string,
  size: string,
  price: number,
  stock: number,
): ProductVariant =>
  ({
    id: `${color}-${size}`,
    type: "SingleProduct",
    name: `Adidas F50 Club - ${color} / ${size}`,
    price,
    stock,
    unitType: "UNIT",
    groupId: "g",
    variantKey: variantKey([color, size]),
  }) as unknown as ProductVariant;

const variants = [
  variant("rojo", "40", 189, 3),
  variant("rojo", "42", 189, 2),
  variant("negro", "42", 199, 0),
];

const render = (props: Partial<VariantSelectorBodyProps> = {}) =>
  renderToStaticMarkup(
    <VariantSelectorBody
      group={group}
      variants={variants}
      onConfirm={() => {}}
      onCancel={() => {}}
      {...props}
    />,
  );

describe("VariantSelector", () => {
  test("agrega la variante elegida y muestra su precio y su stock", () => {
    const html = render({ initialChosen: { color: "rojo", talla: "42" } });
    expect(html).toMatch(/S\/\s?189\.00/);
    expect(html).toContain("2 und en stock");
    expect(html).toMatch(/Agregar · S\/\s?189\.00/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Agregar/);
  });

  test("no permite agregar mientras falta elegir la talla", () => {
    const html = render({ initialChosen: { color: "rojo" } });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Elige talla/);
    expect(html).not.toContain("Agregar ·");
  });

  test("una variante en cero muestra Sin stock y se puede agregar", () => {
    const html = render({ initialChosen: { color: "negro", talla: "42" } });
    expect(html).toContain("Sin stock");
    expect(html).toMatch(/Agregar · S\/\s?199\.00/);
  });

  test("deshabilita la talla que no existe en el color elegido", () => {
    const html = render({ initialChosen: { color: "negro" } });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>40</);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>42</);
  });

  test("una opción con un solo valor viene elegida", () => {
    const html = render({ variants: [variants[0], variants[1]] });
    expect(html).toMatch(/aria-checked="true"[^>]*>Rojo</);
    expect(html).toContain("Elige talla");
  });

  test("con modificadores obligatorios el botón dice Continuar", () => {
    const html = render({
      initialChosen: { color: "rojo", talla: "42" },
      continues: () => true,
    });
    expect(html).toMatch(/>Continuar</);
  });

  test("las variantes ocultas no se ofrecen", () => {
    const hidden = { ...variants[2], hidden: true } as ProductVariant;
    const html = render({ variants: [variants[0], variants[1], hidden] });
    expect(html).not.toContain(">Negro<");
  });

  test("lo elegido sigue habilitado para poder soltarlo", () => {
    const html = render({
      variants: [variants[0], variants[1], variants[2]],
      initialChosen: { color: "rojo", talla: "40" },
    });
    // Rojo y 40 elegidos y pulsables; Negro queda deshabilitado.
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Rojo</);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>40</);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Negro</);
  });
});
