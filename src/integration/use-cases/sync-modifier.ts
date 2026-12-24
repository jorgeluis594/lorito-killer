import { Prisma } from "@prisma/client";
import { isUniqueViolation } from "@/integration/http";
import type { ModifierSyncBody } from "@/integration/schemas";
import type { PresentableModifierSync } from "@/integration/presenters";
import type { IntegrationResponse } from "@/integration/types";
import type { AppliedModifierSync } from "@/modifier/db_repository";
import {
  planModifierSync,
  type CurrentModifier,
  type DesiredModifier,
  type ModifierSyncPlan,
} from "@/modifier/use-cases/plan-modifier-sync";

type Tx = Prisma.TransactionClient;

export type SyncModifierRepo = Readonly<{
  countCompanyProducts: (companyId: string, productIds: string[], tx: Tx) => Promise<number>;
  findMissingCompanyProducts: (companyId: string, productIds: string[], tx: Tx) => Promise<string[]>;
  findManagedModifierForUpdate: (
    companyId: string,
    externalRef: string,
    tx: Tx,
  ) => Promise<CurrentModifier | null>;
  applyModifierSyncPlan: (
    companyId: string,
    externalRef: string,
    current: CurrentModifier | null,
    plan: ModifierSyncPlan,
    tx: Tx,
  ) => Promise<AppliedModifierSync>;
}>;

export type SyncModifierDeps = Readonly<{
  /** Abre una transacción propia sobre el cliente raíz (`ReadCommitted`, `timeout` 15 s). */
  runInTransaction: <T>(callback: (tx: Tx) => Promise<T>) => Promise<T>;
  repo: SyncModifierRepo;
}>;

export type SyncModifierResult = Readonly<{
  modifier: PresentableModifierSync;
  changed: boolean;
  optionCount: number;
  productCount: number;
}>;

const desiredFrom = (body: ModifierSyncBody, productIds: string[]): DesiredModifier => ({
  name: body.nombre,
  cost: body.costo !== undefined ? new Prisma.Decimal(body.costo) : null,
  options: body.opciones
    ? body.opciones.map((o) => ({
        externalRef: o.referenciaExterna,
        name: o.nombre,
        cost: new Prisma.Decimal(o.costo),
        active: o.activo,
        sortOrder: o.orden,
      }))
    : null,
  minSelect: body.minimo,
  maxSelect: body.maximo,
  active: body.activo,
  sortOrder: body.orden,
  productIds,
});

/**
 * Sincroniza (alta o reemplazo completo) un modificador gestionado por la
 * integración. Bloquea el modificador por (`companyId`, `externalRef`), verifica
 * que todos los productos sean de la empresa (`404`), calcula el plan mínimo y
 * lo aplica en lotes; un plan vacío no escribe. Solo el `P2002` de (`companyId`,
 * `externalRef`) de `Modifier` (carrera de dos altas) se reintenta una vez.
 */
export async function syncModifier(
  input: { companyId: string; externalRef: string; body: ModifierSyncBody },
  deps: SyncModifierDeps,
): Promise<IntegrationResponse<SyncModifierResult>> {
  const { companyId, externalRef, body } = input;
  const { repo } = deps;
  // Los repetidos no los prohíbe el contrato: se asignan una vez, en el primer orden.
  const productIds = [...new Set(body.productoIds)];

  const attempt = () =>
    deps.runInTransaction(async (tx): Promise<IntegrationResponse<SyncModifierResult>> => {
      const current = await repo.findManagedModifierForUpdate(companyId, externalRef, tx);

      const found = await repo.countCompanyProducts(companyId, productIds, tx);
      if (found !== productIds.length) {
        const missing = await repo.findMissingCompanyProducts(companyId, productIds, tx);
        return {
          success: false,
          code: "NO_ENCONTRADO",
          message: "Un producto de productoIds no existe en la empresa",
          details: missing.map((id) => ({
            campo: `productoIds[${body.productoIds.indexOf(id)}]`,
            valor: id,
          })),
        };
      }

      const desired = desiredFrom(body, productIds);
      const plan = planModifierSync(current, desired);
      const applied = await repo.applyModifierSyncPlan(companyId, externalRef, current, plan, tx);

      return {
        success: true,
        data: {
          modifier: {
            id: applied.modifierId,
            externalRef,
            created: plan.create,
            active: desired.active,
            cost: desired.options === null ? desired.cost : null,
            options: applied.options,
          },
          changed: !plan.isEmpty,
          optionCount: desired.options?.length ?? 0,
          productCount: productIds.length,
        },
      };
    });

  try {
    return await attempt();
  } catch (error) {
    if (!isUniqueViolation(error, "Modifier", ["companyId", "externalRef"])) throw error;
    return attempt();
  }
}
