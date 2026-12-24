import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  DishProductType,
  PackageProductType,
  ServiceProductType,
  SingleProductType,
  UNIT_UNIT_TYPE,
  type Product,
} from "@/product/types";

const ctx = vi.hoisted(() => ({
  db: {
    product: { findFirst: vi.fn(), update: vi.fn() },
    packageItem: { findMany: vi.fn(), deleteMany: vi.fn(), upsert: vi.fn() },
    kitchen: { findFirst: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));

vi.mock("@/lib/prisma", () => ({
  default: () => ctx.db,
  basePrisma: () => ctx.db,
}));

import { updateProductWithin } from "@/product/db_repository";

const base = {
  id: "p-1",
  companyId: "company-1",
  sku: "SKU_1",
  name: "Gorra Nike",
  price: 10,
  description: "",
  categories: [],
  hidden: false,
  // Lo que `find` devuelve para un producto suelto: ambos campos en null.
  groupId: null,
  variantKey: null,
};
const products: Product[] = [
  {
    ...base,
    type: SingleProductType,
    purchasePrice: 5,
    unitType: UNIT_UNIT_TYPE,
    stock: 2,
  },
  { ...base, type: ServiceProductType },
  { ...base, type: DishProductType },
  { ...base, type: PackageProductType, productItems: [] },
];

beforeEach(() => {
  vi.clearAllMocks();
  ctx.db.product.findFirst.mockResolvedValue({
    hidden: false,
    kitchenId: null,
    groupId: null,
  });
  ctx.db.packageItem.findMany.mockResolvedValue([]);
});

describe("mapeadores de producto", () => {
  test.each(products.map((p) => [p.type, p] as const))(
    "editar u ocultar un producto suelto no envía groupId ni variantKey a Prisma (%s)",
    async (_type, product) => {
      for (const hidden of [false, true]) {
        ctx.db.product.update.mockClear();
        const result = await updateProductWithin(ctx.db as never, {
          ...product,
          hidden,
        });
        expect(result.success).toBe(true);
        const { data } = ctx.db.product.update.mock.calls[0][0];
        expect(data).not.toHaveProperty("groupId");
        expect(data).not.toHaveProperty("variantKey");
        expect(data.company).toEqual({ connect: { id: "company-1" } });
      }
    },
  );

  test("no escribe un producto que ya es una variante", async () => {
    ctx.db.product.findFirst.mockResolvedValue({
      hidden: false,
      kitchenId: null,
      groupId: "g-1",
      group: { name: "Adidas F50 Club" },
    });
    const result = await updateProductWithin(ctx.db as never, products[0]);
    expect(result).toEqual({
      success: false,
      type: "ProductGrouped",
      message:
        "Este producto ahora es una variante de Adidas F50 Club. Recarga la lista",
    });
    expect(ctx.db.product.update).not.toHaveBeenCalled();
  });
});
