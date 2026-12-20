import { Prisma } from "@prisma/client";

type Value = Prisma.Decimal.Value;

/**
 * Subtotal de una línea: cantidad × precio unitario redondeado a 2 decimales,
 * mitad hacia arriba. Es el mismo valor que devuelve la respuesta (`subtotal`).
 * Con cantidades por peso (KG) el producto puede traer más de dos decimales.
 */
export function lineSubtotal(line: {
  quantity: Value;
  unitPrice: Value;
}): Prisma.Decimal {
  return new Prisma.Decimal(line.quantity)
    .mul(line.unitPrice)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** Σ de los subtotales de línea ya redondeados a 2 decimales, con `Prisma.Decimal`. */
export function sumLines(
  lines: ReadonlyArray<{ quantity: Value; unitPrice: Value }>,
): Prisma.Decimal {
  return lines.reduce(
    (total, line) => total.plus(lineSubtotal(line)),
    new Prisma.Decimal(0),
  );
}

/**
 * `true` si `total` iguala exactamente la suma de los subtotales de línea
 * redondeados. Decisión del coordinador (pendiente de confirmar por el
 * fundador): cada línea se redondea a 2 decimales (mitad hacia arriba) y el
 * total debe ser esa suma, sin tolerancia.
 */
export function totalMatches(
  lines: ReadonlyArray<{ quantity: Value; unitPrice: Value }>,
  total: Value,
): boolean {
  return sumLines(lines).equals(new Prisma.Decimal(total));
}
