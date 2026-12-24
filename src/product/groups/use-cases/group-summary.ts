/** Totales de un producto con variantes para la fila del catálogo. */
export const summarizeVariants = (
  variants: readonly {
    price: number;
    purchasePrice: number;
    stock: number;
    hidden?: boolean;
  }[],
) => {
  const prices = variants.map((variant) => variant.price);
  const purchasePrices = variants.map((variant) => variant.purchasePrice);

  return {
    count: variants.length,
    stock: variants.reduce((total, variant) => total + variant.stock, 0),
    outOfStock: variants.filter((variant) => variant.stock <= 0).length,
    minPrice: Math.min(...prices),
    maxPrice: Math.max(...prices),
    minPurchasePrice: Math.min(...purchasePrices),
    maxPurchasePrice: Math.max(...purchasePrices),
    hidden: variants.every((variant) => variant.hidden),
  };
};
