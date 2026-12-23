"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Input, MoneyInput } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import OptionEditor from "@/product/groups/components/option-editor";
import {
  applyOptionBuffer,
  bufferChanged,
  bufferFromOption,
  newOptionBuffer,
  optionIssues,
  type OptionBuffer,
} from "@/product/groups/use-cases/option-buffer";
import { PRODUCT_GROUP_LIMITS } from "@/product/groups/schema";
import {
  addCombination,
  applyToAll,
  chooseCurrentRow,
  createDraft,
  liveRows,
  removalBlock,
  removeOption,
  removeRow,
  rowLabel,
  setRow,
  uncreatedCombinations,
  uncreatedCount,
  undoRemoveOption,
  variantCounter,
  type EditorBase,
  type EditorDraft,
  type EditorRow,
} from "@/product/groups/use-cases/variant-draft";

type Props = {
  /** `null` mientras el producto no tiene opciones. */
  draft: EditorDraft | null;
  /** Lo que la ficha tiene escrito: precio, compra, cantidad y código. */
  readBase: () => EditorBase;
  /** El producto suelto que se convierte, si lo hay. */
  currentProductId: string | null;
  /** Mensajes por producto tras un guardado rechazado. */
  rowErrors: Readonly<Record<string, string>>;
  onChange: (draft: EditorDraft | null) => void;
};

const money = (value: number | null) => (value ? String(value) : "");

function VariantRow({
  draft,
  row,
  error,
  onChange,
}: {
  draft: EditorDraft;
  row: EditorRow;
  error?: string;
  onChange: (draft: EditorDraft) => void;
}) {
  const label = rowLabel(draft, row);
  const patch = (value: Parameters<typeof setRow>[2]) =>
    onChange(setRow(draft, row.ref, value));
  // El producto que se convierte no se quita: perdería su lugar en el grupo.
  const removed =
    draft.current?.productId === row.productId
      ? null
      : removeRow(draft, row.ref);
  return (
    <li
      className={`grid gap-3 rounded-container border p-3 sm:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_minmax(0,1.1fr)_auto] sm:items-start sm:gap-2 ${error ? "border-destructive" : ""}`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 sm:min-h-[var(--field-height)]">
        <span className="break-words font-bold">{label}</span>
        {!row.saved && row.kind === "new" && draft.saved && (
          <Badge variant="secondary">Nueva</Badge>
        )}
        {!row.saved &&
          row.kind === "existing" &&
          draft.current?.productId === row.productId && (
            <Badge variant="secondary">Este producto</Badge>
          )}
      </div>
      <Label className="grid gap-1">
        <span className="font-normal sm:sr-only">
          Precio de venta<span className="sr-only"> de {label}</span>
        </span>
        <MoneyInput
          placeholder="S/ 0.00"
          value={money(row.price)}
          onChange={(event) => patch({ price: Number(event.target.value) })}
        />
      </Label>
      <Label className="grid gap-1">
        <span className="font-normal sm:sr-only">
          Precio de compra<span className="sr-only"> de {label}</span>
        </span>
        <MoneyInput
          placeholder="S/ 0.00"
          value={money(row.purchasePrice)}
          onChange={(event) =>
            patch({ purchasePrice: Number(event.target.value) || null })
          }
        />
      </Label>
      <div className="grid gap-1">
        <Label className="sm:sr-only">Cantidad</Label>
        {row.kind === "new" ? (
          <Input
            type="number"
            min={0}
            step={1}
            inputMode="numeric"
            aria-label={`Cantidad de ${label}`}
            value={row.stock}
            onChange={(event) =>
              patch({
                stock: Math.max(0, Math.trunc(Number(event.target.value) || 0)),
              })
            }
          />
        ) : (
          <p
            className="flex min-h-[var(--field-height)] items-center text-sm tabular-nums"
            title="Se corrige en Ajustes de stock"
          >
            {row.stock} und
          </p>
        )}
      </div>
      <div className="grid gap-1">
        <Label className="sm:sr-only">Código</Label>
        <Input
          autoComplete="off"
          placeholder="Código"
          aria-label={`Código de ${label}`}
          value={row.sku ?? ""}
          onChange={(event) => patch({ sku: event.target.value || null })}
        />
      </div>
      <div className="flex sm:justify-end">
        {removed?.success && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11"
            aria-label={`Quitar ${label}`}
            onClick={() => onChange(removed.data)}
          >
            <Trash2 aria-hidden="true" className="h-4 w-4" />
          </Button>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="text-sm font-medium text-destructive sm:col-span-full"
        >
          {error}
        </p>
      )}
    </li>
  );
}

/** Opciones y tabla de variantes de la ficha. */
export default function VariantsSection({
  draft,
  readBase,
  currentProductId,
  rowErrors,
  onChange,
}: Props) {
  const [buffer, setBuffer] = useState<OptionBuffer | null>(null);
  const [showUncreated, setShowUncreated] = useState(false);
  const [bulk, setBulk] = useState<{ price: number; purchasePrice: number }>({
    price: 0,
    purchasePrice: 0,
  });

  const working =
    draft ??
    createDraft(
      readBase(),
      currentProductId ? { productId: currentProductId } : null,
    );
  const issues = buffer ? optionIssues(working, buffer) : [];
  const lockedValues = new Map<string, string | null>();
  for (const option of working.options) {
    for (const value of option.values) {
      const block = removalBlock(working, value.id);
      if (block === "saved") lockedValues.set(value.id, null);
      if (block === "current")
        lockedValues.set(
          value.id,
          "Es la combinación del producto actual. Para quitarlo, primero elige otra en «¿Qué combinación es el producto actual?».",
        );
      if (block === "existing")
        lockedValues.set(
          value.id,
          "Es el valor que toman las variantes guardadas. Cámbialo en «Las variantes actuales serán».",
        );
    }
  }

  const startOption = () =>
    setBuffer({
      ...newOptionBuffer(crypto.randomUUID()),
      values: [{ id: crypto.randomUUID(), text: "" }],
    });

  const finish = () => {
    if (!buffer) return;
    const applied = applyOptionBuffer(working, buffer);
    if (!applied.success) return;
    onChange(applied.data);
    setBuffer(null);
  };

  const removeOptionAndRestore = (optionId: string) => {
    const removed = removeOption(working, optionId);
    if (!removed.success) return;
    const stillLive = removed.data.options.some((option) => !option.marked);
    onChange(!stillLive && !removed.data.saved ? null : removed.data);
  };

  const live = draft ? liveRows(draft) : [];
  const counter = draft ? variantCounter(draft) : null;
  const uncreated = draft ? uncreatedCount(draft) : 0;
  const maxReached =
    (draft?.options.length ?? 0) >= PRODUCT_GROUP_LIMITS.options;

  return (
    <section aria-labelledby="variants-title" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="variants-title" className="text-base font-bold">
          Variantes
        </h3>
        {counter && (
          <p
            className="text-sm tabular-nums text-muted-foreground"
            aria-live="polite"
          >
            {counter.count} {counter.count === 1 ? "variante" : "variantes"} ·
            máximo {counter.maximum}
          </p>
        )}
      </div>

      {!draft && !buffer && (
        <p className="text-sm text-muted-foreground">
          Este producto no tiene tallas, colores ni otras variantes
        </p>
      )}

      {draft && (
        <ul className="grid gap-2">
          {draft.options.map((option) => {
            const editing = buffer?.optionId === option.id;
            if (editing) return null;
            return (
              <li
                key={option.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-container border p-3"
              >
                <div className="grid min-w-0 gap-1">
                  <p
                    className={`font-bold ${option.marked ? "line-through" : ""}`}
                  >
                    {option.name}
                  </p>
                  <p className="break-words text-sm text-muted-foreground">
                    {option.values
                      .filter((value) => !value.marked)
                      .map((value) => value.name)
                      .join(", ")}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  {option.marked ? (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        onChange(undoRemoveOption(draft, option.id))
                      }
                    >
                      Deshacer
                    </Button>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`Editar ${option.name}`}
                        disabled={buffer !== null}
                        onClick={() => setBuffer(bufferFromOption(option))}
                      >
                        Editar
                      </Button>
                      {!option.saved && (
                        <Button
                          type="button"
                          variant="ghost"
                          aria-label={`Quitar ${option.name}`}
                          onClick={() => removeOptionAndRestore(option.id)}
                        >
                          Quitar
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {buffer && (
        <OptionEditor
          buffer={buffer}
          lockedValues={lockedValues}
          issues={issues}
          askExistingValue={working.saved && buffer.isNew}
          onChange={setBuffer}
          onDone={finish}
          onCancel={() => setBuffer(null)}
        />
      )}

      {!buffer && !maxReached && (
        <Button
          type="button"
          variant={draft ? "outline" : "secondary"}
          className="justify-self-start"
          onClick={startOption}
        >
          <Plus aria-hidden="true" className="mr-2 h-4 w-4" />
          Agregar opción
        </Button>
      )}

      {draft && draft.current && live.length > 0 && (
        <div className="grid gap-1">
          <Label htmlFor="current-combination">
            ¿Qué combinación es el producto actual?
          </Label>
          <Select
            value={
              live.find((row) => row.productId === draft.current!.productId)
                ?.ref
            }
            onValueChange={(ref) => onChange(chooseCurrentRow(draft, ref))}
          >
            <SelectTrigger id="current-combination">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {live
                .filter((row) => !row.saved)
                .map((row) => (
                  <SelectItem key={row.ref} value={row.ref}>
                    {rowLabel(draft, row)}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Conserva su stock, código, precio y ventas.
          </p>
        </div>
      )}

      {draft && live.length > 0 && (
        <div className="grid gap-3">
          <div className="grid gap-2 rounded-container bg-muted/50 p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <Label className="grid gap-1">
              Precio de venta
              <MoneyInput
                placeholder="S/ 0.00"
                value={money(bulk.price)}
                onChange={(event) =>
                  setBulk({ ...bulk, price: Number(event.target.value) })
                }
              />
            </Label>
            <Label className="grid gap-1">
              Precio de compra
              <MoneyInput
                placeholder="S/ 0.00"
                value={money(bulk.purchasePrice)}
                onChange={(event) =>
                  setBulk({
                    ...bulk,
                    purchasePrice: Number(event.target.value),
                  })
                }
              />
            </Label>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={bulk.price <= 0}
                onClick={() =>
                  onChange(applyToAll(draft, { price: bulk.price }))
                }
              >
                Aplicar venta a todas
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={bulk.purchasePrice <= 0}
                onClick={() =>
                  onChange(
                    applyToAll(draft, { purchasePrice: bulk.purchasePrice }),
                  )
                }
              >
                Aplicar compra a todas
              </Button>
            </div>
          </div>

          <div
            aria-hidden="true"
            className="hidden gap-2 px-3 text-[13px] font-bold sm:grid sm:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_minmax(0,1.1fr)_44px]"
          >
            <span>Combinación</span>
            <span>Precio de venta</span>
            <span>Precio de compra</span>
            <span>Cantidad</span>
            <span>Código</span>
            <span />
          </div>
          <ul className="grid gap-2" aria-label="Variantes">
            {live.map((row) => (
              <VariantRow
                key={row.ref}
                draft={draft}
                row={row}
                error={rowErrors[row.productId]}
                onChange={onChange}
              />
            ))}
          </ul>

          {uncreated > 0 && (
            <div className="grid gap-2">
              <Button
                type="button"
                variant="ghost"
                className="justify-self-start"
                aria-expanded={showUncreated}
                onClick={() => setShowUncreated(!showUncreated)}
              >
                {uncreated}{" "}
                {uncreated === 1
                  ? "combinación sin crear"
                  : "combinaciones sin crear"}
              </Button>
              {showUncreated && (
                <ul className="grid gap-1">
                  {uncreatedCombinations(draft).map((item) => (
                    <li
                      key={item.label}
                      className="flex items-center justify-between gap-2 rounded-control border px-3 py-1"
                    >
                      <span className="break-words">{item.label}</span>
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`Agregar ${item.label}`}
                        onClick={() => {
                          const added = addCombination(draft, item.combination);
                          if (added.success) onChange(added.data);
                        }}
                      >
                        Agregar
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {buffer && bufferChanged(working, buffer) && (
        <Alert>
          <AlertDescription>
            Pulsa «Listo» para aplicar los cambios de la opción.
          </AlertDescription>
        </Alert>
      )}
    </section>
  );
}
