import type { successResponse } from "@/lib/types";

export type IntegrationErrorCode =
  | "SOLICITUD_INVALIDA"
  | "COSTO_Y_OPCIONES"
  | "NO_AUTENTICADO"
  | "EMPRESA_NO_PERMITIDA"
  | "NO_ENCONTRADO"
  | "REVISION_OBSOLETA"
  | "REVISION_EN_CONFLICTO"
  | "PEDIDO_CON_COMPROBANTE"
  | "MODIFICADOR_DESCONOCIDO"
  | "MODIFICADOR_INACTIVO"
  | "OPCION_DESCONOCIDA"
  | "OPCION_INACTIVA"
  | "OPCION_REQUERIDA"
  | "OPCION_NO_APLICA"
  | "TOTAL_NO_COINCIDE"
  | "PRECIO_INVALIDO"
  | "CANTIDAD_INVALIDA"
  | "ERROR_INTERNO"
  | "INTEGRACION_NO_CONFIGURADA";

export type IntegrationErrorDetail = Readonly<{
  campo: string;
  valor?: unknown;
}>;

export type IntegrationFailure = Readonly<{
  success: false;
  message: string;
  code: IntegrationErrorCode;
  details?: ReadonlyArray<IntegrationErrorDetail>;
}>;

export type IntegrationResponse<T> = successResponse<T> | IntegrationFailure;

/** Contexto confiable que resuelve la autenticación: nunca viene del cuerpo. */
export type IntegrationContext = Readonly<{
  companyId: string;
  name: string | null;
}>;
