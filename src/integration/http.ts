import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { log } from "@/lib/log";
import { assertBodyCompany, authenticateIntegration } from "@/integration/auth";
import { presentError } from "@/integration/presenters";
import { RouteReferenceSchema, type IssueParams } from "@/integration/schemas";
import type {
  IntegrationContext,
  IntegrationErrorCode,
  IntegrationFailure,
  IntegrationResponse,
} from "@/integration/types";

export const HTTP_STATUS_BY_CODE: Record<IntegrationErrorCode, number> = {
  SOLICITUD_INVALIDA: 400,
  COSTO_Y_OPCIONES: 400,
  NO_AUTENTICADO: 401,
  EMPRESA_NO_PERMITIDA: 403,
  NO_ENCONTRADO: 404,
  REVISION_OBSOLETA: 409,
  REVISION_EN_CONFLICTO: 409,
  PEDIDO_CON_COMPROBANTE: 409,
  MODIFICADOR_DESCONOCIDO: 422,
  MODIFICADOR_INACTIVO: 422,
  OPCION_DESCONOCIDA: 422,
  OPCION_INACTIVA: 422,
  OPCION_REQUERIDA: 422,
  OPCION_NO_APLICA: 422,
  TOTAL_NO_COINCIDE: 422,
  PRECIO_INVALIDO: 422,
  CANTIDAD_INVALIDA: 422,
  ERROR_INTERNO: 500,
  INTEGRACION_NO_CONFIGURADA: 503,
};

/** Ruta del campo con la notación del contrato: `lineas[1].modificadores[0].opcionReferencia`. */
export function formatFieldPath(path: ReadonlyArray<string | number>): string {
  if (path.length === 0) return "(cuerpo)";
  return path.reduce<string>(
    (text, part) =>
      typeof part === "number"
        ? `${text}[${part}]`
        : text
          ? `${text}.${part}`
          : part,
    "",
  );
}

/** Traduce los problemas de Zod a `detalle`; un problema con código propio lo fija. */
export function zodErrorToFailure(error: z.ZodError): IntegrationFailure {
  const paramsOf = (issue: z.ZodIssue) =>
    (issue as { params?: IssueParams }).params;
  const code: IntegrationErrorCode =
    error.issues.map((issue) => paramsOf(issue)?.code).find(Boolean) ??
    "SOLICITUD_INVALIDA";
  const details = error.issues.map((issue) => {
    const valor = paramsOf(issue)?.valor;
    return {
      campo: formatFieldPath(issue.path),
      ...(valor !== undefined ? { valor } : {}),
    };
  });
  return {
    success: false,
    code,
    message:
      code === "COSTO_Y_OPCIONES"
        ? "Un modificador lleva costo u opciones, no ambos"
        : "La solicitud no es válida",
    details,
  };
}

/**
 * `true` solo para una violación de unicidad de ese modelo sobre exactamente
 * esos campos (`P2002`): la carrera prevista de dos altas. Cualquier otra es un
 * error inesperado.
 */
export function isUniqueViolation(
  error: unknown,
  model: string,
  fields: ReadonlyArray<string>,
): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== "P2002"
  ) {
    return false;
  }
  const meta = error.meta as { modelName?: unknown; target?: unknown } | undefined;
  if (meta?.modelName !== model || !Array.isArray(meta.target)) return false;
  const target = new Set(meta.target);
  return target.size === fields.length && fields.every((f) => target.has(f));
}

const respond = (failure: IntegrationFailure, started: number, route: string) => {
  const status = HTTP_STATUS_BY_CODE[failure.code];
  if (status < 500 && failure.code !== "EMPRESA_NO_PERMITIDA") {
    log.info("integration_request_rejected", {
      route,
      status,
      code: failure.code,
      detailCount: failure.details?.length ?? 0,
      durationMs: Date.now() - started,
    });
  }
  return Response.json(presentError(failure), {
    status,
    ...(failure.code === "NO_AUTENTICADO"
      ? { headers: { "WWW-Authenticate": "Bearer" } }
      : {}),
  });
};

type Options<TBody, TParams, TData> = {
  /** Nombre de la ruta para los logs, p. ej. `PUT /modifiers/{referenciaExterna}`. */
  route: string;
  bodySchema: z.ZodType<TBody, z.ZodTypeDef, unknown>;
  /** Parámetros de ruta ya resueltos (`await context.params`); cada uno es una referencia. */
  params?: Record<string, string | undefined>;
  execute: (input: {
    context: IntegrationContext;
    body: TBody;
    params: TParams;
  }) => Promise<IntegrationResponse<TData>>;
  /** 201 al crear, 200 en lo demás. */
  successStatus?: (data: TData) => 200 | 201;
  /** Cuerpo de la respuesta a partir de lo que devuelve el caso de uso. */
  present: (data: TData) => unknown;
};

/**
 * Pipeline común de las rutas de la API: autenticación (503/401), JSON (400),
 * empresa del cuerpo (403), parámetro de ruta (400), Zod (400), caso de uso,
 * traducción del resultado y, ante cualquier excepción no prevista, 500
 * `ERROR_INTERNO`. Nada del cuerpo, del token ni de `Authorization` se registra.
 */
export async function handleIntegrationRequest<
  TBody,
  TData,
  TParams = Record<string, string>,
>(request: Request, options: Options<TBody, TParams, TData>): Promise<Response> {
  const started = Date.now();
  const { route } = options;

  try {
    const auth = authenticateIntegration(request, route);
    if (!auth.success) return respond(auth, started, route);
    const context = auth.data;

    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return respond(
        {
          success: false,
          code: "SOLICITUD_INVALIDA",
          message: "El cuerpo no es un JSON válido",
        },
        started,
        route,
      );
    }

    const wrongCompany = assertBodyCompany(raw, context);
    if (wrongCompany) {
      log.warn("integration_company_rejected", {
        route,
        companyId: (raw as { companyId?: unknown }).companyId,
      });
      return respond(wrongCompany, started, route);
    }

    const paramDetails = Object.entries(options.params ?? {}).flatMap(
      ([field, value]) =>
        RouteReferenceSchema.safeParse(value).success
          ? []
          : [{ campo: field, ...(value !== undefined ? { valor: value } : {}) }],
    );
    if (paramDetails.length > 0) {
      return respond(
        {
          success: false,
          code: "SOLICITUD_INVALIDA",
          message: "La solicitud no es válida",
          details: paramDetails,
        },
        started,
        route,
      );
    }

    const parsed = options.bodySchema.safeParse(raw);
    if (!parsed.success) {
      return respond(zodErrorToFailure(parsed.error), started, route);
    }

    const result = await options.execute({
      context,
      body: parsed.data,
      params: (options.params ?? {}) as TParams,
    });
    if (!result.success) return respond(result, started, route);

    return Response.json(options.present(result.data), {
      status: options.successStatus?.(result.data) ?? 200,
    });
  } catch (error) {
    log.error("integration_request_failed", {
      route,
      error: error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - started,
    });
    return Response.json(
      presentError({
        success: false,
        code: "ERROR_INTERNO",
        message: "Error interno",
      }),
      { status: 500 },
    );
  }
}
