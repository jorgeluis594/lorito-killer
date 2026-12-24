import { handleIntegrationRequest } from "@/integration/http";
import { integrationOrderDeps } from "@/integration/order-deps";
import { presentOrder } from "@/integration/presenters";
import { CreateOrderSchema } from "@/integration/schemas";
import { createIntegrationOrder } from "@/integration/use-cases/create-order";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `POST /api/integrations/v1/orders` — `api-integraciones.md §5.2`. */
export async function POST(request: Request) {
  return handleIntegrationRequest(request, {
    route: "POST /orders",
    bodySchema: CreateOrderSchema,
    execute: ({ context, body }) =>
      createIntegrationOrder(integrationOrderDeps, context, body),
    successStatus: (order) => (order.reused ? 200 : 201),
    present: presentOrder,
  });
}
