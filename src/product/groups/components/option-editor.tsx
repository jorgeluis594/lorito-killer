"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import type {
  OptionBuffer,
  OptionIssue,
} from "@/product/groups/use-cases/option-buffer";

export const issueMessage = (issue: OptionIssue): string => {
  switch (issue.kind) {
    case "NAME_REQUIRED":
      return "Escribe el nombre de la opción";
    case "NAME_TOO_LONG":
      return "El nombre puede tener hasta 30 caracteres";
    case "NAME_DUPLICATE":
      return `Ya existe una opción «${issue.name}»`;
    case "VALUE_REQUIRED":
      return "Un valor guardado no puede quedar vacío";
    case "VALUE_TOO_LONG":
      return "Un valor puede tener hasta 30 caracteres";
    case "VALUE_DUPLICATE":
      return `El valor «${issue.text}» está repetido`;
    case "NO_VALUES":
      return "Agrega al menos un valor";
    case "TOO_MANY_VALUES":
      return `Una opción admite hasta ${issue.maximum} valores`;
    case "TOO_MANY_OPTIONS":
      return `Un producto admite hasta ${issue.maximum} opciones`;
    case "TOO_MANY_VARIANTS":
      return `Serían ${issue.projected} variantes; el máximo es ${issue.maximum}`;
  }
};

const newValueId = () => crypto.randomUUID();

type Props = {
  buffer: OptionBuffer;
  /** Valores que no se pueden quitar: id → motivo visible (null si es evidente). */
  lockedValues: ReadonlyMap<string, string | null>;
  issues: readonly OptionIssue[];
  /** Solo para una opción agregada a un producto guardado. */
  askExistingValue: boolean;
  onChange: (buffer: OptionBuffer) => void;
  onDone: () => void;
  onCancel: () => void;
};

/** Edita una opción: su nombre y sus valores. Nada llega al borrador hasta pulsar «Listo». */
export default function OptionEditor({
  buffer,
  lockedValues,
  issues,
  askExistingValue,
  onChange: emit,
  onDone,
  onCancel,
}: Props) {
  // Los avisos aparecen tras la primera edición, no al abrir una opción nueva.
  const [touched, setTouched] = useState(!buffer.isNew);
  const onChange = (next: OptionBuffer) => {
    setTouched(true);
    emit(next);
  };
  const focusId = useRef<string | null>(null);
  const inputs = useRef(new Map<string, HTMLInputElement>());

  useEffect(() => {
    if (focusId.current) inputs.current.get(focusId.current)?.focus();
    focusId.current = null;
  });

  const values = buffer.values;
  const typed = values.filter((value) => value.text.trim() !== "");
  const setValues = (next: typeof values) =>
    onChange({ ...buffer, values: next });

  const move = (index: number, to: number) => {
    const next = [...values];
    const [item] = next.splice(index, 1);
    next.splice(to, 0, item);
    focusId.current = item.id;
    setValues(next);
  };

  const addAfter = (index: number) => {
    const blank = values.findIndex(
      (value, i) => i > index && value.text.trim() === "",
    );
    if (blank !== -1) {
      inputs.current.get(values[blank].id)?.focus();
      return;
    }
    const created = { id: newValueId(), text: "" };
    const next = [...values];
    next.splice(index + 1, 0, created);
    focusId.current = created.id;
    setValues(next);
  };

  const issueFor = (valueId: string) =>
    issues.find((issue) => "valueId" in issue && issue.valueId === valueId);
  const general = touched
    ? issues.filter((issue) => !("valueId" in issue))
    : [];

  return (
    <div className="grid gap-4 rounded-container border bg-card p-4">
      <div className="grid gap-1">
        <Label htmlFor={`option-name-${buffer.optionId}`}>
          Nombre de la opción
        </Label>
        <Input
          id={`option-name-${buffer.optionId}`}
          autoComplete="off"
          placeholder="Color, Talla…"
          value={buffer.name}
          aria-invalid={
            touched && issues.some((issue) => issue.kind.startsWith("NAME"))
          }
          onChange={(event) =>
            onChange({ ...buffer, name: event.target.value })
          }
        />
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-[13px] font-bold">Valores</legend>
        <ul className="grid gap-2">
          {values.map((value, index) => {
            const issue = issueFor(value.id);
            return (
              <li key={value.id} className="grid gap-1">
                <div className="flex items-center gap-2">
                  <Input
                    ref={(element) => {
                      if (element) inputs.current.set(value.id, element);
                      else inputs.current.delete(value.id);
                    }}
                    autoComplete="off"
                    aria-label={`Valor ${index + 1}`}
                    placeholder="Rojo, 42…"
                    value={value.text}
                    aria-invalid={Boolean(issue)}
                    onChange={(event) =>
                      setValues(
                        values.map((candidate) =>
                          candidate.id === value.id
                            ? { ...candidate, text: event.target.value }
                            : candidate,
                        ),
                      )
                    }
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      // Enter agrega el siguiente valor y no guarda la ficha.
                      event.preventDefault();
                      if (value.text.trim() !== "") addAfter(index);
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-11 shrink-0"
                    aria-label={`Subir ${value.text || `valor ${index + 1}`}`}
                    disabled={index === 0}
                    onClick={() => move(index, index - 1)}
                  >
                    <ArrowUp aria-hidden="true" className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-11 shrink-0"
                    aria-label={`Bajar ${value.text || `valor ${index + 1}`}`}
                    disabled={index === values.length - 1}
                    onClick={() => move(index, index + 1)}
                  >
                    <ArrowDown aria-hidden="true" className="h-4 w-4" />
                  </Button>
                  {!lockedValues.has(value.id) && values.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-11 shrink-0"
                      aria-label={`Quitar ${value.text || `valor ${index + 1}`}`}
                      onClick={() =>
                        setValues(values.filter((v) => v.id !== value.id))
                      }
                    >
                      Quitar
                    </Button>
                  )}
                </div>
                {lockedValues.get(value.id) && (
                  <p className="text-sm text-muted-foreground">
                    {lockedValues.get(value.id)}
                  </p>
                )}
                {issue && (
                  <p
                    role="alert"
                    className="text-sm font-medium text-destructive"
                  >
                    {issueMessage(issue)}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        <Button
          type="button"
          variant="secondary"
          className="justify-self-start"
          onClick={() => addAfter(values.length - 1)}
        >
          Agregar valor
        </Button>
      </fieldset>
      {askExistingValue && typed.length > 0 && (
        <div className="grid gap-1">
          <Label htmlFor={`existing-value-${buffer.optionId}`}>
            Las variantes actuales serán
          </Label>
          <Select
            value={buffer.valueForExistingVariants ?? typed[0].id}
            onValueChange={(valueForExistingVariants) =>
              onChange({ ...buffer, valueForExistingVariants })
            }
          >
            <SelectTrigger id={`existing-value-${buffer.optionId}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {typed.map((value) => (
                <SelectItem key={value.id} value={value.id}>
                  {value.text.trim()}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            Conservan su stock, código y ventas. Las demás combinaciones son
            nuevas.
          </p>
        </div>
      )}
      {general.map((issue) => (
        <p
          key={issue.kind}
          role="alert"
          className="text-sm font-medium text-destructive"
        >
          {issueMessage(issue)}
        </p>
      ))}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="button" disabled={issues.length > 0} onClick={onDone}>
          Listo
        </Button>
      </div>
    </div>
  );
}
