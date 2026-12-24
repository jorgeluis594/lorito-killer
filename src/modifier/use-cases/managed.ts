/**
 * Una fila con `externalRef` no nulo la gestiona una integración externa: el
 * ERP no la edita. Única función de bloqueo (`modificadores.md §3`).
 */
export function isManagedExternally(row: {
  externalRef: string | null | undefined;
}): boolean {
  return row.externalRef != null;
}

/** Mensaje de bloqueo; `integrationName` es `INTEGRATION_NAME`, opcional. */
export function managedMessage(
  integrationName: string | null | undefined,
): string {
  const name = integrationName?.trim();
  return name
    ? `Lo administra una integración externa (${name})`
    : "Lo administra una integración externa";
}
