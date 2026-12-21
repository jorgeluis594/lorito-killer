"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Lock, Plus, TriangleAlert } from "lucide-react";
import ManagedBadge from "@/modifier/components/managed-badge";
import {
  describeChoiceSummary,
  describeCostSummary,
  describeOptionNames,
  type CatalogModifierDto,
} from "@/modifier/use-cases/describe-modifier";
import type { ProductModifiersState } from "@/product/components/form/use-product-modifiers";
import {
  appendModifiers,
  buildAssignedRows,
  duplicateNameFlags,
  moveAssignment,
  pickerCandidates,
  productNegativePriceRisk,
  removeModifier,
  type AssignedRow,
  type PickerCandidate,
  type RowFlags,
} from "@/product/use-cases/product-modifier-rows";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Checkbox } from "@/shared/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { Skeleton } from "@/shared/components/ui/skeleton";

export const NEGATIVE_PRICE_WARNING =
  "Con estos modificadores el precio podría quedar negativo y esa venta se rechazará";

const MODIFIERS_SETTINGS_HREF = "/dashboard/settings/modifiers";

function AssignedRowItem({
  row,
  integrationName,
  flag,
  canMoveUp,
  canMoveDown,
  onMove,
  onRemove,
}: {
  row: AssignedRow;
  integrationName: string | null;
  flag?: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove?: (direction: -1 | 1) => void;
  onRemove?: () => void;
}) {
  const { modifier, locked } = row;
  return (
    <li
      className={`grid gap-1 rounded-control border p-3 ${flag ? "border-destructive" : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <p className="flex items-center gap-2 break-words font-bold">
            {locked && (
              <Lock aria-label="Gestionado" className="h-4 w-4 shrink-0" />
            )}
            {modifier.name}
          </p>
          <p className="text-sm tabular-nums">
            {modifier.kind === "single"
              ? describeCostSummary(modifier)
              : describeOptionNames(modifier)}
          </p>
          <p className="text-xs text-muted-foreground">
            {describeChoiceSummary(modifier)}
          </p>
          {locked && (
            <ManagedBadge
              integrationName={integrationName}
              className="justify-self-start"
            />
          )}
          {!modifier.active && (
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Badge variant="outline">Inactivo</Badge>
              No se ofrece al vender mientras esté inactivo
            </p>
          )}
          {flag && (
            <p role="alert" className="text-sm font-medium text-destructive">
              {flag}
            </p>
          )}
        </div>
        {!locked && (
          <div className="flex shrink-0 flex-wrap justify-end gap-1">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-11"
              aria-label={`Subir ${modifier.name}`}
              disabled={!canMoveUp}
              onClick={() => onMove?.(-1)}
            >
              <ArrowUp aria-hidden="true" className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-11"
              aria-label={`Bajar ${modifier.name}`}
              disabled={!canMoveDown}
              onClick={() => onMove?.(1)}
            >
              <ArrowDown aria-hidden="true" className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              aria-label={`Quitar ${modifier.name}`}
              onClick={onRemove}
            >
              Quitar
            </Button>
          </div>
        )}
      </div>
    </li>
  );
}

/** Contenido del buscador: texto, candidatos y, si no hay, el camino a crearlos. */
export function ModifierPicker({
  candidates,
  selected,
  query,
  onQueryChange,
  onToggle,
  hasCatalogCandidates,
}: {
  candidates: PickerCandidate[];
  selected: string[];
  query: string;
  onQueryChange: (query: string) => void;
  onToggle: (id: string) => void;
  /** Hay modificadores disponibles aunque la búsqueda no encuentre ninguno. */
  hasCatalogCandidates: boolean;
}) {
  return (
    <div className="grid gap-3">
      {hasCatalogCandidates && (
        <Input
          type="search"
          aria-label="Buscar modificador"
          placeholder="Buscar modificador"
          autoComplete="off"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
      )}
      {!hasCatalogCandidates ? (
        <p className="text-sm">
          No hay modificadores disponibles. Créalos en{" "}
          <Link
            href={MODIFIERS_SETTINGS_HREF}
            className="font-semibold text-primary underline"
          >
            Configuración → Modificadores
          </Link>
        </p>
      ) : candidates.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No hay modificadores que coincidan con «{query.trim()}»
        </p>
      ) : (
        <ul className="grid max-h-80 gap-2 overflow-y-auto">
          {candidates.map(({ modifier, duplicateOf }) => {
            const inputId = `picker-${modifier.id}`;
            return (
              <li key={modifier.id}>
                <Label
                  htmlFor={inputId}
                  className={`flex min-h-11 items-start gap-3 rounded-control border p-3 font-normal ${duplicateOf ? "opacity-70" : "cursor-pointer"}`}
                >
                  <Checkbox
                    id={inputId}
                    className="mt-0.5"
                    disabled={Boolean(duplicateOf)}
                    checked={selected.includes(modifier.id)}
                    onCheckedChange={() => onToggle(modifier.id)}
                  />
                  <span className="grid gap-0.5">
                    <span className="font-bold">{modifier.name}</span>
                    <span className="text-sm tabular-nums">
                      {modifier.kind === "single"
                        ? describeCostSummary(modifier)
                        : describeOptionNames(modifier)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {describeChoiceSummary(modifier)}
                    </span>
                    {duplicateOf && (
                      <span className="text-sm font-medium text-destructive">
                        {duplicateOf}
                      </span>
                    )}
                  </span>
                </Label>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

type Props = {
  state: ProductModifiersState;
  /** Precio de venta del formulario, para el aviso de precio negativo. */
  price: number;
};

/** Sección «Modificadores» de la ficha de producto (producto, pack y servicio). */
export default function ProductModifiersField({ state, price }: Props) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  const rows = buildAssignedRows(state.ids, state.catalog);
  const flags: RowFlags = { ...duplicateNameFlags(rows), ...state.flags };
  const erpRows = rows.filter((row) => !row.locked);
  const risk = productNegativePriceRisk(price, rows);
  const available = pickerCandidates(state.catalog, state.ids);
  const candidates = pickerCandidates(state.catalog, state.ids, query);

  const closePicker = () => {
    setPickerOpen(false);
    setQuery("");
    setSelected([]);
  };

  return (
    <section aria-labelledby="product-modifiers-title" className="grid gap-3">
      <h3 id="product-modifiers-title" className="text-base font-bold">
        Modificadores
      </h3>

      {state.status === "loading" && (
        <div aria-busy="true" className="grid gap-2">
          <p className="text-sm text-muted-foreground">
            Cargando modificadores…
          </p>
          <Skeleton className="h-16 w-full rounded-control" />
        </div>
      )}

      {state.status === "error" && (
        <Alert variant="destructive">
          <AlertDescription className="grid gap-3">
            <span>No se pudieron cargar los modificadores</span>
            <Button
              type="button"
              variant="outline"
              className="justify-self-start"
              onClick={state.reload}
            >
              Reintentar
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {state.status === "ready" && (
        <>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Este producto se vende sin modificadores
            </p>
          ) : (
            <ul className="grid gap-2">
              {rows.map((row) => {
                const index = erpRows.findIndex(
                  (r) => r.modifier.id === row.modifier.id,
                );
                return (
                  <AssignedRowItem
                    key={row.modifier.id}
                    row={row}
                    integrationName={state.integrationName}
                    flag={flags[row.modifier.id]}
                    canMoveUp={index > 0}
                    canMoveDown={index >= 0 && index < erpRows.length - 1}
                    onMove={(direction) =>
                      state.setIds(
                        moveAssignment(
                          state.ids,
                          state.catalog,
                          row.modifier.id,
                          direction,
                        ),
                      )
                    }
                    onRemove={() =>
                      state.setIds(removeModifier(state.ids, row.modifier.id))
                    }
                  />
                );
              })}
            </ul>
          )}

          {risk && (
            <Alert role="status">
              <TriangleAlert aria-hidden="true" className="h-4 w-4" />
              <AlertDescription>{NEGATIVE_PRICE_WARNING}</AlertDescription>
            </Alert>
          )}

          <Button
            type="button"
            variant="outline"
            className="justify-self-start"
            onClick={() => setPickerOpen(true)}
          >
            <Plus aria-hidden="true" className="mr-2 h-4 w-4" />
            Agregar modificador
          </Button>

          <Dialog
            open={pickerOpen}
            onOpenChange={(open) => !open && closePicker()}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Agregar modificador</DialogTitle>
                <DialogDescription>
                  Marca los modificadores que se ofrecerán al vender este
                  producto.
                </DialogDescription>
              </DialogHeader>
              <ModifierPicker
                candidates={candidates}
                selected={selected}
                query={query}
                onQueryChange={setQuery}
                hasCatalogCandidates={available.length > 0}
                onToggle={(id) =>
                  setSelected((current) =>
                    current.includes(id)
                      ? current.filter((x) => x !== id)
                      : [...current, id],
                  )
                }
              />
              <DialogFooter>
                <Button type="button" variant="outline" onClick={closePicker}>
                  Cancelar
                </Button>
                <Button
                  type="button"
                  disabled={selected.length === 0}
                  onClick={() => {
                    state.setIds(appendModifiers(state.ids, selected));
                    closePicker();
                  }}
                >
                  {selected.length ? `Agregar ${selected.length}` : "Agregar"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </section>
  );
}

export type { CatalogModifierDto };
