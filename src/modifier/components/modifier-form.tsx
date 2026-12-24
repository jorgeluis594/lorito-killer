import { ArrowDown, ArrowUp, Lock, Plus } from "lucide-react";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/shared/components/ui/radio-group";
import { Switch } from "@/shared/components/ui/switch";
import { managedPanelNotice } from "@/modifier/use-cases/describe-modifier";
import {
  changeKind,
  emptyOption,
  liveChoiceSummary,
  moveOption,
  type FormFieldErrors,
  type ModifierFormState,
} from "@/modifier/use-cases/modifier-form-state";
import { NAME_MAX } from "@/integration/limits";

type Props = {
  idPrefix?: string;
  state: ModifierFormState;
  onChange: (next: ModifierFormState) => void;
  errors?: FormFieldErrors;
  /** Modificador gestionado: todo deshabilitado y con aviso. */
  readOnly?: boolean;
  integrationName?: string | null;
  /** Avisa que las ventas anteriores no cambian (se cambió el tipo de uno existente). */
  kindChanged?: boolean;
};

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-sm font-medium text-destructive">
      {message}
    </p>
  );
}

/** Cuerpo del panel de modificador: campos, sin cabecera ni pie. */
export default function ModifierForm({
  idPrefix = "modifier",
  state,
  onChange,
  errors = {},
  readOnly = false,
  integrationName = null,
  kindChanged = false,
}: Props) {
  const set = (patch: Partial<ModifierFormState>) =>
    onChange({ ...state, ...patch });
  const id = (name: string) => `${idPrefix}-${name}`;
  const optionsErrorId = id("options-error");

  return (
    <div className="flex flex-col gap-5">
      {readOnly && (
        <Alert>
          <Lock aria-hidden="true" className="h-4 w-4" />
          <AlertDescription>
            {managedPanelNotice(integrationName)}
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-1">
        <Label htmlFor={id("name")}>Nombre</Label>
        <Input
          id={id("name")}
          autoComplete="off"
          maxLength={NAME_MAX}
          placeholder="Extra queso"
          value={state.name}
          disabled={readOnly}
          aria-invalid={Boolean(errors.name)}
          aria-describedby={errors.name ? id("name-error") : undefined}
          onChange={(event) => set({ name: event.target.value })}
        />
        <FieldError id={id("name-error")} message={errors.name} />
      </div>

      <fieldset className="grid gap-2" disabled={readOnly}>
        <legend className="mb-1 text-sm font-medium">Tipo</legend>
        <RadioGroup
          value={state.kind}
          onValueChange={(value) =>
            onChange(changeKind(state, value as ModifierFormState["kind"]))
          }
          disabled={readOnly}
          className="grid gap-2 sm:grid-cols-2"
        >
          <Label
            htmlFor={id("kind-single")}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control border p-3 font-normal has-[:checked]:border-primary has-[:checked]:bg-accent"
          >
            <RadioGroupItem
              id={id("kind-single")}
              value="single"
              className="mt-0.5"
            />
            <span>
              <span className="block font-semibold">Costo único</span>
              <span className="block text-xs text-muted-foreground">
                Se elige o no, como «Extra queso»
              </span>
            </span>
          </Label>
          <Label
            htmlFor={id("kind-options")}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-control border p-3 font-normal has-[:checked]:border-primary has-[:checked]:bg-accent"
          >
            <RadioGroupItem
              id={id("kind-options")}
              value="options"
              className="mt-0.5"
            />
            <span>
              <span className="block font-semibold">Con opciones</span>
              <span className="block text-xs text-muted-foreground">
                Se elige entre opciones, como «Punto de cocción»
              </span>
            </span>
          </Label>
        </RadioGroup>
      </fieldset>

      {kindChanged && (
        <p className="text-sm text-muted-foreground">
          Las ventas anteriores conservan lo que se eligió
        </p>
      )}

      {state.kind === "single" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-1">
            <Label htmlFor={id("cost")}>Costo · S/</Label>
            <Input
              id={id("cost")}
              inputMode="decimal"
              autoComplete="off"
              className="tabular-nums"
              value={state.cost}
              disabled={readOnly}
              aria-invalid={Boolean(errors.cost)}
              aria-describedby={errors.cost ? id("cost-error") : undefined}
              onChange={(event) => set({ cost: event.target.value })}
            />
            <FieldError id={id("cost-error")} message={errors.cost} />
          </div>
          <fieldset className="grid gap-2" disabled={readOnly}>
            <legend className="mb-1 text-sm font-medium">Elección</legend>
            <RadioGroup
              value={state.alwaysIncluded ? "always" : "optional"}
              onValueChange={(value) =>
                set({ alwaysIncluded: value === "always" })
              }
              disabled={readOnly}
              className="grid gap-2"
            >
              <Label
                htmlFor={id("choice-optional")}
                className="flex min-h-11 items-center gap-3 font-normal"
              >
                <RadioGroupItem id={id("choice-optional")} value="optional" />
                Opcional
              </Label>
              <Label
                htmlFor={id("choice-always")}
                className="flex min-h-11 items-center gap-3 font-normal"
              >
                <RadioGroupItem id={id("choice-always")} value="always" />
                Siempre incluido
              </Label>
            </RadioGroup>
            <p className="text-xs text-muted-foreground">
              «Siempre incluido»: toda venta del producto lo lleva y suma su
              costo.
            </p>
          </fieldset>
        </div>
      ) : (
        <div className="grid gap-4">
          <div className="grid gap-2">
            <p className="text-sm font-medium">Opciones</p>
            <ul className="grid gap-3">
              {state.options.map((option, index) => (
                <li
                  key={option.key}
                  className={`grid gap-2 rounded-control border p-3 ${option.active ? "" : "bg-muted/40"}`}
                >
                  <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
                    <div className="grid gap-1">
                      <Label htmlFor={id(`option-name-${option.key}`)}>
                        Nombre{" "}
                        <span className="sr-only">
                          de la opción {index + 1}
                        </span>
                      </Label>
                      <Input
                        id={id(`option-name-${option.key}`)}
                        autoComplete="off"
                        maxLength={NAME_MAX}
                        value={option.name}
                        disabled={readOnly}
                        onChange={(event) =>
                          set({
                            options: state.options.map((o) =>
                              o.key === option.key
                                ? { ...o, name: event.target.value }
                                : o,
                            ),
                          })
                        }
                      />
                    </div>
                    <div className="grid gap-1">
                      <Label htmlFor={id(`option-cost-${option.key}`)}>
                        Costo · S/{" "}
                        <span className="sr-only">
                          de la opción {index + 1}
                        </span>
                      </Label>
                      <Input
                        id={id(`option-cost-${option.key}`)}
                        inputMode="decimal"
                        autoComplete="off"
                        className="tabular-nums"
                        value={option.cost}
                        disabled={readOnly}
                        onChange={(event) =>
                          set({
                            options: state.options.map((o) =>
                              o.key === option.key
                                ? { ...o, cost: event.target.value }
                                : o,
                            ),
                          })
                        }
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!option.active && (
                      <span className="rounded-full border px-2 py-0.5 text-xs font-semibold">
                        Inactiva
                      </span>
                    )}
                    {!readOnly && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="size-11"
                          aria-label={`Subir ${option.name || `opción ${index + 1}`}`}
                          disabled={index === 0}
                          onClick={() =>
                            set({
                              options: moveOption(state.options, index, -1),
                            })
                          }
                        >
                          <ArrowUp aria-hidden="true" className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="size-11"
                          aria-label={`Bajar ${option.name || `opción ${index + 1}`}`}
                          disabled={index === state.options.length - 1}
                          onClick={() =>
                            set({
                              options: moveOption(state.options, index, 1),
                            })
                          }
                        >
                          <ArrowDown aria-hidden="true" className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          className="ml-auto"
                          onClick={() =>
                            set({
                              options: option.id
                                ? state.options.map((o) =>
                                    o.key === option.key
                                      ? { ...o, active: !o.active }
                                      : o,
                                  )
                                : state.options.filter(
                                    (o) => o.key !== option.key,
                                  ),
                            })
                          }
                        >
                          {option.active ? "Desactivar opción" : "Reactivar"}
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {!readOnly && (
              <Button
                type="button"
                variant="outline"
                className="justify-self-start"
                onClick={() =>
                  set({ options: [...state.options, emptyOption()] })
                }
              >
                <Plus aria-hidden="true" className="mr-2 h-4 w-4" />
                Agregar opción
              </Button>
            )}
            <FieldError id={optionsErrorId} message={errors.options} />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1">
              <Label htmlFor={id("min")}>Mínimo</Label>
              <Input
                id={id("min")}
                inputMode="numeric"
                autoComplete="off"
                className="tabular-nums"
                value={state.minSelect}
                disabled={readOnly}
                aria-invalid={Boolean(errors.minSelect)}
                aria-describedby={
                  errors.minSelect ? id("min-error") : id("min-help")
                }
                onChange={(event) => set({ minSelect: event.target.value })}
              />
              <p id={id("min-help")} className="text-xs text-muted-foreground">
                0 = opcional
              </p>
              <FieldError id={id("min-error")} message={errors.minSelect} />
            </div>
            <div className="grid gap-1">
              <Label htmlFor={id("max")}>Máximo</Label>
              <Input
                id={id("max")}
                inputMode="numeric"
                autoComplete="off"
                className="tabular-nums"
                value={state.maxSelect}
                disabled={readOnly}
                aria-invalid={Boolean(errors.maxSelect)}
                aria-describedby={
                  errors.maxSelect ? id("max-error") : id("max-help")
                }
                onChange={(event) => set({ maxSelect: event.target.value })}
              />
              <p id={id("max-help")} className="text-xs text-muted-foreground">
                Vacío = sin límite
              </p>
              <FieldError id={id("max-error")} message={errors.maxSelect} />
            </div>
          </div>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {liveChoiceSummary(state)}
          </p>
        </div>
      )}

      <div className="flex items-start justify-between gap-4 rounded-control border p-3">
        <div className="grid gap-1">
          <Label htmlFor={id("active")}>Activo</Label>
          <p className="text-xs text-muted-foreground">
            Si lo desactivas, sale del selector y del buscador de la ficha. Sus
            asignaciones se conservan.
          </p>
        </div>
        <Switch
          id={id("active")}
          checked={state.active}
          disabled={readOnly}
          onCheckedChange={(checked) => set({ active: checked })}
        />
      </div>
    </div>
  );
}
