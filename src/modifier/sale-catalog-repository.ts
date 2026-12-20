import prisma from "@/lib/prisma";
import {
  buildSaleCatalog,
} from "@/modifier/use-cases/build-sale-catalog";
import type { SaleModifiersCatalog } from "@/modifier/use-cases/sale-selector";

/**
 * Modificadores activos asignados a productos de la empresa, con sus opciones
 * activas, para el selector de venta. Una consulta por empresa, nunca por línea:
 * el modificador viaja una vez aunque esté en cientos de productos.
 */
export async function readSaleCatalog(
  companyId: string,
): Promise<SaleModifiersCatalog> {
  const rows = await prisma().productModifier.findMany({
    where: { companyId, modifier: { companyId, active: true } },
    orderBy: [{ productId: "asc" }, { sortOrder: "asc" }, { modifierId: "asc" }],
    select: {
      productId: true,
      modifier: {
        select: {
          id: true,
          name: true,
          minSelect: true,
          maxSelect: true,
          options: {
            where: { active: true },
            orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
            select: {
              id: true,
              name: true,
              cost: true,
              implicit: true,
              sortOrder: true,
            },
          },
        },
      },
    },
  });
  return buildSaleCatalog(rows);
}
