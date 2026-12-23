"use client";
import { CellAction } from "./cell-action";
import { Product, SingleProductType } from "@/product/types";
import { formatPrice } from "@/lib/utils";
import { UNIT_TYPE_MAPPER } from "@/product/constants";
import { TableColumn } from "@/shared/components/ui/data-table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/shared/components/ui/tooltip";
import { Badge } from "@/shared/components/ui/badge";
import type { CatalogEntry } from "@/product/groups/types";
import { GroupActions } from "@/product/groups/components/group-actions";
import { summarizeVariants } from "@/product/groups/use-cases/group-summary";

const HiddenProductNameCell = ({
  product,
  detail,
}: {
  product: Pick<Product, "name" | "hidden">;
  detail?: string;
}) => {
  if (!product.hidden) {
    return (
      <div className="flex flex-col">
        <span>{product.name}</span>
        {detail ? (
          <span className="text-xs font-normal text-muted-foreground">
            {detail}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground">
              {product.name}
              {detail ? ` · ${detail}` : ""}
            </span>
            <Badge variant="secondary" className="text-xs">
              Oculto
            </Badge>
          </div>
        </TooltipTrigger>
        <TooltipContent>
          <p>Este producto no es visible en el punto de venta</p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
};

/** «Desde S/ 189.00» si los precios difieren; el precio solo si todos son iguales. */
const FromPrice = ({ min, max }: { min: number; max: number }) =>
  min === max ? formatPrice(min) : `Desde ${formatPrice(min)}`;

const groupVariantsLabel = (count: number) =>
  count === 1 ? "1 variante" : `${count} variantes`;

const mutedClass = (hidden?: boolean) =>
  hidden ? "text-muted-foreground" : "";

export const columns: TableColumn<CatalogEntry>[] = [
  {
    id: "name",
    header: "Producto",
    cell: (entry) =>
      entry.kind === "group" ? (
        <HiddenProductNameCell
          product={{
            name: entry.group.name,
            hidden: summarizeVariants(entry.variants).hidden,
          }}
          detail={groupVariantsLabel(entry.variants.length)}
        />
      ) : (
        <HiddenProductNameCell product={entry.product} />
      ),
    mobile: "title",
  },
  {
    id: "category",
    header: "Categorías",
    cell: (entry) => {
      const product =
        entry.kind === "group" ? entry.variants[0] : entry.product;
      const hidden =
        entry.kind === "group"
          ? summarizeVariants(entry.variants).hidden
          : entry.product.hidden;
      return (
        <span className={mutedClass(hidden)}>
          {product?.categories.map((category) => category.name).join(", ") ||
            "---"}
        </span>
      );
    },
    mobile: "description",
  },
  {
    id: "status",
    header: "Stock",
    align: "right",
    cell: (entry) => {
      if (entry.kind === "group") {
        const { stock, outOfStock, count } = summarizeVariants(entry.variants);
        const unit = UNIT_TYPE_MAPPER[entry.variants[0].unitType];
        return (
          <div className="flex flex-col items-end gap-1">
            <Badge variant={outOfStock === count ? "destructive" : "outline"}>
              {outOfStock === count ? "Sin stock" : `${stock} ${unit}`}
            </Badge>
            {outOfStock > 0 && outOfStock < count ? (
              <span className="text-xs text-muted-foreground">
                {outOfStock} sin stock
              </span>
            ) : null}
          </div>
        );
      }
      const product = entry.product;
      return product.type === SingleProductType ? (
        <Badge variant={product.stock <= 0 ? "destructive" : "outline"}>
          {product.stock <= 0
            ? "Sin stock"
            : `${product.stock} ${UNIT_TYPE_MAPPER[product.unitType]}`}
        </Badge>
      ) : (
        "—"
      );
    },
    mobile: "description",
  },
  {
    id: "price",
    header: "Precio de venta",
    align: "right",
    cell: (entry) => {
      if (entry.kind === "group") {
        const { minPrice, maxPrice, hidden } = summarizeVariants(
          entry.variants,
        );
        return (
          <span className={mutedClass(hidden)}>
            <FromPrice min={minPrice} max={maxPrice} />
          </span>
        );
      }
      return (
        <span className={mutedClass(entry.product.hidden)}>
          {formatPrice(entry.product.price)}
        </span>
      );
    },
    mobile: "value",
  },
  {
    id: "purchasePrice",
    header: "Precio de compra",
    align: "right",
    cell: (entry) => {
      if (entry.kind === "group") {
        const { minPurchasePrice, maxPurchasePrice, hidden } =
          summarizeVariants(entry.variants);
        return (
          <span className={mutedClass(hidden)}>
            <FromPrice min={minPurchasePrice} max={maxPurchasePrice} />
          </span>
        );
      }
      const product = entry.product;
      return (
        <span className={mutedClass(product.hidden)}>
          {product.type === SingleProductType
            ? formatPrice(product.purchasePrice)
            : "—"}
        </span>
      );
    },
  },
  {
    id: "sku",
    header: "Código",
    cell: (entry) =>
      entry.kind === "group" ? (
        "—"
      ) : (
        <span className={mutedClass(entry.product.hidden)}>
          {entry.product.sku || "—"}
        </span>
      ),
  },
  {
    id: "actions",
    header: <span className="sr-only">Acciones</span>,
    align: "right",
    cell: (entry) =>
      entry.kind === "product" ? (
        <CellAction product={entry.product} />
      ) : (
        <GroupActions group={entry.group} variants={entry.variants} />
      ),
    mobile: "actions",
  },
];
