import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { z } from "zod";

vi.mock("@/lib/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), fatal: vi.fn() },
}));

import {
  formatFieldPath,
  handleIntegrationRequest,
  isUniqueViolation,
} from "@/integration/http";
import { log } from "@/lib/log";

const COMPANY = "11111111-1111-4111-8111-111111111111";

const call = (
  body: unknown,
  execute = vi.fn(async () => ({ success: true as const, data: { id: "x" } })),
  init: { authorization?: string | null; params?: Record<string, string> } = {},
) => {
  const authorization =
    init.authorization === undefined ? "Bearer token-de-prueba" : init.authorization;
  const request = new Request("https://erp.test/api/integrations/v1/x", {
    method: "POST",
    headers: authorization ? { authorization } : {},
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const response = handleIntegrationRequest(request, {
    route: "POST /x",
    bodySchema: z.object({ nombre: z.string().min(1) }),
    params: init.params ?? { referenciaExterna: "mod-1" },
    execute,
    present: (data) => data,
    successStatus: () => 201,
  });
  return { response, execute };
};

describe("handleIntegrationRequest", () => {
  beforeEach(() => {
    vi.stubEnv("INTEGRATION_API_TOKEN", "token-de-prueba");
    vi.stubEnv("INTEGRATION_COMPANY_ID", COMPANY);
    vi.stubEnv("INTEGRATION_NAME", "");
    vi.clearAllMocks();
  });
  afterEach(() => vi.unstubAllEnvs());

  test("ejecuta el caso de uso con el contexto y responde con el estado de éxito", async () => {
    const { response, execute } = call({ nombre: "Salsas" });
    const res = await response;
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: "x" });
    expect(execute).toHaveBeenCalledWith({
      context: { companyId: COMPANY, name: null },
      body: { nombre: "Salsas" },
      params: { referenciaExterna: "mod-1" },
    });
  });

  test("sin configuración responde 503 y no ejecuta nada", async () => {
    vi.stubEnv("INTEGRATION_API_TOKEN", "");
    const { response, execute } = call({ nombre: "Salsas" });
    const res = await response;
    expect(res.status).toBe(503);
    expect((await res.json()).error.codigo).toBe("INTEGRACION_NO_CONFIGURADA");
    expect(execute).not.toHaveBeenCalled();
  });

  test("un token ausente o distinto responde 401 sin ejecutar nada", async () => {
    for (const authorization of [null, "Bearer otro"]) {
      const { response, execute } = call({ nombre: "Salsas" }, undefined, { authorization });
      const res = await response;
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
      expect((await res.json()).error.codigo).toBe("NO_AUTENTICADO");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  test("un JSON mal formado responde 400 SOLICITUD_INVALIDA", async () => {
    const { response, execute } = call("{no es json");
    const res = await response;
    expect(res.status).toBe(400);
    expect((await res.json()).error.codigo).toBe("SOLICITUD_INVALIDA");
    expect(execute).not.toHaveBeenCalled();
  });

  test("un companyId distinto responde 403 antes de validar el cuerpo", async () => {
    const { response, execute } = call({ companyId: "otra", nombre: "" });
    const res = await response;
    expect(res.status).toBe(403);
    expect((await res.json()).error.codigo).toBe("EMPRESA_NO_PERMITIDA");
    expect(execute).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith("integration_company_rejected", {
      route: "POST /x",
      companyId: "otra",
    });
  });

  test("el mismo companyId configurado no es error", async () => {
    const { response } = call({ companyId: COMPANY, nombre: "Salsas" });
    expect((await response).status).toBe(201);
  });

  test("un parámetro de ruta vacío o demasiado largo responde 400", async () => {
    for (const value of ["", "r".repeat(101)]) {
      const { response, execute } = call({ nombre: "x" }, undefined, {
        params: { referenciaExterna: value },
      });
      const res = await response;
      expect(res.status).toBe(400);
      expect((await res.json()).error.detalle[0].campo).toBe("referenciaExterna");
      expect(execute).not.toHaveBeenCalled();
    }
  });

  test("un cuerpo inválido responde 400 con el campo en detalle", async () => {
    const { response, execute } = call({ nombre: "" });
    const res = await response;
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: {
        codigo: "SOLICITUD_INVALIDA",
        mensaje: "La solicitud no es válida",
        detalle: [{ campo: "nombre" }],
      },
    });
    expect(execute).not.toHaveBeenCalled();
  });

  test("traduce el fallo del caso de uso con HTTP_STATUS_BY_CODE y sus detalles", async () => {
    const execute = vi.fn(async () => ({
      success: false as const,
      code: "OPCION_DESCONOCIDA" as const,
      message: "Opción desconocida",
      details: [{ campo: "lineas[1].modificadores[0].opcionReferencia", valor: "opc-77" }],
    }));
    const res = await call({ nombre: "x" }, execute as never).response;
    expect(res.status).toBe(422);
    expect((await res.json()).error).toEqual({
      codigo: "OPCION_DESCONOCIDA",
      mensaje: "Opción desconocida",
      detalle: [{ campo: "lineas[1].modificadores[0].opcionReferencia", valor: "opc-77" }],
    });
    expect(log.info).toHaveBeenCalledWith(
      "integration_request_rejected",
      expect.objectContaining({ route: "POST /x", status: 422, code: "OPCION_DESCONOCIDA", detailCount: 1 }),
    );
  });

  test("toda excepción no prevista responde 500 ERROR_INTERNO sin filtrar el mensaje", async () => {
    const execute = vi.fn(async () => {
      throw new Error("conexión rota con secreto");
    });
    const res = await call({ nombre: "x" }, execute as never).response;
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: { codigo: "ERROR_INTERNO", mensaje: "Error interno" },
    });
    expect(log.error).toHaveBeenCalledWith(
      "integration_request_failed",
      expect.objectContaining({ route: "POST /x", error: "conexión rota con secreto" }),
    );
  });
});

describe("formatFieldPath", () => {
  test("usa la notación del contrato", () => {
    expect(formatFieldPath(["lineas", 1, "modificadores", 0, "opcionReferencia"])).toBe(
      "lineas[1].modificadores[0].opcionReferencia",
    );
    expect(formatFieldPath(["total"])).toBe("total");
    expect(formatFieldPath([])).toBe("(cuerpo)");
  });
});

describe("isUniqueViolation", () => {
  const p2002 = (meta: Record<string, unknown>, code = "P2002") =>
    new Prisma.PrismaClientKnownRequestError("duplicado", {
      code,
      clientVersion: "5.19.0",
      meta,
    });

  test("reconoce solo el modelo y los campos pedidos", () => {
    const error = p2002({ modelName: "Order", target: ["externalRef", "companyId"] });
    expect(isUniqueViolation(error, "Order", ["companyId", "externalRef"])).toBe(true);
    expect(isUniqueViolation(error, "Modifier", ["companyId", "externalRef"])).toBe(false);
    expect(isUniqueViolation(error, "Order", ["companyId"])).toBe(false);
    expect(isUniqueViolation(error, "Order", ["companyId", "externalRef", "id"])).toBe(false);
  });

  test("ignora otros códigos de Prisma y errores que no son de Prisma", () => {
    const other = p2002({ modelName: "Order", target: ["companyId", "externalRef"] }, "P2003");
    expect(isUniqueViolation(other, "Order", ["companyId", "externalRef"])).toBe(false);
    expect(isUniqueViolation(new Error("x"), "Order", ["companyId", "externalRef"])).toBe(false);
    expect(isUniqueViolation(null, "Order", [])).toBe(false);
    expect(
      isUniqueViolation(p2002({ modelName: "Order", target: "Order_pkey" }), "Order", ["id"]),
    ).toBe(false);
  });
});
