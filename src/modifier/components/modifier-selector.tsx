"use client";

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { Loader2, Minus, Plus } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/shared/components/ui/radio-group";
import { Skeleton } from "@/shared/components/ui/skeleton";
import { cn, formatPrice } from "@/lib/utils";
import type { ModifierSelectionInput } from "@/modifier/types";
import type { CatalogPricedLine } from "@/modifier/use-cases/price-catalog-line";
import { MAX_OPTION_QUANTITY } from "@/modifier/use-cases/price-catalog-line";
import { SALE_NOTE_MAX } from "@/modifier/use-cases/merge-sale-line";
import {
  describeChoice,
  groupControl,
  initialSelectorState,
  maxReachedMessage,
  NONE_OPTION_LABEL,
  priceSelection,
  primaryActionLabel,
  selectorReducer,
  selectorTotals,
  stateToSelections,
  validateSelectorState,
  type SaleModifierView,
  type SaleOptionView,
  type SelectorAction,
  type SelectorState,
} from "@/modifier/use-cases/sale-selector";

/** Producto que se está vendiendo: lo mínimo que el selector necesita. */
export type SaleProductRef = {
  id: string;
  name: string;
  /** Precio base: por unidad, o por kilo en productos por peso. */
  price: number;
  unit: "unit" | "kg";
};

export type SelectorStatus = "loading" | "ready" | "error";

export type SelectorInitial = {
  selections: ReadonlyArray<ModifierSelectionInput>;
  quantity: number;
  notes: string;
};

export type SelectorConfirm = {
  selections: ModifierSelectionInput[];
  quantity: number;
  notes: string;
  line: CatalogPricedLine;
};

/** Qué pasaría con las notas si esta línea se suma a una existente. */
export type MergePreview = {
  noteNotice: { existing: string; result: string } | null;
  noteTooLong: boolean;
};

export type ModifierSelectorBodyProps = {
  product: SaleProductRef;
  status: SelectorStatus;
  modifiers: ReadonlyArray<SaleModifierView>;
  /** Con valor, el selector edita una línea: el botón dice **Actualizar línea**. */
  initial?: SelectorInitial | null;
  /** Nueva venta no genera comanda: sin campo de nota. */
  showNotes?: boolean;
  previewMerge?: (candidate: {
    modifiersKey: string;
    quantity: number;
    notes: string;
  }) => MergePreview;
  onConfirm: (result: SelectorConfirm) => void;
  onCancel: () => void;
  onRetry?: () => void;
};

/** «+ S/ 1.50», «− S/ 2.00»; en productos por peso, «+ S/ 4.00 / kg». Cero no muestra costo. */
export function formatOptionCost(cost: number, byWeight: boolean) {
  if (cost === 0) return null;
  const amount = formatPrice(Math.abs(cost));
  return `${cost < 0 ? "−" : "+"} ${amount}${byWeight ? " / kg" : ""}`;
}

/** Kilos escritos → número, o null si no son un peso válido (positivo, hasta 3 decimales). */
export function parseWeight(text: string): number | null {
  const normalized = text.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,3})?$/.test(normalized)) return null;
  const value = Number(normalized);
  return value > 0 ? value : null;
}

/** Dentro de un diálogo el título y la descripción son los de Radix; fuera (pruebas, Storybook) son texto plano. */
const InDialogContext = createContext(false);

const groupId = (prefix: string, modifierId: string) =>
  `${prefix}-group-${modifierId}`;

function Counter({
  label,
  value,
  min,
  max,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1" role="group" aria-label={label}>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={`Quitar uno de ${label}`}
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus aria-hidden="true" />
      </Button>
      <span
        className="min-w-8 text-center text-sm font-semibold tabular-nums"
        aria-live="polite"
      >
        {value}
      </span>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label={`Agregar uno de ${label}`}
        disabled={disabled || value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus aria-hidden="true" />
      </Button>
    </div>
  );
}

function CostLabel({ cost, byWeight }: { cost: number; byWeight: boolean }) {
  const text = formatOptionCost(cost, byWeight);
  if (!text) return null;
  return (
    <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
      {text}
    </span>
  );
}

const rowClass =
  "flex min-h-11 items-center gap-3 rounded-lg px-2 py-1 has-[:focus-visible]:bg-accent";

function ModifierGroup({
  prefix,
  modifier,
  chosen,
  error,
  byWeight,
  dispatch,
}: {
  prefix: string;
  modifier: SaleModifierView;
  chosen: Record<string, number>;
  error?: string;
  byWeight: boolean;
  dispatch: (action: SelectorAction) => void;
}) {
  const control = groupControl(modifier);
  const id = groupId(prefix, modifier.id);
  const errorId = `${id}-error`;
  const options = modifier.options.filter((option) => !option.implicit);
  const atMax =
    modifier.maxSelect !== null &&
    Object.keys(chosen).length >= modifier.maxSelect;

  const checkRow = (option: SaleOptionView, disabledAlways = false) => {
    const checked = (chosen[option.id] ?? 0) > 0;
    const disabled = disabledAlways || (!checked && atMax);
    const checkboxId = `${id}-${option.id}`;
    return (
      <li key={option.id} className={cn(rowClass, "justify-between")}>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Checkbox
            id={checkboxId}
            checked={checked}
            disabled={disabled}
            onCheckedChange={() =>
              dispatch({
                type: "toggle",
                modifierId: modifier.id,
                optionId: option.id,
              })
            }
            className="size-5"
          />
          <Label
            htmlFor={checkboxId}
            className={cn(
              "flex min-h-11 min-w-0 flex-1 cursor-pointer items-center break-words text-sm font-normal",
              disabled && "cursor-not-allowed text-muted-foreground",
            )}
          >
            {option.implicit ? modifier.name : option.name}
          </Label>
        </div>
        {!disabledAlways && disabled && atMax && !checked ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            {maxReachedMessage(modifier)}
          </span>
        ) : null}
        <CostLabel cost={option.cost} byWeight={byWeight} />
        {checked && !disabledAlways ? (
          <Counter
            label={option.implicit ? modifier.name : option.name}
            value={chosen[option.id]}
            min={1}
            max={MAX_OPTION_QUANTITY}
            onChange={(quantity) =>
              dispatch({
                type: "quantity",
                modifierId: modifier.id,
                optionId: option.id,
                quantity,
              })
            }
          />
        ) : null}
      </li>
    );
  };

  const implicit = modifier.options.find((option) => option.implicit);

  return (
    <fieldset
      id={id}
      tabIndex={-1}
      aria-describedby={error ? errorId : undefined}
      aria-invalid={error ? true : undefined}
      className="flex flex-col gap-1 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <legend className="mb-1 flex w-full flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-bold break-words">{modifier.name}</span>
        <span className="text-xs text-muted-foreground">
          {describeChoice(modifier)}
        </span>
      </legend>
      {control === "radio" ? (
        <RadioGroup
          aria-label={modifier.name}
          value={Object.keys(chosen)[0] ?? "__none__"}
          onValueChange={(value) =>
            dispatch({
              type: "choose",
              modifierId: modifier.id,
              optionId: value === "__none__" ? null : value,
            })
          }
          className="gap-0"
        >
          {modifier.minSelect === 0 ? (
            <div className={rowClass}>
              <RadioGroupItem value="__none__" id={`${id}-none`} />
              <Label
                htmlFor={`${id}-none`}
                className="flex min-h-11 flex-1 cursor-pointer items-center text-sm font-normal"
              >
                {NONE_OPTION_LABEL}
              </Label>
            </div>
          ) : null}
          {options.map((option) => (
            <div key={option.id} className={cn(rowClass, "justify-between")}>
              <RadioGroupItem value={option.id} id={`${id}-${option.id}`} />
              <Label
                htmlFor={`${id}-${option.id}`}
                className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center break-words text-sm font-normal"
              >
                {option.name}
              </Label>
              <CostLabel cost={option.cost} byWeight={byWeight} />
            </div>
          ))}
        </RadioGroup>
      ) : (
        <ul className="flex flex-col">
          {control === "checks"
            ? options.map((option) => checkRow(option))
            : implicit
              ? checkRow(implicit, control === "always")
              : null}
        </ul>
      )}
      {error ? (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

/**
 * Contenido del selector: grupos de modificadores, nota, cantidad y pie fijo.
 * Va dentro de `ModifierSelector` (diálogo en escritorio, hoja inferior en el
 * celular); se exporta aparte para probarlo y mostrarlo en Storybook.
 */
export function ModifierSelectorBody({
  product,
  status,
  modifiers,
  initial = null,
  showNotes = true,
  previewMerge,
  onConfirm,
  onCancel,
  onRetry,
}: ModifierSelectorBodyProps) {
  const prefix = useId();
  const inDialog = useContext(InDialogContext);
  const byWeight = product.unit === "kg";
  const editing = initial !== null;
  const [overrides, setOverrides] = useState<SelectorState | null>(null);
  const [quantity, setQuantity] = useState(initial?.quantity ?? 1);
  const [weightText, setWeightText] = useState(
    String(initial?.quantity ?? 1),
  );
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [weightError, setWeightError] = useState("");
  const scroller = useRef<HTMLDivElement>(null);

  const state = useMemo(
    () => overrides ?? initialSelectorState(modifiers, initial?.selections),
    [overrides, modifiers, initial],
  );
  const dispatch = (action: SelectorAction) => {
    setOverrides(selectorReducer(modifiers, state, action));
    setErrors({});
  };

  const weight = byWeight ? parseWeight(weightText) : null;
  const effectiveQuantity = byWeight ? (weight ?? 0) : quantity;
  const totals = selectorTotals(
    product.price,
    modifiers,
    state,
    effectiveQuantity,
  );
  const selections = useMemo(
    () => stateToSelections(modifiers, state),
    [modifiers, state],
  );
  const priced = useMemo(
    () => priceSelection(product, modifiers, selections),
    [product, modifiers, selections],
  );
  const missing = validateSelectorState(modifiers, state);
  const pricingError =
    !priced.success && Object.keys(missing).length === 0
      ? priced.message
      : "";
  const merge =
    priced.success && effectiveQuantity > 0 && previewMerge
      ? previewMerge({
          modifiersKey: priced.data.modifiersKey,
          quantity: effectiveQuantity,
          notes,
        })
      : null;

  // Al llegar las opciones se deja de mostrar un error de carga anterior.
  useEffect(() => {
    if (status === "ready") setErrors({});
  }, [status]);

  const title = `${product.name} · ${formatPrice(product.price)}${byWeight ? " / kg" : ""}`;
  const description =
    "Elige las opciones de la línea y pulsa el botón de abajo.";
  const header = (
    <div className="flex flex-col gap-1 border-b px-5 py-4 pr-12">
      {inDialog ? (
        <>
          <DialogTitle className="break-words text-lg font-bold">
            {title}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {description}
          </DialogDescription>
        </>
      ) : (
        <>
          <h2 className="break-words text-lg font-bold">{title}</h2>
          <p className="sr-only">{description}</p>
        </>
      )}
    </div>
  );

  if (status === "loading") {
    return (
      <>
        {header}
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col gap-3 px-5 py-4"
        >
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Cargando opciones…
          </p>
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-3/4" />
        </div>
        <div className="flex border-t px-5 py-4">
          <Button type="button" variant="outline" className="w-full" onClick={onCancel}>
            Cancelar
          </Button>
        </div>
      </>
    );
  }

  if (status === "error") {
    return (
      <>
        {header}
        <div className="flex flex-col gap-2 px-5 py-4" role="alert">
          <p className="text-sm">
            No se pudieron cargar las opciones de {product.name}
          </p>
          <p className="text-sm text-muted-foreground">
            Revisa la conexión y vuelve a intentar. El producto no se agrega
            sin sus opciones.
          </p>
        </div>
        <div className="flex gap-2 border-t px-5 py-4">
          <Button type="button" variant="outline" className="flex-1" onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="button" className="flex-1" onClick={onRetry}>
            Reintentar
          </Button>
        </div>
      </>
    );
  }

  const submit = () => {
    const nextErrors = validateSelectorState(modifiers, state);
    if (byWeight && weight === null) {
      setWeightError("Escribe los kilos, por ejemplo 0.500");
    } else {
      setWeightError("");
    }
    setErrors(nextErrors);
    const firstMissing = modifiers.find((modifier) => nextErrors[modifier.id]);
    if (firstMissing) {
      const group = scroller.current?.querySelector<HTMLElement>(
        `[id="${groupId(prefix, firstMissing.id)}"]`,
      );
      group?.focus();
      group?.scrollIntoView?.({ block: "nearest" });
      return;
    }
    if (byWeight && weight === null) return;
    if (!priced.success) return;
    if (merge?.noteTooLong) return;
    onConfirm({
      selections,
      quantity: effectiveQuantity,
      notes: notes.trim(),
      line: priced.data,
    });
  };

  const action = primaryActionLabel({
    editing,
    byWeight,
    quantity: effectiveQuantity,
    formattedTotal: formatPrice(totals.total),
  });

  return (
    <>
      {header}
      <div
        ref={scroller}
        className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4"
      >
        {modifiers.map((modifier) => (
          <ModifierGroup
            key={modifier.id}
            prefix={prefix}
            modifier={modifier}
            chosen={state[modifier.id] ?? {}}
            error={errors[modifier.id]}
            byWeight={byWeight}
            dispatch={dispatch}
          />
        ))}
        {showNotes ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${prefix}-notes`} className="font-bold">
              Nota para cocina o barra
            </Label>
            <Input
              id={`${prefix}-notes`}
              value={notes}
              maxLength={SALE_NOTE_MAX}
              placeholder="Sin cebolla, bien helada…"
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          {byWeight ? (
            <div className="flex w-full flex-col gap-1">
              <Label htmlFor={`${prefix}-kg`} className="font-bold">
                Kilos
              </Label>
              <Input
                id={`${prefix}-kg`}
                inputMode="decimal"
                value={weightText}
                aria-invalid={weightError ? true : undefined}
                aria-describedby={weightError ? `${prefix}-kg-error` : undefined}
                onChange={(event) => {
                  setWeightText(event.target.value);
                  setWeightError("");
                }}
              />
              {weightError ? (
                <p
                  id={`${prefix}-kg-error`}
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {weightError}
                </p>
              ) : null}
            </div>
          ) : (
            <>
              <span className="font-bold">Cantidad</span>
              <Counter
                label={product.name}
                value={quantity}
                min={1}
                max={999}
                onChange={setQuantity}
              />
            </>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-2 border-t bg-card px-5 py-4 pb-[max(16px,env(safe-area-inset-bottom))]">
        {merge?.noteTooLong ? (
          <p role="alert" className="text-sm text-destructive">
            La nota unida supera {SALE_NOTE_MAX} caracteres. Acórtala
          </p>
        ) : merge?.noteNotice ? (
          <p role="status" className="text-sm text-muted-foreground">
            Se sumará a la línea igual que ya tiene la nota «
            {merge.noteNotice.existing}». La nota quedará: «
            {merge.noteNotice.result}»
          </p>
        ) : null}
        {pricingError ? (
          <p role="alert" className="text-sm text-destructive">
            {pricingError}
          </p>
        ) : null}
        <Button
          type="button"
          size="lg"
          className="min-h-12 w-full"
          disabled={!!merge?.noteTooLong || !!pricingError}
          onClick={submit}
        >
          {action}
        </Button>
      </div>
    </>
  );
}

type ModifierSelectorProps = Omit<ModifierSelectorBodyProps, "product"> & {
  open: boolean;
  product: SaleProductRef | null;
};

/**
 * Selector de modificadores: hoja inferior en el celular y diálogo en escritorio.
 * El pie con la acción principal queda fijo aunque el cuerpo se desplace.
 */
export default function ModifierSelector({
  open,
  product,
  onCancel,
  ...body
}: ModifierSelectorProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent
        className={cn(
          "flex max-h-[92dvh] w-full flex-col gap-0 p-0 sm:max-w-lg",
          "max-sm:bottom-0 max-sm:top-auto max-sm:max-w-none max-sm:translate-y-0 max-sm:rounded-t-xl",
        )}
      >
        <InDialogContext.Provider value>
          {product ? (
            <ModifierSelectorBody
              key={`${product.id}-${body.initial ? "edit" : "add"}`}
              product={product}
              onCancel={onCancel}
              {...body}
            />
          ) : null}
        </InDialogContext.Provider>
      </DialogContent>
    </Dialog>
  );
}
