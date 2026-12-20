import { createHash, timingSafeEqual } from "node:crypto";
import { log } from "@/lib/log";
import { readIntegrationEnv } from "@/integration/env";
import type {
  IntegrationContext,
  IntegrationFailure,
  IntegrationResponse,
} from "@/integration/types";

const failure = (
  code: IntegrationFailure["code"],
  message: string,
): IntegrationFailure => ({ success: false, code, message });

const digest = (value: string) => createHash("sha256").update(value).digest();

const bearerToken = (header: string | null) => {
  const match = header?.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
};

/**
 * Autentica una petición de la integración: token fijo y empresa única de la
 * variable de entorno. 1) sin token o sin empresa configurados → 503; 2) sin
 * `Bearer` → 401; 3) compara el `sha256` de ambos con `timingSafeEqual` (largos
 * iguales siempre), → 401 si difiere; 4) devuelve el contexto.
 */
export function authenticateIntegration(
  request: Request,
  route: string,
  env: Record<string, string | undefined> = process.env,
): IntegrationResponse<IntegrationContext> {
  const config = readIntegrationEnv(env);

  if (!config.token || !config.companyId) {
    const missing = [
      config.token ? null : "INTEGRATION_API_TOKEN",
      config.companyId ? null : "INTEGRATION_COMPANY_ID",
    ].filter(Boolean);
    log.error("integration_not_configured", { route, missing });
    return failure(
      "INTEGRACION_NO_CONFIGURADA",
      "La integración no está configurada en el ERP",
    );
  }

  const provided = bearerToken(request.headers.get("authorization"));
  if (!provided) {
    log.warn("integration_auth_rejected", { route, reason: "missing_token" });
    return failure("NO_AUTENTICADO", "Falta el token de autenticación");
  }

  if (!timingSafeEqual(digest(provided), digest(config.token))) {
    log.warn("integration_auth_rejected", { route, reason: "invalid_token" });
    return failure("NO_AUTENTICADO", "El token de autenticación no es válido");
  }

  return {
    success: true,
    data: { companyId: config.companyId, name: config.name },
  };
}

/**
 * La API solo escribe en la empresa configurada: un `companyId` distinto en el
 * cuerpo responde 403 y no se escribe nada. Ausente o igual no es error.
 */
export function assertBodyCompany(
  body: unknown,
  context: IntegrationContext,
): IntegrationFailure | null {
  if (typeof body !== "object" || body === null) return null;
  const companyId = (body as Record<string, unknown>)["companyId"];
  if (companyId === undefined || companyId === null) return null;
  if (companyId === context.companyId) return null;
  return failure(
    "EMPRESA_NO_PERMITIDA",
    "La integración no puede escribir en esa empresa",
  );
}

/** Menú: `true` si la empresa es la de la integración. */
export function isIntegrationCompany(
  companyId: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const configured = readIntegrationEnv(env).companyId;
  return configured !== null && configured === companyId;
}
