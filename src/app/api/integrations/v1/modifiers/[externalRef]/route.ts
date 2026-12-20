import { Prisma } from "@prisma/client";
import { basePrisma } from "@/lib/prisma";
import { log } from "@/lib/log";
import { handleIntegrationRequest } from "@/integration/http";
import { presentModifierSync } from "@/integration/presenters";
import { ModifierSyncSchema } from "@/integration/schemas";
import { syncModifier } from "@/integration/use-cases/sync-modifier";
import {
  applyModifierSyncPlan,
  countCompanyProducts,
  findManagedModifierForUpdate,
  findMissingCompanyProducts,
} from "@/modifier/db_repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUTE = "PUT /modifiers/{referenciaExterna}";

export async function PUT(
  request: Request,
  context: { params: Promise<{ externalRef: string }> },
) {
  const { externalRef } = await context.params;

  return handleIntegrationRequest(request, {
    route: ROUTE,
    bodySchema: ModifierSyncSchema,
    params: { referenciaExterna: externalRef },
    execute: async ({ context: integration, body }) => {
      const started = Date.now();
      const result = await syncModifier(
        { companyId: integration.companyId, externalRef, body },
        {
          runInTransaction: (callback) =>
            basePrisma().$transaction(callback, {
              isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
              timeout: 15000,
              maxWait: 5000,
            }),
          repo: {
            countCompanyProducts,
            findMissingCompanyProducts,
            findManagedModifierForUpdate,
            applyModifierSyncPlan,
          },
        },
      );
      if (result.success) {
        log.info("integration_modifier_synced", {
          companyId: integration.companyId,
          modifierId: result.data.modifier.id,
          externalRef,
          created: result.data.modifier.created,
          changed: result.data.changed,
          optionCount: result.data.optionCount,
          productCount: result.data.productCount,
          durationMs: Date.now() - started,
        });
      }
      return result;
    },
    successStatus: ({ modifier }) => (modifier.created ? 201 : 200),
    present: ({ modifier }) => presentModifierSync(modifier),
  });
}
