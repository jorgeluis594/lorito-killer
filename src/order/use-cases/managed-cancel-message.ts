/**
 * Mensaje al intentar anular desde el ERP un pedido que gestiona una
 * integración. `integrationName` es `INTEGRATION_NAME`, opcional.
 */
export function managedCancelMessage(
  integrationName: string | null | undefined,
): string {
  const name = integrationName?.trim() || "una integración externa";
  return `Este pedido lo administra ${name} y no se puede anular desde el ERP`;
}
