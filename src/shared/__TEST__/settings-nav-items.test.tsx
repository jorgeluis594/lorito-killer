import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard/settings" }));
vi.mock("@/feature-flags/client", () => ({ useFeatureEnabled: () => true }));

import NavItems from "../settings-nav-items";
import { settingsEntryFor } from "@/authorization/route-permissions";

function titles(role: Parameters<typeof NavItems>[0]["role"]) {
  const html = renderToStaticMarkup(<NavItems role={role} />);
  return [...html.matchAll(/<span>([^<]+)<\/span>/g)].map((m) => m[1]);
}

describe("menú de Configuración por rol", () => {
  test("el cajero ve solo Modificadores", () => {
    expect(titles("CASHIER")).toEqual(["Modificadores"]);
  });

  test("el administrador ve todas las entradas", () => {
    expect(titles("ADMIN")).toEqual([
      "Perfil",
      "Empresa",
      "Features",
      "Sellers",
      "Modificadores",
      "Mesas",
      "Impresión",
    ]);
  });

  test("un vendedor no ve ninguna entrada", () => {
    expect(titles("SELLER")).toEqual([]);
  });

  test("el enlace Configuración lleva a la primera entrada permitida", () => {
    expect(settingsEntryFor("ADMIN")).toBe("/dashboard/settings");
    expect(settingsEntryFor("CASHIER")).toBe("/dashboard/settings/modifiers");
    for (const role of ["SELLER", "WAITER", "KITCHEN", "BARTENDER"] as const) {
      expect(settingsEntryFor(role)).toBeNull();
    }
  });
});
