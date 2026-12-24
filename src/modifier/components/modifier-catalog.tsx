"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { listCatalog } from "@/modifier/actions";
import ManagedBadge from "@/modifier/components/managed-badge";
import ModifierPanel from "@/modifier/components/modifier-panel";
import {
  describeChoiceSummary,
  describeCostSummary,
  describeOptionNames,
  describeProductCount,
  filterCatalog,
  type CatalogFilters,
  type CatalogModifierDto,
} from "@/modifier/use-cases/describe-modifier";
import { Badge } from "@/shared/components/ui/badge";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import { Skeleton } from "@/shared/components/ui/skeleton";
import { useToast } from "@/shared/components/ui/use-toast";

/** Filas que se muestran antes de **Cargar más**. */
export const CATALOG_PAGE_SIZE = 20;

type Props = {
  modifiers: CatalogModifierDto[];
  integrationName: string | null;
  /** No se pudo leer el catálogo: nunca se muestra como lista vacía. */
  loadError?: boolean;
  loading?: boolean;
  initialFilters?: Partial<CatalogFilters>;
  pageSize?: number;
  onRetry?: () => void;
};

export function CatalogRow({
  modifier,
  integrationName,
  onOpen,
}: {
  modifier: CatalogModifierDto;
  integrationName: string | null;
  onOpen?: (modifier: CatalogModifierDto) => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen?.(modifier)}
        className="grid min-h-11 w-full gap-1 rounded-container border bg-card p-4 text-left transition-colors hover:bg-accent focus-visible:outline-none"
      >
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0 break-words font-bold">{modifier.name}</span>
          <Badge
            variant={modifier.active ? "secondary" : "outline"}
            className="shrink-0"
          >
            {modifier.active ? "Activo" : "Inactivo"}
          </Badge>
        </span>
        <span className="text-sm tabular-nums">
          {describeCostSummary(modifier)}
        </span>
        {modifier.kind === "options" && (
          <span className="text-xs text-muted-foreground">
            {describeOptionNames(modifier)}
          </span>
        )}
        <span className="text-sm text-muted-foreground">
          {describeChoiceSummary(modifier)}
        </span>
        <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>{describeProductCount(modifier.productCount)}</span>
          {modifier.managed && (
            <ManagedBadge integrationName={integrationName} />
          )}
        </span>
      </button>
    </li>
  );
}

const STATUS_LABELS = {
  active: "Activos",
  inactive: "Inactivos",
  all: "Todos",
};
const ORIGIN_LABELS = {
  all: "Todos",
  erp: "Del ERP",
  integration: "De la integración",
};

export default function ModifierCatalog({
  modifiers: initialModifiers,
  integrationName,
  loadError = false,
  loading = false,
  initialFilters,
  pageSize = CATALOG_PAGE_SIZE,
  onRetry,
}: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const [modifiers, setModifiers] = useState(initialModifiers);
  const [filters, setFilters] = useState<CatalogFilters>({
    query: "",
    status: "active",
    origin: "all",
    ...initialFilters,
  });
  const [visible, setVisible] = useState(pageSize);
  const [panel, setPanel] = useState<
    { mode: "new" } | { mode: "edit"; modifier: CatalogModifierDto } | null
  >(null);

  const hasManaged = modifiers.some((modifier) => modifier.managed);
  const filtered = filterCatalog(modifiers, filters);
  const shown = filtered.slice(0, visible);
  const patchFilters = (patch: Partial<CatalogFilters>) => {
    setFilters((current) => ({ ...current, ...patch }));
    setVisible(pageSize);
  };

  const reloadCatalog = async () => {
    const result = await listCatalog();
    if (!result.success) return null;
    setModifiers(result.data.modifiers);
    return result.data.modifiers;
  };

  const handleSaved = (saved: CatalogModifierDto) => {
    setModifiers((current) =>
      current.some((modifier) => modifier.id === saved.id)
        ? current.map((modifier) =>
            modifier.id === saved.id ? saved : modifier,
          )
        : [...current, saved],
    );
    setPanel(null);
    toast({ description: "Modificador guardado" });
    router.refresh();
  };

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-medium">Modificadores</h3>
          <p className="text-sm text-muted-foreground">
            Opciones y extras que se eligen al vender un producto
          </p>
        </div>
        <Button type="button" onClick={() => setPanel({ mode: "new" })}>
          <Plus aria-hidden="true" className="mr-2 h-4 w-4" />
          Nuevo modificador
        </Button>
      </div>

      {loadError ? (
        <div role="alert" className="grid gap-3 rounded-container border p-4">
          <p className="font-medium">
            No se pudo cargar el catálogo de modificadores
          </p>
          <Button
            type="button"
            variant="outline"
            className="justify-self-start"
            onClick={onRetry ?? (() => router.refresh())}
          >
            Reintentar
          </Button>
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
            <Input
              type="search"
              aria-label="Buscar por nombre"
              placeholder="Buscar por nombre"
              autoComplete="off"
              value={filters.query}
              onChange={(event) => patchFilters({ query: event.target.value })}
            />
            <Select
              value={filters.status}
              onValueChange={(value) =>
                patchFilters({ status: value as CatalogFilters["status"] })
              }
            >
              <SelectTrigger aria-label="Estado" className="sm:w-40">
                <SelectValue placeholder={STATUS_LABELS[filters.status]} />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(STATUS_LABELS).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {hasManaged && (
              <Select
                value={filters.origin}
                onValueChange={(value) =>
                  patchFilters({ origin: value as CatalogFilters["origin"] })
                }
              >
                <SelectTrigger aria-label="Origen" className="sm:w-48">
                  <SelectValue placeholder={ORIGIN_LABELS[filters.origin]} />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(ORIGIN_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          {loading ? (
            <ul
              className="grid gap-3"
              aria-busy="true"
              aria-label="Cargando modificadores"
            >
              {[0, 1, 2].map((row) => (
                <li key={row}>
                  <Skeleton className="h-28 w-full rounded-container" />
                </li>
              ))}
            </ul>
          ) : modifiers.length === 0 ? (
            <div className="grid gap-3 rounded-container border border-dashed p-6 text-center">
              <p>
                Aún no hay modificadores. Crea el primero para ofrecer extras u
                opciones al vender
              </p>
              <Button
                type="button"
                className="justify-self-center"
                onClick={() => setPanel({ mode: "new" })}
              >
                Nuevo modificador
              </Button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="grid gap-3 rounded-container border border-dashed p-6 text-center">
              <p>
                {filters.query.trim()
                  ? `No hay modificadores que coincidan con «${filters.query.trim()}»`
                  : "No hay modificadores que coincidan con el filtro"}
              </p>
              <Button
                type="button"
                variant="outline"
                className="justify-self-center"
                onClick={() =>
                  patchFilters({ query: "", status: "active", origin: "all" })
                }
              >
                Limpiar filtros
              </Button>
            </div>
          ) : (
            <>
              <ul className="grid gap-3">
                {shown.map((modifier) => (
                  <CatalogRow
                    key={modifier.id}
                    modifier={modifier}
                    integrationName={integrationName}
                    onOpen={(row) => setPanel({ mode: "edit", modifier: row })}
                  />
                ))}
              </ul>
              {filtered.length > shown.length && (
                <Button
                  type="button"
                  variant="outline"
                  className="justify-self-center"
                  onClick={() => setVisible((count) => count + pageSize)}
                >
                  Cargar más
                </Button>
              )}
            </>
          )}
        </>
      )}

      {panel && (
        <ModifierPanel
          key={panel.mode === "new" ? "new" : panel.modifier.id}
          open
          modifier={panel.mode === "new" ? null : panel.modifier}
          integrationName={integrationName}
          onClose={() => setPanel(null)}
          onSaved={handleSaved}
          reload={async (id) => {
            const rows = await reloadCatalog();
            return rows?.find((modifier) => modifier.id === id) ?? null;
          }}
        />
      )}
    </div>
  );
}
