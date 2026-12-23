import { describe, expect, test, vi } from "vitest";
import productRemoverCreator from "@/product/use-cases/product-remover";
import type { Product } from "@/product/types";

const product = { id: "p" } as Product;

describe("eliminar un producto suelto", () => {
  test("si ya es una variante responde ProductGrouped tal cual, sin llamarlo un fallo", async () => {
    const grouped = {
      success: false as const,
      type: "ProductGrouped" as const,
      message: "Este producto ahora es una variante de Adidas. Recarga la lista",
    };
    const remove = productRemoverCreator(
      vi.fn().mockResolvedValue(grouped),
      vi.fn().mockResolvedValue({ success: true, data: 0 }),
    );
    expect(await remove(product)).toEqual(grouped);
  });

  test("un producto con ventas no se elimina", async () => {
    const repository = vi.fn();
    const remove = productRemoverCreator(
      repository,
      vi.fn().mockResolvedValue({ success: true, data: 2 }),
    );
    expect(await remove(product)).toEqual({
      success: false,
      message: "El producto tiene ventas",
    });
    expect(repository).not.toHaveBeenCalled();
  });
});
