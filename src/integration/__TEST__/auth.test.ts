import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), fatal: vi.fn() },
}));

const timingSafeEqualSpy = vi.hoisted(() => vi.fn());
vi.mock("node:crypto", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:crypto")>();
  timingSafeEqualSpy.mockImplementation(original.timingSafeEqual);
  return { ...original, timingSafeEqual: timingSafeEqualSpy };
});

import {
  assertBodyCompany,
  authenticateIntegration,
  isIntegrationCompany,
} from "@/integration/auth";
import { log } from "@/lib/log";

const COMPANY = "11111111-1111-4111-8111-111111111111";
const env = {
  INTEGRATION_API_TOKEN: "token-de-prueba",
  INTEGRATION_COMPANY_ID: COMPANY,
  INTEGRATION_NAME: "Tienda Web",
};

const request = (authorization?: string) =>
  new Request("https://erp.test/api/integrations/v1/orders", {
    method: "POST",
    headers: authorization ? { authorization } : {},
  });

describe("authenticateIntegration", () => {
  beforeEach(() => vi.clearAllMocks());

  test("un token ausente o distinto responde 401", () => {
    for (const header of [undefined, "Bearer otro-token", "Basic token-de-prueba", "Bearer "]) {
      const result = authenticateIntegration(request(header), "POST /orders", env);
      expect(result).toMatchObject({ success: false, code: "NO_AUTENTICADO" });
    }
  });

  test("un token correcto devuelve la empresa y el nombre configurados", () => {
    const result = authenticateIntegration(
      request("Bearer token-de-prueba"),
      "POST /orders",
      env,
    );
    expect(result).toEqual({
      success: true,
      data: { companyId: COMPANY, name: "Tienda Web" },
    });
  });

  test("acepta el esquema Bearer sin distinguir mayúsculas y el nombre es opcional", () => {
    const { INTEGRATION_NAME: _name, ...withoutName } = env;
    const result = authenticateIntegration(
      request("bearer token-de-prueba"),
      "POST /orders",
      withoutName,
    );
    expect(result).toEqual({
      success: true,
      data: { companyId: COMPANY, name: null },
    });
  });

  test("sin INTEGRATION_API_TOKEN o sin INTEGRATION_COMPANY_ID las rutas responden 503 y no ejecutan nada", () => {
    for (const missing of ["INTEGRATION_API_TOKEN", "INTEGRATION_COMPANY_ID"]) {
      const partial = { ...env, [missing]: "" };
      const result = authenticateIntegration(
        request("Bearer token-de-prueba"),
        "POST /orders",
        partial,
      );
      expect(result).toMatchObject({
        success: false,
        code: "INTEGRACION_NO_CONFIGURADA",
      });
    }
    expect(
      authenticateIntegration(request("Bearer x"), "POST /orders", {}),
    ).toMatchObject({ code: "INTEGRACION_NO_CONFIGURADA" });
    expect(log.error).toHaveBeenCalledWith("integration_not_configured", {
      route: "POST /orders",
      missing: ["INTEGRATION_API_TOKEN", "INTEGRATION_COMPANY_ID"],
    });
  });

  test("el token se compara en tiempo constante, también con tokens de distinto largo", () => {
    const short = authenticateIntegration(request("Bearer x"), "POST /orders", env);
    const long = authenticateIntegration(
      request(`Bearer ${"a".repeat(5000)}`),
      "POST /orders",
      env,
    );
    expect(short).toMatchObject({ code: "NO_AUTENTICADO" });
    expect(long).toMatchObject({ code: "NO_AUTENTICADO" });
    expect(timingSafeEqualSpy).toHaveBeenCalledTimes(2);
    for (const [a, b] of timingSafeEqualSpy.mock.calls) {
      expect(a.length).toBe(32);
      expect(b.length).toBe(32);
    }
  });

  test("nunca registra el token ni el encabezado Authorization", () => {
    authenticateIntegration(request("Bearer secreto-123"), "POST /orders", env);
    expect(JSON.stringify(vi.mocked(log.warn).mock.calls)).not.toContain("secreto-123");
  });
});

describe("assertBodyCompany", () => {
  const context = { companyId: COMPANY, name: null };

  test("un companyId distinto de INTEGRATION_COMPANY_ID responde 403 y no escribe en ninguna empresa", () => {
    expect(
      assertBodyCompany({ companyId: "22222222-2222-4222-8222-222222222222" }, context),
    ).toMatchObject({ success: false, code: "EMPRESA_NO_PERMITIDA" });
    expect(assertBodyCompany({ companyId: 7 }, context)).toMatchObject({
      code: "EMPRESA_NO_PERMITIDA",
    });
  });

  test("un companyId igual, ausente o un cuerpo que no es objeto no es error", () => {
    expect(assertBodyCompany({ companyId: COMPANY }, context)).toBeNull();
    expect(assertBodyCompany({}, context)).toBeNull();
    expect(assertBodyCompany(null, context)).toBeNull();
    expect(assertBodyCompany([], context)).toBeNull();
  });
});

describe("isIntegrationCompany", () => {
  test("compara con INTEGRATION_COMPANY_ID y sin configurar nunca coincide", () => {
    expect(isIntegrationCompany(COMPANY, env)).toBe(true);
    expect(isIntegrationCompany("otra", env)).toBe(false);
    expect(isIntegrationCompany("", {})).toBe(false);
  });
});
