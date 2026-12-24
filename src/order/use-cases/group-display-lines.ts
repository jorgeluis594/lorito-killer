import Decimal from "decimal.js";
import type { OrderItemModifierSnapshot, PriceSource } from "@/order/types";

export type DisplayLine = {
  id: string;
  productId: string;
  quantity: number;
  productPrice: number;
  basePrice: number | null;
  priceSource: PriceSource;
  modifiersKey: string;
  modifiers: ReadonlyArray<OrderItemModifierSnapshot>;
  externalRef: string | null;
  discountAmount: number;
  netTotal: number;
  total: number;
  createdAt?: Date;
};

type Options<L> = {
  /** Los platos nunca se agrupan: cada uno va a su propia comanda. */
  isDish: (line: L) => boolean;
};

const sentFirst = (a: DisplayLine, b: DisplayLine) => {
  const byDate =
    a.createdAt && b.createdAt ? a.createdAt.getTime() - b.createdAt.getTime() : 0;
  if (byDate !== 0) return byDate;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

const groupKey = (line: DisplayLine) =>
  [
    line.productId,
    line.modifiersKey,
    line.basePrice,
    line.productPrice,
    [...line.modifiers]
      .sort((a, b) => ((a.optionId ?? "") < (b.optionId ?? "") ? -1 : 1))
      .map((m) => `${m.optionId}:${m.cost}`)
      .join("|"),
  ].join("\u0000");

/**
 * «El pedido las suma» (presentación): une las líneas `CATALOG` iguales de
 * rondas distintas en una con la cantidad y los importes sumados. Descarta
 * primero las de cantidad 0 (tras una cancelación). Agrupa por producto,
 * huella, precio base, precio final y costos de las copias; no agrupa platos,
 * líneas `PROVIDED` ni líneas con referencia externa. El grupo conserva el
 * precio unitario y lleva la nota y la descripción de la línea enviada primero
 * (por `createdAt`, luego `id`). Pura: no cambia las líneas recibidas.
 */
export function groupDisplayLines<L extends DisplayLine>(
  lines: ReadonlyArray<L>,
  { isDish }: Options<L>,
): L[] {
  const result: (L | { key: string })[] = [];
  const groups = new Map<string, L[]>();

  for (const line of lines) {
    if (!new Decimal(line.quantity).gt(0)) continue;
    const groupable =
      line.priceSource === "catalog" && line.externalRef === null && !isDish(line);
    if (!groupable) {
      result.push(line);
      continue;
    }
    const key = groupKey(line);
    const members = groups.get(key);
    if (members) {
      members.push(line);
    } else {
      groups.set(key, [line]);
      result.push({ key });
    }
  }

  return result.map((entry) => {
    if (!("key" in entry) || !groups.has(entry.key)) return entry as L;
    const members = groups.get(entry.key)!;
    if (members.length === 1) return members[0];
    const first = [...members].sort(sentFirst)[0];
    const sum = (pick: (line: L) => number) =>
      members
        .reduce((total, line) => total.plus(pick(line)), new Decimal(0))
        .toNumber();
    return {
      ...first,
      quantity: sum((line) => line.quantity),
      discountAmount: sum((line) => line.discountAmount),
      netTotal: sum((line) => line.netTotal),
      total: sum((line) => line.total),
    };
  });
}
