import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("@/modifier/actions", () => ({
  listCatalog: vi.fn(),
  getProductModifierIds: vi.fn(),
}));

import ProductModifiersField, {
  ModifierPicker,
  NEGATIVE_PRICE_WARNING,
} from "@/product/components/form/product-modifiers-field";
import type { ProductModifiersState } from "@/product/components/form/use-product-modifiers";
import { pickerCandidates } from "@/product/use-cases/product-modifier-rows";
import type { CatalogModifierDto } from "@/modifier/use-cases/describe-modifier";

const modifier = (
  overrides: Partial<CatalogModifierDto> &
    Pick<CatalogModifierDto, "id" | "name">,
): CatalogModifierDto => ({
  kind: "single",
  cost: "3.00",
  minSelect: 0,
  maxSelect: 1,
  active: true,
  externalRef: null,
  managed: false,
  productCount: 0,
  updatedAt: "2026-01-01T00:00:00.000Z",
  options: [],
  ...overrides,
});

const catalog = [
  modifier({ id: "queso", name: "Extra queso" }),
  modifier({
    id: "punto",
    name: "Punto de cocción",
    kind: "options",
    cost: null,
    minSelect: 1,
    maxSelect: 1,
    options: [
      { id: "a", name: "Jugoso", cost: "0.00", active: true, sortOrder: 0 },
      {
        id: "b",
        name: "Término medio",
        cost: "0.00",
        active: true,
        sortOrder: 1,
      },
      {
        id: "c",
        name: "Bien cocido",
        cost: "0.00",
        active: true,
        sortOrder: 2,
      },
    ],
  }),
  modifier({
    id: "tienda",
    name: "Salsas",
    kind: "options",
    cost: null,
    externalRef: "ext-salsas",
    managed: true,
    options: [
      { id: "d", name: "Ají", cost: "1.00", active: true, sortOrder: 0 },
      { id: "e", name: "Mayonesa", cost: "1.00", active: true, sortOrder: 1 },
    ],
  }),
  modifier({ id: "salsas-erp", name: "Salsas" }),
  modifier({ id: "viejo", name: "Descontinuado", active: false }),
  modifier({ id: "sin-papas", name: "Sin papas", cost: "-8.00" }),
];

const state = (
  overrides: Partial<ProductModifiersState> = {},
): ProductModifiersState => ({
  status: "ready",
  catalog,
  integrationName: "Tienda Web",
  ids: [],
  flags: {},
  dirty: false,
  setIds: () => {},
  reload: () => {},
  applyRejection: () => false,
  idsForSave: () => undefined,
  ...overrides,
});

const html = (props: { state: ProductModifiersState; price?: number }) =>
  renderToStaticMarkup(
    <ProductModifiersField state={props.state} price={props.price ?? 25} />,
  )
    .replace(/<[^>]+>/g, "|")
    .replace(/\|+/g, "|")
    .replace(/\u00a0/g, " ");

describe("sección «Modificadores» de la ficha", () => {
  test("sin asignaciones dice que el producto se vende sin modificadores y ofrece agregar", () => {
    const result = html({ state: state() });
    expect(result).toContain("Modificadores");
    expect(result).toContain("Este producto se vende sin modificadores");
    expect(result).toContain("Agregar modificador");
  });

  test("muestra cada asignación con costo, opciones y resumen de elección", () => {
    const result = html({ state: state({ ids: ["queso", "punto"] }) });
    expect(result).toContain("Extra queso");
    expect(result).toContain("+ S/ 3.00");
    expect(result).toContain("Opcional");
    expect(result).toContain("Opciones: Jugoso, Término medio, Bien cocido");
    expect(result).toContain("Obligatorio · elige 1");
    const markup = renderToStaticMarkup(
      <ProductModifiersField
        state={state({ ids: ["queso", "punto"] })}
        price={25}
      />,
    );
    expect(markup).toContain('aria-label="Subir Extra queso"');
    expect(markup).toContain('aria-label="Bajar Punto de cocción"');
    expect(markup).toContain('aria-label="Quitar Extra queso"');
  });

  test("las asignaciones gestionadas van primero, con candado y sin quitar", () => {
    const markup = renderToStaticMarkup(
      <ProductModifiersField
        state={state({ ids: ["queso", "tienda"] })}
        price={25}
      />,
    );
    expect(markup.indexOf("Salsas")).toBeLessThan(
      markup.indexOf("Extra queso"),
    );
    expect(markup).toContain("Gestionado por Tienda Web");
    expect(markup).toContain('aria-label="Gestionado"');
    expect(markup).not.toContain('aria-label="Quitar Salsas"');
    expect(markup).not.toContain('aria-label="Subir Salsas"');
    expect(markup).not.toContain('aria-label="Bajar Salsas"');
    expect(markup).toContain('aria-label="Quitar Extra queso"');
  });

  test("una asignación inactiva muestra «Inactivo» y por qué no se ofrece", () => {
    const result = html({ state: state({ ids: ["viejo"] }) });
    expect(result).toContain("Inactivo");
    expect(result).toContain("No se ofrece al vender mientras esté inactivo");
  });

  test("la fila marcada por el servidor muestra el motivo", () => {
    const result = html({
      state: state({
        ids: ["queso"],
        flags: { queso: "Este modificador ya no se puede asignar" },
      }),
    });
    expect(result).toContain("Este modificador ya no se puede asignar");
  });

  test("las dos filas con el mismo nombre se marcan con el aviso", () => {
    const result = html({ state: state({ ids: ["tienda", "salsas-erp"] }) });
    const warning =
      "Este producto ya tiene un modificador llamado «Salsas». Cambia el nombre de uno de los dos";
    expect(result.split(warning)).toHaveLength(3);
  });

  test("muestra el aviso de precio negativo sin bloquear nada", () => {
    const risky = html({ state: state({ ids: ["sin-papas"] }), price: 5 });
    expect(risky).toContain(NEGATIVE_PRICE_WARNING);
    expect(NEGATIVE_PRICE_WARNING).toBe(
      "Con estos modificadores el precio podría quedar negativo y esa venta se rechazará",
    );
    // Solo avisa: el botón para agregar sigue habilitado y nada se deshabilita.
    const markup = renderToStaticMarkup(
      <ProductModifiersField state={state({ ids: ["sin-papas"] })} price={5} />,
    );
    expect(markup).toContain('role="status"');
    expect(markup).not.toMatch(
      /<button[^>]*disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*Agregar modificador/,
    );

    const safe = html({ state: state({ ids: ["sin-papas"] }), price: 20 });
    expect(safe).not.toContain(NEGATIVE_PRICE_WARNING);
  });

  test("cargando muestra «Cargando modificadores…» y un error ofrece Reintentar", () => {
    expect(html({ state: state({ status: "loading" }) })).toContain(
      "Cargando modificadores…",
    );
    const error = html({ state: state({ status: "error" }) });
    expect(error).toContain("No se pudieron cargar los modificadores");
    expect(error).toContain("Reintentar");
  });
});

describe("buscador de modificadores", () => {
  const render = (
    candidates = pickerCandidates(catalog, ["tienda"]),
    hasCatalogCandidates = true,
    query = "",
  ) =>
    renderToStaticMarkup(
      <ModifierPicker
        candidates={candidates}
        selected={[]}
        query={query}
        onQueryChange={() => {}}
        onToggle={() => {}}
        hasCatalogCandidates={hasCatalogCandidates}
      />,
    )
      .replace(/<[^>]+>/g, "|")
      .replace(/\|+/g, "|");

  test("marca un nombre repetido con el de la integración y no deja agregarlo", () => {
    const markup = renderToStaticMarkup(
      <ModifierPicker
        candidates={pickerCandidates(catalog, ["tienda"])}
        selected={[]}
        query=""
        onQueryChange={() => {}}
        onToggle={() => {}}
        hasCatalogCandidates
      />,
    );
    expect(markup).toContain(
      "Este producto ya tiene un modificador llamado «Salsas». Cambia el nombre de uno de los dos",
    );
    expect(markup).toMatch(/disabled=""[^>]*id="picker-salsas-erp"/);
    expect(markup).not.toMatch(/disabled=""[^>]*id="picker-queso"/);
  });

  test("no ofrece inactivos ni gestionados", () => {
    const result = render();
    expect(result).not.toContain("Descontinuado");
    expect(result).toContain("Extra queso");
  });

  test("sin modificadores disponibles dice dónde crearlos, con un enlace", () => {
    const markup = renderToStaticMarkup(
      <ModifierPicker
        candidates={[]}
        selected={[]}
        query=""
        onQueryChange={() => {}}
        onToggle={() => {}}
        hasCatalogCandidates={false}
      />,
    );
    expect(markup).toContain("No hay modificadores disponibles. Créalos en");
    expect(markup).toContain('href="/dashboard/settings/modifiers"');
    expect(markup).toContain("Configuración → Modificadores");
  });

  test("una búsqueda sin resultados lo dice", () => {
    expect(render([], true, "xyz")).toContain(
      "No hay modificadores que coincidan con «xyz»",
    );
  });
});
