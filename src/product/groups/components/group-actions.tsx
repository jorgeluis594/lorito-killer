"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Edit, Eye, EyeOff, MoreHorizontal, Split, Trash } from "lucide-react";
import { AlertModal } from "@/shared/components/modal/alert-modal";
import { Button } from "@/shared/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/shared/components/ui/dropdown-menu";
import { Modal } from "@/shared/components/ui/modal";
import { useToast } from "@/shared/components/ui/use-toast";
import { useProductFormStore } from "@/product/components/form/product-form-store-provider";
import { UnhideKitchenModal } from "@/product/components/data-table/unhide-kitchen-modal";
import { getKitchenOptions } from "@/kitchen/actions";
import type { KitchenOption } from "@/kitchen/types";
import type { ErrorResponse } from "@/lib/types";
import {
  deleteProductGroupAction,
  getProductGroupAction,
  setProductGroupHiddenAction,
  ungroupProductsAction,
} from "@/product/groups/actions";
import type { ProductGroup, ProductVariant } from "@/product/groups/types";
import { summarizeVariants } from "@/product/groups/use-cases/group-summary";

type Props = {
  group: ProductGroup;
  variants: readonly ProductVariant[];
};

/** Por qué no se pudo ocultar o eliminar el producto, con la salida que se ofrece. */
type Refusal = {
  title: string;
  message: string;
  rows: string[];
  offerHide: boolean;
};

/** Acciones de la fila de un producto con variantes: Editar, Ocultar o Desocultar, Separar variantes y Eliminar. */
export function GroupActions({ group, variants }: Props) {
  const [loading, setLoading] = useState(false);
  const [confirm, setConfirm] = useState<"ungroup" | "delete" | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [kitchens, setKitchens] = useState<KitchenOption[] | null>(null);
  const setGroup = useProductFormStore((store) => store.setGroup);
  const router = useRouter();
  const { toast } = useToast();
  const hidden = summarizeVariants(variants).hidden;

  const fail = (title: string, res: ErrorResponse, offerHide = false) => {
    if (res.rows?.length) {
      setRefusal({
        title,
        message: res.message,
        rows: res.rows.map((row) => row.message),
        offerHide,
      });
      return;
    }
    toast({ title: "Error", variant: "destructive", description: res.message });
  };

  const edit = async () => {
    const res = await getProductGroupAction(group.id);
    if (res.success) setGroup(res.data);
    else
      toast({
        title: "Error",
        variant: "destructive",
        description: res.message,
      });
  };

  const setHidden = async (nextHidden: boolean, kitchenId?: string | null) => {
    setLoading(true);
    const res = await setProductGroupHiddenAction(
      group.id,
      nextHidden,
      kitchenId,
    );
    setLoading(false);
    if (res.success) {
      setKitchens(null);
      setRefusal(null);
      toast({
        title: nextHidden ? "Producto ocultado" : "Producto desocultado",
      });
      router.refresh();
      return;
    }
    if (res.type === "KitchenConfigurationRequired" && !nextHidden) {
      const options = await getKitchenOptions();
      if (options.success) return setKitchens(options.data);
    }
    fail("No se puede ocultar el producto", res);
  };

  const ungroup = async () => {
    setLoading(true);
    const res = await ungroupProductsAction(group.id);
    setLoading(false);
    setConfirm(null);
    if (!res.success) return fail("No se pueden separar las variantes", res);
    toast({ title: "Variantes separadas" });
    router.refresh();
  };

  const remove = async () => {
    setLoading(true);
    const res = await deleteProductGroupAction(group.id);
    setLoading(false);
    setConfirm(null);
    if (!res.success)
      return fail("No se puede eliminar el producto", res, true);
    toast({ title: "Producto eliminado" });
    router.refresh();
  };

  return (
    <>
      <AlertModal
        isOpen={confirm === "delete"}
        onClose={() => setConfirm(null)}
        onConfirm={remove}
        loading={loading}
      >
        Se eliminarán «{group.name}» y sus {variants.length} variantes.
      </AlertModal>
      <Modal
        title="Separar variantes"
        description={`Las ${variants.length} variantes de «${group.name}» vuelven a ser productos sueltos con su nombre completo, stock, código y ventas.`}
        isOpen={confirm === "ungroup"}
        onClose={() => setConfirm(null)}
      >
        <div className="flex justify-end gap-2 pt-4">
          <Button
            disabled={loading}
            variant="outline"
            onClick={() => setConfirm(null)}
          >
            Cancelar
          </Button>
          <Button disabled={loading} onClick={ungroup}>
            Separar variantes
          </Button>
        </div>
      </Modal>
      <Modal
        title={refusal?.title ?? ""}
        description="No se cambió nada. Esto lo impide:"
        isOpen={refusal !== null}
        onClose={() => setRefusal(null)}
      >
        <ul className="grid gap-1 pl-5 text-sm list-disc">
          {refusal?.rows.map((row) => <li key={row}>{row}</li>)}
        </ul>
        <div className="flex justify-end gap-2 pt-4">
          <Button variant="outline" onClick={() => setRefusal(null)}>
            Cerrar
          </Button>
          {!hidden && refusal?.offerHide && (
            <Button disabled={loading} onClick={() => setHidden(true)}>
              Ocultar el producto
            </Button>
          )}
        </div>
      </Modal>
      <UnhideKitchenModal
        isOpen={kitchens !== null}
        id={group.id}
        kitchens={kitchens ?? []}
        loading={loading}
        onClose={() => setKitchens(null)}
        onConfirm={(kitchenId) => setHidden(false, kitchenId)}
      />
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon">
            <span className="sr-only">Abrir menu de {group.name}</span>
            <MoreHorizontal className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Acciones</DropdownMenuLabel>
          <DropdownMenuItem onClick={edit}>
            <Edit className="mr-2 h-4 w-4" /> Editar
          </DropdownMenuItem>
          {hidden ? (
            <DropdownMenuItem onClick={() => setHidden(false)}>
              <Eye className="mr-2 h-4 w-4" /> Desocultar
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onClick={() => setHidden(true)}>
              <EyeOff className="mr-2 h-4 w-4" /> Ocultar
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => setConfirm("ungroup")}>
            <Split className="mr-2 h-4 w-4" /> Separar variantes
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setConfirm("delete")}>
            <Trash className="mr-2 h-4 w-4" /> Eliminar
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
