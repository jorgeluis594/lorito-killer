"use client";

import { useState } from "react";
import { Button } from "@/shared/components/ui/button";
import { Label } from "@/shared/components/ui/label";
import { Modal } from "@/shared/components/ui/modal";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import type { KitchenOption } from "@/kitchen/types";

type Props = {
  isOpen: boolean;
  /** Para el id del campo: un producto o un grupo. */
  id: string;
  kitchens: KitchenOption[];
  loading: boolean;
  onClose: () => void;
  /** `null` deja el producto sin cocina. */
  onConfirm: (kitchenId: string | null) => void;
};

/** El contenido se monta solo con el diálogo abierto: cada vez empieza en «Sin cocina». */
function KitchenChoice({
  id,
  kitchens,
  loading,
  onClose,
  onConfirm,
}: Omit<Props, "isOpen">) {
  const [selected, setSelected] = useState("UNASSIGNED");
  return (
    <div className="flex flex-col gap-4 pt-2">
      <div className="flex flex-col gap-2">
        <Label htmlFor={`kitchen-${id}`}>Kitchen</Label>
        <Select value={selected} onValueChange={setSelected}>
          <SelectTrigger id={`kitchen-${id}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="UNASSIGNED">Sin cocina</SelectItem>
              {kitchens.map((kitchen) => (
                <SelectItem key={kitchen.id} value={kitchen.id}>
                  {kitchen.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <div className="flex justify-end gap-2">
        <Button disabled={loading} variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button
          disabled={loading}
          onClick={() => onConfirm(selected === "UNASSIGNED" ? null : selected)}
        >
          Desocultar
        </Button>
      </div>
    </div>
  );
}

/** Pide un destino de preparación activo al desocultar cuando el anterior ya no lo está. */
export function UnhideKitchenModal({ isOpen, ...choice }: Props) {
  return (
    <Modal
      title="Destino de preparación"
      description="Elige una Kitchen activa o deja el producto sin Kitchen."
      isOpen={isOpen}
      onClose={choice.onClose}
    >
      <KitchenChoice {...choice} />
    </Modal>
  );
}
