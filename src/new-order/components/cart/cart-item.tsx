import { OrderItem } from "@/order/types";
import { cn, formatPrice } from "@/lib/utils";
import { Button } from "@/shared/components/ui/button";
import { SlidersHorizontal, Trash2 } from "lucide-react";
import { Badge } from "@/shared/components/ui/badge";
import SaleLineModifiers from "@/modifier/components/sale-line-modifiers";
import type { LineMark } from "@/new-order/store";
import KgQuantity from "@/new-order/components/cart/kg-quantity";
import { AddDiscountModal } from "@/new-order/components/cart/add-discount-modal";
import UnitQuantityComponent from "@/new-order/components/cart/unit-quantity";
import ProductThumbnail from "@/new-order/components/product-thumbnail";

interface CartItemProps {
  item: OrderItem;
  increaseQuantity: (orderItemId: string) => void;
  decreaseQuantity: (orderItemId: string) => void;
  removeOrderItem: (orderItemId: string) => void;
  /** Solo en productos con algo que elegir: abre el selector con lo elegido. */
  onEditOptions?: (item: OrderItem) => void;
  /** `LineRejected` o `PriceChanged` sobre esta línea. */
  mark?: LineMark;
}

export default function CartItem({
  item,
  increaseQuantity,
  decreaseQuantity,
  removeOrderItem,
  onEditOptions,
  mark,
}: CartItemProps) {
  const rejected = mark?.kind === "rejected";
  return (
    <div
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 border-b px-1 py-2 @xl:grid-cols-[minmax(0,1fr)_auto_auto_auto]",
        rejected && "rounded-lg border border-destructive bg-destructive/5",
      )}
      data-line-mark={mark?.kind}
    >
      <div className="flex min-w-0 items-center gap-2">
        <ProductThumbnail src={item.productPhotoUrl} className="size-10" />
        <div className="min-w-0">
          <p className="break-words font-semibold">{item.productName}</p>
          <p className="text-xs text-muted-foreground">
            {formatPrice(item.productPrice)} /{" "}
            {item.unitType === "kg" ? "kg" : "und"}
          </p>
          <SaleLineModifiers
            modifiers={item.modifiers}
            priceSource={item.priceSource}
            notes={item.notes}
            className="mt-1"
          />
          {mark?.kind === "repriced" && (
            <Badge variant="outline" className="mt-1 border-primary text-primary">
              Precio actualizado
            </Badge>
          )}
          {rejected && (
            <p role="alert" className="mt-1 text-sm text-destructive">
              {mark.message}
            </p>
          )}
          {item.discountAmount > 0 && (
            <p className="mt-1 text-sm text-muted-foreground">
              Descuento: −{formatPrice(item.discountAmount)}
            </p>
          )}
        </div>
      </div>
      <div className="col-start-1 row-start-2 w-fit @xl:col-start-2 @xl:row-start-1">
        {item.unitType === "kg" ? (
          <KgQuantity orderItem={item} />
        ) : (
          <UnitQuantityComponent
            item={item}
            onIncreaseIncreaseQuantity={() => increaseQuantity(item.id!)}
            onDecreaseIncreaseQuantity={() => decreaseQuantity(item.id!)}
          />
        )}
      </div>
      <p className="col-start-2 row-start-1 text-right font-semibold tabular-nums @xl:col-start-3">
        {formatPrice(item.total)}
      </p>
      <div className="flex justify-end @xl:col-start-4 @xl:row-start-1">
        {onEditOptions && (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label={`Editar opciones de ${item.productName}`}
            title="Editar opciones"
            onClick={() => onEditOptions(item)}
          >
            <SlidersHorizontal aria-hidden="true" />
          </Button>
        )}
        <AddDiscountModal orderItem={item} />
        <Button
          type="button"
          size="icon"
          variant="ghost_destructive"
          aria-label={`Quitar ${item.productName}`}
          onClick={() => removeOrderItem(item.id!)}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
