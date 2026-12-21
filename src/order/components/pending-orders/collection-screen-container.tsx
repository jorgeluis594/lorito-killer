"use client";

import { printOrderReceipt } from "@/printing/print-order-receipt";
import {
  CollectionScreen,
  type CollectionActions,
} from "./collection-screen";

/** Conecta la pantalla de cobro con la impresión real; las stories usan `CollectionScreen` sola. */
export function CollectionScreenContainer({
  actions,
  ...props
}: Omit<React.ComponentProps<typeof CollectionScreen>, "actions"> & {
  actions: Omit<CollectionActions, "print">;
}) {
  return (
    <CollectionScreen
      {...props}
      actions={{ ...actions, print: printOrderReceipt }}
    />
  );
}
