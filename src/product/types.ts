import { Category } from "@/category/types";

export type Photo = {
  id?: string;
  name: string;
  size: number;
  type: string;
  key: string;
  url: string;
  createdAt?: Date;
};

type ProductBase = {
  kitchenId?: string | null;
  id?: string;
  companyId: string;
  name: string;
  price: number;
  sku?: string;
  description: string;
  photos?: Photo[];
  categories: Category[];
  updatedAt?: Date;
  createdAt?: Date;
  hidden: boolean;
  /** Solo de lectura: únicamente el repositorio de grupos los escribe. */
  groupId?: string | null;
  variantKey?: string | null;
  /**
   * Asignaciones del ERP en el orden de la ficha. Ausente = no se tocan; una
   * lista (aunque vacía) reemplaza las del ERP y conserva las gestionadas.
   */
  modifierIds?: string[];
};

export const SingleProductType = "SingleProduct";
export type TypeSingleProductType = typeof SingleProductType;

export const KG_UNIT_TYPE = "kg";
export const UNIT_UNIT_TYPE = "unit";

export type SingleProduct = ProductBase & {
  purchasePrice: number;
  stockConfig?: { productId: string; quantity: number };
  type: typeof SingleProductType;
  unitType: typeof KG_UNIT_TYPE | typeof UNIT_UNIT_TYPE;
  stock: number;
};

export const PackageProductType = "PackageProduct";
export type TypePackageProductType = typeof PackageProductType;

export type PackageProduct = ProductBase & {
  type: typeof PackageProductType;
  productItems: ProductItem[];
};

export const ServiceProductType = "ServiceProduct";
export type TypeServiceProductType = typeof ServiceProductType;

export type ProductService = ProductBase & {
  type: typeof ServiceProductType;
};

export const DishProductType = "DishProduct";
export type TypeDishProductType = typeof DishProductType;

export type DishProduct = ProductBase & {
  type: typeof DishProductType;
};

// Union type for products that have stock
export type StockableProduct = SingleProduct | PackageProduct;

// Union type for all products
export type Product = StockableProduct | ProductService | DishProduct;

type ProductTypeMap = {
  [SingleProductType]: SingleProduct;
  [PackageProductType]: PackageProduct;
  [ServiceProductType]: ProductService;
  [DishProductType]: DishProduct;
};

export type ProductType = keyof ProductTypeMap;
export type InferProductType<T extends ProductType | undefined> =
  T extends ProductType ? ProductTypeMap[T] : Product;

export type ProductItem = {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
};

// Type guard functions
export const isStockableProduct = (
  product: Product,
): product is StockableProduct => {
  return (
    product.type === SingleProductType || product.type === PackageProductType
  );
};

export const isServiceProduct = (
  product: Product,
): product is ProductService => {
  return product.type === ServiceProductType;
};

export const isDishProduct = (product: Product): product is DishProduct =>
  product.type === DishProductType;

export const isSingleProduct = (product: Product): product is SingleProduct => {
  return product.type === SingleProductType;
};

export const isPackageProduct = (
  product: Product,
): product is PackageProduct => {
  return product.type === PackageProductType;
};

export type ProductSearchParams = {
  sku?: string;
  companyId?: string;
  categories?: { id?: string };
};

// TODO: Add sort params for package product
export type ProductSortParams = {
  [P in keyof Omit<SingleProduct, "id" | "photos" | "categories">]?:
    | "asc"
    | "desc";
};

export type SortOptions = {
  [key in "name_asc" | "last_units_available" | "created_desc"]?: {
    name: string;
    value: ProductSortParams;
  };
};

export type SortKey = keyof SortOptions;
