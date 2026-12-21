"use client";

import { useState } from "react";
import Link from "next/link";
import { printOrderReceipt } from "@/printing/print-order-receipt";
import { Button } from "@/shared/components/ui/button";
import type { CollectibleOrderView } from "@/order/collection-schema";
import {
  CollectionScreen,
  type CollectionActions,
} from "./collection-screen";

type ScreenProps = Omit<
  React.ComponentProps<typeof CollectionScreen>,
  "actions" | "initialView"
>;

/**
 * Conecta la pantalla de cobro con la impresión real; las stories usan
 * `CollectionScreen` sola.
 *
 * Cobrar revalida rutas y el servidor vuelve a renderizar esta página: con el
 * pedido ya pagado dejaría de estar por cobrar y la pantalla del resultado
 * desaparecería. Por eso el pedido con el que se abre se fija al montar y las
 * lecturas posteriores del servidor no reemplazan lo que el cajero está viendo.
 */
export function CollectionScreenContainer({
  initialView,
  unavailable,
  actions,
  ...props
}: ScreenProps & {
  /** `null` si, al abrir, el pedido no estaba por cobrar. */
  initialView: CollectibleOrderView | null;
  unavailable: { message: string; backHref: string };
  actions: Omit<CollectionActions, "print">;
}) {
  const [opened] = useState(initialView);
  if (!opened)
    return (
      <main className="mx-auto flex max-w-lg flex-col gap-4 p-6">
        <h1 role="alert" className="text-xl font-bold">
          {unavailable.message || "Este pedido no está por cobrar"}
        </h1>
        <Button asChild variant="outline" className="self-start">
          <Link href={unavailable.backHref}>Volver a Pedidos por cobrar</Link>
        </Button>
      </main>
    );
  return (
    <CollectionScreen
      {...props}
      initialView={opened}
      actions={{ ...actions, print: printOrderReceipt }}
    />
  );
}
