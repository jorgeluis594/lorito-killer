/**
 * Huella de una línea de venta: las opciones elegidas (las implícitas incluidas)
 * con su cantidad, ordenadas por `optionId`. Sin elecciones es "".
 * Pura: la usan el cliente y el servidor.
 */
export function modifiersKey(
  selections: ReadonlyArray<{ optionId: string; quantity: number }>,
): string {
  return [...selections]
    .sort((a, b) => (a.optionId < b.optionId ? -1 : a.optionId > b.optionId ? 1 : 0))
    .map((selection) => `${selection.optionId}:${selection.quantity}`)
    .join("|");
}
