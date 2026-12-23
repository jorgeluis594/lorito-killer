"use client";

import { useRef, useState } from "react";
import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/shared/components/ui/toggle-group";
import ProductThumbnail from "@/new-order/components/product-thumbnail";
import { cn, formatPrice } from "@/lib/utils";
import type { ProductGroup, ProductVariant } from "@/product/groups/types";
import {
  findChosenVariant,
  selectableValues,
} from "@/product/groups/use-cases/selectable-values";

export type VariantSelectorBodyProps = {
  group: ProductGroup;
  variants: readonly ProductVariant[];
  /** Lo elegido de partida; las opciones con un solo valor vienen elegidas. */
  initialChosen?: Readonly<Record<string, string>>;
  /** Con modificadores por elegir, el botón dice **Continuar**. */
  continues?: (variant: ProductVariant) => boolean;
  /** Dentro de un diálogo el título es el de Radix; fuera (pruebas, Storybook) es texto plano. */
  inDialog?: boolean;
  onConfirm: (variant: ProductVariant) => void;
  onCancel: () => void;
};

export function VariantSelectorBody({
  group,
  variants,
  initialChosen,
  continues,
  inDialog = false,
  onConfirm,
}: VariantSelectorBodyProps) {
  const [chosen, setChosen] = useState<Record<string, string>>(() => {
    const offered = selectableValues(group.options, variants, {});
    return {
      ...Object.fromEntries(
        group.options
          .filter((option) => offered[option.id].length === 1)
          .map((option) => [option.id, offered[option.id][0]]),
      ),
      ...initialChosen,
    };
  });

  const offered = selectableValues(group.options, variants, {});
  const available = selectableValues(group.options, variants, chosen);
  const selected = findChosenVariant(group.options, variants, chosen);
  const missing = group.options.find((option) => !chosen[option.id]);
  const shown = selected ?? variants.find((variant) => !variant.hidden);

  const choose = (optionId: string, valueId: string) => {
    if (!valueId) return;
    const next = { ...chosen, [optionId]: valueId };
    // Lo elegido en otra opción que dejó de existir con este valor se suelta.
    const now = selectableValues(group.options, variants, next);
    for (const option of group.options) {
      if (option.id !== optionId && !now[option.id].includes(next[option.id])) {
        delete next[option.id];
      }
    }
    setChosen(next);
  };

  const description = "Elige las opciones y pulsa el botón de abajo.";
  const title = group.name;

  return (
    <>
      <div className="flex items-center gap-3 border-b px-5 py-4 pr-12">
        <ProductThumbnail
          src={shown?.photos?.[0]?.url}
          className="size-12 shrink-0"
        />
        {inDialog ? (
          <div className="min-w-0">
            <DialogTitle className="break-words text-lg font-bold">
              {title}
            </DialogTitle>
            <DialogDescription className="sr-only">
              {description}
            </DialogDescription>
          </div>
        ) : (
          <div className="min-w-0">
            <h2 className="break-words text-lg font-bold">{title}</h2>
            <p className="sr-only">{description}</p>
          </div>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-4">
        {group.options.map((option) => (
          <div key={option.id} className="flex flex-col gap-2">
            <span className="font-bold" id={`variant-option-${option.id}`}>
              {option.name}
            </span>
            <ToggleGroup
              type="single"
              variant="outline"
              size="lg"
              aria-labelledby={`variant-option-${option.id}`}
              className="flex-wrap justify-start"
              value={chosen[option.id] ?? ""}
              onValueChange={(value) => choose(option.id, value)}
            >
              {option.values
                // Un valor sin ninguna variante visible no se ofrece.
                .filter((value) => offered[option.id].includes(value.id))
                .map((value) => (
                  <ToggleGroupItem
                    key={value.id}
                    value={value.id}
                    className="min-w-11"
                    disabled={!available[option.id].includes(value.id)}
                  >
                    {value.name}
                  </ToggleGroupItem>
                ))}
            </ToggleGroup>
          </div>
        ))}
        <p
          className="min-h-6 text-sm text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          {selected ? (
            <>
              <span className="font-semibold tabular-nums text-foreground">
                {formatPrice(selected.price)}
              </span>
              {" · "}
              {selected.stock > 0 ? (
                `${selected.stock} und en stock`
              ) : (
                <span className="font-semibold text-destructive">
                  Sin stock
                </span>
              )}
            </>
          ) : null}
        </p>
      </div>
      <div className="flex flex-col gap-2 border-t bg-card px-5 py-4 pb-[max(16px,env(safe-area-inset-bottom))]">
        <Button
          type="button"
          size="lg"
          className="min-h-12 w-full"
          disabled={!selected}
          onClick={() => selected && onConfirm(selected)}
        >
          {selected
            ? continues?.(selected)
              ? "Continuar"
              : `Agregar · ${formatPrice(selected.price)}`
            : `Elige ${missing?.name.toLowerCase() ?? ""}`.trim()}
        </Button>
      </div>
    </>
  );
}

type VariantSelectorProps = Omit<VariantSelectorBodyProps, "inDialog"> & {
  open: boolean;
  /** Al cerrar: devuelve el foco (Radix solo lo hace con un disparador). */
  onCloseFocus?: (added: boolean) => void;
};

/** Selector de variante: hoja inferior en el celular y diálogo en escritorio. */
export default function VariantSelector({
  open,
  onConfirm,
  onCancel,
  onCloseFocus,
  ...body
}: VariantSelectorProps) {
  const confirmed = useRef(false);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent
        className={cn(
          "flex max-h-[92dvh] w-full flex-col gap-0 p-0 sm:max-w-lg",
          "max-sm:bottom-0 max-sm:top-auto max-sm:max-w-none max-sm:translate-y-0 max-sm:rounded-t-xl",
        )}
        onCloseAutoFocus={(event) => {
          // Radix solo devuelve el foco a un disparador; aquí lo decide quien abre.
          event.preventDefault();
          onCloseFocus?.(confirmed.current);
          confirmed.current = false;
        }}
      >
        <VariantSelectorBody
          key={body.group.id}
          inDialog
          onCancel={onCancel}
          onConfirm={(variant) => {
            confirmed.current = true;
            onConfirm(variant);
          }}
          {...body}
        />
      </DialogContent>
    </Dialog>
  );
}
