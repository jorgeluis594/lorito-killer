import { handleIntegrationRequest } from "@/integration/http";
import { integrationOrderDeps } from "@/integration/order-deps";
import { presentOrder } from "@/integration/presenters";
import { ReplaceOrderLinesSchema } from "@/integration/schemas";
import { replaceIntegrationOrderLines } from "@/integration/use-cases/replace-order-lines";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `PUT /api/integrations/v1/orders/{referenciaExterna}/lines` — `api-integraciones.md §5.3`. */
export async function PUT(
  request: Request,
  context: { params: Promise<{ externalRef: string }> },
) {
  const { externalRef } = await context.params;
  return handleIntegrationRequest(request, {
    route: "PUT /orders/{referenciaExterna}/lines",
    bodySchema: ReplaceOrderLinesSchema,
    params: { referenciaExterna: externalRef },
    execute: ({ context: integration, body }) =>
      replaceIntegrationOrderLines(
        integrationOrderDeps,
        integration,
        externalRef,
        body,
      ),
    present: presentOrder,
  });
}
