import { Prisma } from "@prisma/client";

type Value = Prisma.Decimal.Value;

/** Σ(cantidad × precio unitario) exacta, con `Prisma.Decimal`. */
export function sumLines(
  lines: ReadonlyArray<{ quantity: Value; unitPrice: Value }>,
): Prisma.Decimal {
  return lines.reduce(
    (total, line) =>
      total.plus(new Prisma.Decimal(line.quantity).mul(line.unitPrice)),
    new Prisma.Decimal(0),
  );
}

/** `true` si `total` iguala la suma exacta de cantidad por precio de las líneas. */
export function totalMatches(
  lines: ReadonlyArray<{ quantity: Value; unitPrice: Value }>,
  total: Value,
): boolean {
  return sumLines(lines).equals(new Prisma.Decimal(total));
}
