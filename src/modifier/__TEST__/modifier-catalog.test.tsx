import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/modifier/actions", () => ({
  listCatalog: vi.fn(),
  saveModifier: vi.fn(),
}));

import ModifierCatalog from "@/modifier/components/modifier-catalog";
import ModifierForm from "@/modifier/components/modifier-form";
import { ModifierPanelFooter } from "@/modifier/components/modifier-panel";
import { toFormState } from "@/modifier/use-cases/modifier-form-state";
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

const extraQueso = modifier({ id: "queso", name: "Extra queso" });
const salsas = modifier({
  id: "salsas",
  name: "Salsas",
  kind: "options",
  cost: null,
  maxSelect: 2,
  productCount: 3,
  options: [
    { id: "o1", name: "Mayonesa", cost: "1.00", active: true, sortOrder: 0 },
    { id: "o2", name: "Ají", cost: "1.50", active: true, sortOrder: 1 },
  ],
});
const punto = modifier({
  id: "punto",
  name: "Punto de cocción",
  kind: "options",
  cost: null,
  minSelect: 1,
  maxSelect: 1,
  externalRef: "ext-punto",
  managed: true,
  options: [
    { id: "p1", name: "Jugoso", cost: "0.00", active: true, sortOrder: 0 },
    { id: "p2", name: "Bien cocido", cost: "0.00", active: true, sortOrder: 1 },
  ],
});
const inactivo = modifier({
  id: "viejo",
  name: "Descontinuado",
  active: false,
});

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, "|")
    .replace(/\|+/g, "|")
    .replace(/\u00a0/g, " ");

const render = (
  props: Partial<React.ComponentProps<typeof ModifierCatalog>> = {},
) =>
  text(
    renderToStaticMarkup(
      <ModifierCatalog modifiers={[]} integrationName={null} {...props} />,
    ),
  );

describe("catálogo de modificadores", () => {
  test("lista costo único y opciones con su resumen de elección", () => {
    const html = render({ modifiers: [extraQueso, salsas] });

    expect(html).toContain("Extra queso");
    expect(html).toContain("+ S/ 3.00");
    expect(html).toContain("Opcional");
    expect(html).toContain("En 0 productos");
    expect(html).toContain("Salsas");
    expect(html).toContain("2 opciones: S/ 1.00 a S/ 1.50");
    expect(html).toContain("Opcional · hasta 2");
    expect(html).toContain("En 3 productos");
    expect(html).toContain("Activo");
  });

  test("muestra el título, el texto auxiliar y la acción principal", () => {
    const html = render({ modifiers: [extraQueso] });
    expect(html).toContain("Modificadores");
    expect(html).toContain(
      "Opciones y extras que se eligen al vender un producto",
    );
    expect(html).toContain("Nuevo modificador");
  });

  test("por defecto oculta los inactivos y el filtro de origen solo aparece con gestionados", () => {
    const sinGestionados = renderToStaticMarkup(
      <ModifierCatalog
        modifiers={[extraQueso, inactivo]}
        integrationName={null}
      />,
    );
    expect(sinGestionados).toContain("Extra queso");
    expect(sinGestionados).not.toContain("Descontinuado");
    expect(sinGestionados).not.toContain('aria-label="Origen"');

    const conGestionados = renderToStaticMarkup(
      <ModifierCatalog
        modifiers={[extraQueso, punto]}
        integrationName={null}
      />,
    );
    expect(conGestionados).toContain('aria-label="Origen"');
  });

  test("un modificador gestionado lleva la insignia con el nombre de la integración", () => {
    const html = render({ modifiers: [punto], integrationName: "Tienda Web" });
    expect(html).toContain("Gestionado por Tienda Web");
    expect(html).toContain("Obligatorio · elige 1");
    expect(html).toContain("Opciones: Jugoso, Bien cocido");
  });

  test("sin nombre configurado la insignia dice que lo administra una integración externa", () => {
    expect(render({ modifiers: [punto] })).toContain(
      "Lo administra una integración externa",
    );
  });

  test("inactivos: «Inactivo» con texto cuando el filtro los incluye", () => {
    const html = render({
      modifiers: [inactivo],
      initialFilters: { status: "all" },
    });
    expect(html).toContain("Inactivo");
  });

  test("sin modificadores invita a crear el primero", () => {
    const html = render();
    expect(html).toContain(
      "Aún no hay modificadores. Crea el primero para ofrecer extras u opciones al vender",
    );
  });

  test("sin resultados nombra la búsqueda y ofrece limpiar filtros", () => {
    const html = render({
      modifiers: [extraQueso],
      initialFilters: { query: "pizza" },
    });
    expect(html).toContain("No hay modificadores que coincidan con «pizza»");
    expect(html).toContain("Limpiar filtros");
  });

  test("un error de carga nunca se muestra como lista vacía", () => {
    const html = render({ loadError: true });
    expect(html).toContain("No se pudo cargar el catálogo de modificadores");
    expect(html).toContain("Reintentar");
    expect(html).not.toContain("Aún no hay modificadores");
  });

  test("muestra 20 filas y ofrece Cargar más", () => {
    const many = Array.from({ length: 23 }, (_, i) =>
      modifier({
        id: `m${i}`,
        name: `Modificador ${String(i).padStart(2, "0")}`,
      }),
    );
    const html = render({ modifiers: many });
    expect(html).toContain("Modificador 19");
    expect(html).not.toContain("Modificador 20");
    expect(html).toContain("Cargar más");
  });

  test("cargando muestra filas de espera con la cabecera visible", () => {
    const html = renderToStaticMarkup(
      <ModifierCatalog modifiers={[]} integrationName={null} loading />,
    );
    expect(html).toContain("Nuevo modificador");
    expect(html).toContain('aria-busy="true"');
  });
});

describe("panel de modificador", () => {
  test("un modificador gestionado se abre en modo lectura con su insignia", () => {
    const html = text(
      renderToStaticMarkup(
        <ModifierForm
          state={toFormState(punto)}
          onChange={() => {}}
          readOnly
          integrationName="Tienda Web"
        />,
      ),
    );
    expect(html).toContain(
      "Este modificador lo administra Tienda Web. Los cambios se hacen en esa aplicación",
    );
    expect(
      renderToStaticMarkup(
        <ModifierForm
          state={toFormState(punto)}
          onChange={() => {}}
          readOnly
          integrationName="Tienda Web"
        />,
      ),
    ).toMatch(/<input[^>]*disabled/);
    expect(html).not.toContain("Agregar opción");
    expect(html).not.toContain("Desactivar opción");
  });

  test("el pie de un modificador gestionado solo ofrece Cerrar", () => {
    const html = text(
      renderToStaticMarkup(
        <ModifierPanelFooter
          readOnly
          isNew={false}
          saving={false}
          onCancel={() => {}}
          onSubmit={() => {}}
        />,
      ),
    );
    expect(html).toContain("Cerrar");
    expect(html).not.toContain("Guardar cambios");
    expect(html).not.toContain("Cancelar");
  });

  test("el pie de edición ofrece Cancelar y Guardar cambios; el de alta, Crear modificador", () => {
    const edit = text(
      renderToStaticMarkup(
        <ModifierPanelFooter
          readOnly={false}
          isNew={false}
          saving={false}
          onCancel={() => {}}
          onSubmit={() => {}}
        />,
      ),
    );
    expect(edit).toContain("Cancelar");
    expect(edit).toContain("Guardar cambios");
    const create = text(
      renderToStaticMarkup(
        <ModifierPanelFooter
          readOnly={false}
          isNew
          saving={false}
          onCancel={() => {}}
          onSubmit={() => {}}
        />,
      ),
    );
    expect(create).toContain("Crear modificador");
  });

  test("con opciones: lista cada opción con Desactivar y marca las inactivas con Reactivar", () => {
    const withInactive = toFormState({
      ...salsas,
      options: [
        ...salsas.options.slice(0, 1),
        { ...salsas.options[1], active: false },
      ],
    });
    const html = text(
      renderToStaticMarkup(
        <ModifierForm state={withInactive} onChange={() => {}} />,
      ),
    );
    expect(html).toContain("Desactivar opción");
    expect(html).toContain("Inactiva");
    expect(html).toContain("Reactivar");
    expect(html).toContain("Agregar opción");
    expect(html).toContain("Opcional · hasta 2");
  });

  test("avisa que las ventas anteriores conservan lo elegido al cambiar el tipo", () => {
    const html = text(
      renderToStaticMarkup(
        <ModifierForm
          state={toFormState(extraQueso)}
          onChange={() => {}}
          kindChanged
        />,
      ),
    );
    expect(html).toContain("Las ventas anteriores conservan lo que se eligió");
  });

  test("muestra el error junto al campo", () => {
    const html = text(
      renderToStaticMarkup(
        <ModifierForm
          state={toFormState(extraQueso)}
          onChange={() => {}}
          errors={{ name: "Ya hay un modificador con ese nombre" }}
        />,
      ),
    );
    expect(html).toContain("Ya hay un modificador con ese nombre");
  });
});
