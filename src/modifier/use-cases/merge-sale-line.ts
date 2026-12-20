import Decimal from "decimal.js";

export const SALE_NOTE_MAX = 200;
export const NOTE_SEPARATOR = " · ";

export type SaleLine = {
  productId: string;
  modifiersKey: string;
  quantity: number;
  notes: string | null;
};

export type MergeResult<L> = {
  lines: L[];
  /** Posición (en `lines`) de la línea en que se sumó, o null si quedó aparte. */
  mergedInto: number | null;
  /** Notas distintas unidas: la UI avisa antes de que se pierda la existente. */
  noteNotice: { existing: string; result: string } | null;
  /** La nota unida pasa de 200 caracteres: no se fusiona y `lines` queda igual. */
  noteTooLong: boolean;
};

type Options = {
  editingIndex: number | null;
  isDish: boolean;
  source: "selector" | "grid";
};

const sameLine = (a: SaleLine, b: SaleLine) =>
  a.productId === b.productId && a.modifiersKey === b.modifiersKey;

const noteOf = (line: SaleLine) => {
  const note = line.notes?.trim();
  return note ? line.notes! : null;
};

const sumQuantity = (a: number, b: number) =>
  new Decimal(a).plus(b).toNumber();

/**
 * Agrega o actualiza una línea de venta. Con `editingIndex` reemplaza esa línea
 * (**Actualizar línea**); después, si otra línea tiene el mismo `productId` y
 * `modifiersKey` y el producto no es plato, suma las cantidades en la primera.
 * Notas distintas se unen con « · » y devuelven `noteNotice`; si solo una tiene
 * nota se conserva sin aviso; con `source = "grid"` (botón **+**) la nota
 * existente no cambia. Una nota unida de más de 200 caracteres no fusiona.
 * Pura: la usan el cliente y el servidor.
 */
export function mergeSaleLine<L extends SaleLine>(
  lines: L[],
  incoming: L,
  opts: Options,
): MergeResult<L> {
  const editing =
    opts.editingIndex !== null &&
    opts.editingIndex >= 0 &&
    opts.editingIndex < lines.length
      ? opts.editingIndex
      : null;

  if (opts.isDish) {
    const next = [...lines];
    if (editing !== null) {
      next[editing] = incoming;
    } else {
      next.push(incoming);
    }
    return { lines: next, mergedInto: null, noteNotice: null, noteTooLong: false };
  }

  // Posición de la línea nueva y de la otra con la que podría sumarse.
  const incomingIndex = editing ?? lines.length;
  const withIncoming = [...lines];
  withIncoming[incomingIndex] = incoming;

  const otherIndex = withIncoming.findIndex(
    (line, index) => index !== incomingIndex && sameLine(line, incoming),
  );
  if (otherIndex === -1) {
    return {
      lines: withIncoming,
      mergedInto: null,
      noteNotice: null,
      noteTooLong: false,
    };
  }

  const targetIndex = Math.min(incomingIndex, otherIndex);
  const dropIndex = Math.max(incomingIndex, otherIndex);
  const target = withIncoming[targetIndex];
  const dropped = withIncoming[dropIndex];

  const existingNote = noteOf(target);
  const otherNote = noteOf(dropped);
  let notes = existingNote ?? otherNote;
  let noteNotice: MergeResult<L>["noteNotice"] = null;

  if (opts.source === "grid") {
    notes = target.notes;
  } else if (existingNote && otherNote && existingNote !== otherNote) {
    const joined = `${existingNote}${NOTE_SEPARATOR}${otherNote}`;
    if (joined.length > SALE_NOTE_MAX) {
      return {
        lines,
        mergedInto: null,
        noteNotice: null,
        noteTooLong: true,
      };
    }
    notes = joined;
    noteNotice = { existing: existingNote, result: joined };
  }

  const merged: L = {
    ...target,
    quantity: sumQuantity(target.quantity, dropped.quantity),
    notes,
  };
  const next = withIncoming.filter((_, index) => index !== dropIndex);
  next[targetIndex] = merged;

  return { lines: next, mergedInto: targetIndex, noteNotice, noteTooLong: false };
}
