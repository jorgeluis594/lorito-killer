"use client";

import ProductSelector from "@/product/components/form/product-selector";
import { SingleProductType, UNIT_UNIT_TYPE } from "@/product/types";

type Props = {
  /** Productos que ya están en la ficha. */
  skipProductIds: string[];
  onSelect: (product: {
    id: string;
    price: number;
    purchasePrice: number | null;
    stock: number;
    sku: string | null;
  }) => void;
};

/** **Usar un producto existente**: busca un producto con inventario por unidad que no sea ya una variante. */
export default function LinkExistingProduct({
  skipProductIds,
  onSelect,
}: Props) {
  return (
    <ProductSelector
      productType={SingleProductType}
      placeholder="Usar un producto existente"
      skipProductIds={skipProductIds}
      accept={(product) =>
        !product.groupId && product.unitType === UNIT_UNIT_TYPE
      }
      onSelect={(product) =>
        onSelect({
          id: product.id!,
          price: product.price,
          purchasePrice: product.purchasePrice || null,
          stock: product.stock,
          sku: product.sku || null,
        })
      }
    />
  );
}
