import Decimal from "decimal.js";

type RiskModifier = Readonly<{
  active: boolean;
  maxSelect: number | null;
  options: ReadonlyArray<
    Readonly<{ active: boolean; cost: Decimal.Value }>
  >;
}>;

/**
 * Aviso de la ficha de producto: `true` si los costos negativos que el producto
 * puede recibir dejan su precio por debajo de cero. Por modificador activo suma
 * los costos negativos de sus opciones activas con cantidad 1: los más negativos
 * hasta `maxSelect` (sin límite, todos). El modificador de costo único cuenta
 * siempre que sea negativo. Solo avisa: la regla se aplica al vender.
 */
export function negativePriceRisk(
  price: Decimal.Value,
  modifiers: ReadonlyArray<RiskModifier>,
): boolean {
  let total = new Decimal(price);

  for (const modifier of modifiers) {
    if (!modifier.active) continue;
    const negatives = modifier.options
      .filter((option) => option.active)
      .map((option) => new Decimal(option.cost))
      .filter((cost) => cost.isNegative())
      .sort((a, b) => a.comparedTo(b));
    const eligible =
      modifier.maxSelect === null
        ? negatives
        : negatives.slice(0, Math.max(modifier.maxSelect, 0));
    total = eligible.reduce((sum, cost) => sum.plus(cost), total);
  }

  return total.isNegative();
}
