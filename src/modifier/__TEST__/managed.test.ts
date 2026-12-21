import { describe, expect, test } from "vitest";
import {
  isManagedExternally,
  managedMessage,
} from "@/modifier/use-cases/managed";

describe("managed", () => {
  test("una fila con externalRef está gestionada y una sin él no", () => {
    expect(isManagedExternally({ externalRef: "mod-prueba-1" })).toBe(true);
    expect(isManagedExternally({ externalRef: null })).toBe(false);
    expect(isManagedExternally({ externalRef: undefined })).toBe(false);
  });

  test("el mensaje incluye el nombre de la integración", () => {
    expect(managedMessage("Tienda Web")).toBe(
      "Lo administra una integración externa (Tienda Web)",
    );
  });

  test("el mensaje omite el paréntesis sin INTEGRATION_NAME", () => {
    expect(managedMessage(undefined)).toBe(
      "Lo administra una integración externa",
    );
    expect(managedMessage(null)).toBe("Lo administra una integración externa");
    expect(managedMessage("  ")).toBe("Lo administra una integración externa");
  });
});
