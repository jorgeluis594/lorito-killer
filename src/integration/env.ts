export type IntegrationEnv = Readonly<{
  token: string | null;
  companyId: string | null;
  name: string | null;
}>;

const clean = (value: string | undefined) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

/** Se lee en cada petición: cambiar la variable no exige reiniciar la caché de nada. */
export function readIntegrationEnv(
  env: Record<string, string | undefined> = process.env,
): IntegrationEnv {
  return {
    token: clean(env["INTEGRATION_API_TOKEN"]),
    companyId: clean(env["INTEGRATION_COMPANY_ID"]),
    name: clean(env["INTEGRATION_NAME"]),
  };
}
