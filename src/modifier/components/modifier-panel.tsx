"use client";

import { useRef, useState } from "react";
import { ReloadIcon } from "@radix-ui/react-icons";
import { saveModifier, type SaveModifierResult } from "@/modifier/actions";
import ManagedBadge from "@/modifier/components/managed-badge";
import ModifierForm from "@/modifier/components/modifier-form";
import {
  emptyFormState,
  isFormDirty,
  toFormState,
  toSaveInput,
  type FormFieldErrors,
  type ModifierFormState,
} from "@/modifier/use-cases/modifier-form-state";
import type { CatalogModifierDto } from "@/modifier/use-cases/describe-modifier";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Button } from "@/shared/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/shared/components/ui/sheet";

/** Sin respuesta tras este tiempo no sabemos si se guardó. */
export const SAVE_TIMEOUT_MS = 20_000;

const NO_CONNECTION =
  "No se pudo guardar. Revisa la conexión y vuelve a intentar";
const NO_ANSWER =
  "No sabemos si se guardó. Recarga el catálogo antes de repetir";

type Problem = {
  message: string;
  kind: "error" | "conflict" | "unknown";
};

type Props = {
  /** `null` = nuevo modificador. */
  modifier: CatalogModifierDto | null;
  integrationName: string | null;
  open: boolean;
  onClose: () => void;
  onSaved: (modifier: CatalogModifierDto) => void;
  /** Lee de nuevo el modificador (o `null` si ya no existe) para reabrirlo al día. */
  reload: (id: string) => Promise<CatalogModifierDto | null>;
};

/** Pie del panel: en modo lectura solo **Cerrar**. */
export function ModifierPanelFooter({
  readOnly,
  isNew,
  saving,
  onCancel,
  onSubmit,
}: {
  readOnly: boolean;
  isNew: boolean;
  saving: boolean;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  return (
    <>
      {readOnly ? (
        <Button type="button" variant="outline" onClick={onCancel}>
          Cerrar
        </Button>
      ) : (
        <>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancelar
          </Button>
          <Button
            type="button"
            className="min-w-44"
            disabled={saving}
            onClick={onSubmit}
          >
            {saving && (
              <ReloadIcon
                aria-hidden="true"
                className="mr-2 h-4 w-4 animate-spin"
              />
            )}
            {isNew ? "Crear modificador" : "Guardar cambios"}
          </Button>
        </>
      )}
    </>
  );
}

/**
 * Panel lateral para crear o editar un modificador. Un modificador gestionado
 * se abre en modo lectura. Montar con `key` distinta por modificador.
 */
export default function ModifierPanel({
  modifier,
  integrationName,
  open,
  onClose,
  onSaved,
  reload,
}: Props) {
  const [base, setBase] = useState(modifier);
  const initial = useRef<ModifierFormState>(
    base ? toFormState(base) : emptyFormState(),
  );
  const [form, setForm] = useState<ModifierFormState>(initial.current);
  const [errors, setErrors] = useState<FormFieldErrors>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState<"discard" | "reload" | null>(null);

  const readOnly = Boolean(base?.managed);
  const dirty = isFormDirty(initial.current, form);
  const kindChanged = Boolean(base) && base!.kind !== form.kind;

  const requestClose = () => {
    if (!readOnly && dirty) setConfirm("discard");
    else onClose();
  };

  const submit = async () => {
    if (saving) return;
    const { input, errors: clientErrors } = toSaveInput(
      form,
      base ? { id: base.id, updatedAt: base.updatedAt } : undefined,
    );
    setProblem(null);
    setErrors(clientErrors);
    if (Object.keys(clientErrors).length) return;

    setSaving(true);
    try {
      const result = await Promise.race<SaveModifierResult | "timeout">([
        saveModifier(input),
        new Promise<"timeout">((resolve) =>
          setTimeout(() => resolve("timeout"), SAVE_TIMEOUT_MS),
        ),
      ]);
      if (result === "timeout") {
        setProblem({ message: NO_ANSWER, kind: "unknown" });
      } else if (result.success) {
        onSaved(result.data);
      } else if (result.type === "ModifierChanged") {
        setProblem({ message: result.message, kind: "conflict" });
      } else if (
        "field" in result &&
        result.field &&
        result.field !== undefined
      ) {
        setErrors({ [result.field]: result.message });
      } else {
        setProblem({ message: result.message, kind: "error" });
      }
    } catch {
      setProblem({ message: NO_CONNECTION, kind: "error" });
    } finally {
      setSaving(false);
    }
  };

  const applyReload = async () => {
    setConfirm(null);
    const fresh = base ? await reload(base.id) : null;
    if (!fresh) {
      onClose();
      return;
    }
    initial.current = toFormState(fresh);
    setBase(fresh);
    setForm(initial.current);
    setErrors({});
    setProblem(null);
  };

  const requestReload = () => {
    if (dirty) setConfirm("reload");
    else void applyReload();
  };

  return (
    <>
      <Sheet open={open} onOpenChange={(next) => !next && requestClose()}>
        <SheetContent className="flex h-dvh w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl [&>button]:flex [&>button]:size-11 [&>button]:items-center [&>button]:justify-center">
          <SheetHeader className="shrink-0 border-b bg-card px-6 py-4 pr-16 text-left sm:px-8 sm:pr-20">
            <SheetTitle className="text-2xl font-bold tracking-tight">
              {base
                ? readOnly
                  ? base.name
                  : "Editar modificador"
                : "Nuevo modificador"}
            </SheetTitle>
            <SheetDescription>
              {readOnly ? (
                <ManagedBadge integrationName={integrationName} />
              ) : base ? (
                "Cambia el costo, las opciones o si se ofrece al vender."
              ) : (
                "Define un extra o una lista de opciones para elegir al vender."
              )}
            </SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5 sm:px-8">
            <div className="flex flex-col gap-5">
              {problem && (
                <Alert variant="destructive">
                  <AlertDescription className="grid gap-3">
                    <span>{problem.message}</span>
                    {problem.kind !== "error" && (
                      <Button
                        type="button"
                        variant="outline"
                        className="justify-self-start"
                        onClick={requestReload}
                      >
                        Recargar
                      </Button>
                    )}
                  </AlertDescription>
                </Alert>
              )}
              <ModifierForm
                state={form}
                onChange={setForm}
                errors={errors}
                readOnly={readOnly}
                integrationName={integrationName}
                kindChanged={kindChanged}
              />
            </div>
          </div>
          <SheetFooter className="shrink-0 flex-row items-center justify-end gap-3 border-t bg-card px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-8 sm:space-x-0">
            <ModifierPanelFooter
              readOnly={readOnly}
              isNew={!base}
              saving={saving}
              onCancel={requestClose}
              onSubmit={submit}
            />
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(next) => !next && setConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "reload"
                ? "¿Recargar el modificador?"
                : "¿Descartar los cambios?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "reload"
                ? "Perderás lo que escribiste y verás la versión actual."
                : "Lo que escribiste no se guardará."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {confirm === "reload" ? "Seguir editando" : "Seguir editando"}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                confirm === "reload" ? void applyReload() : onClose()
              }
            >
              {confirm === "reload" ? "Recargar" : "Descartar cambios"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
