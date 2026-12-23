export type Persisted<ModelType> = { [k in keyof ModelType]: ModelType[k] };

export type successResponse<DataType = any> = {
  success: true;
  data: DataType; //Product
};

export type ErrorResponse = {
  success: false;
  message: string;
  type?:
    | "AuthError"
    | "CompanyInactive"
    | "AuthorizationError"
    | "KitchenConfigurationRequired"
    | "SessionChanged"
    | "SessionClosed"
    | "OrderLocked"
    | "SessionHasProducts"
    | "SessionInvalid"
    | "SessionUnavailable"
    | "RoundConflict"
    | "CustomerNameConflict"
    | "ManagedExternally"
    | "LineRejected"
    | "ModifierChanged"
    | "ModifierUnavailable"
    | "DuplicateModifierName"
    | "PriceChanged"
    | "ProductGroupChanged"
    | "ProductGroupExists"
    | "ProductGroupInvalid"
    | "ProductGrouped";
  lineIndex?: number;
  modifierIds?: string[];
  repriced?: RepricedLineInfo[];
  total?: number;
  previousTotal?: number;
  /** Filas de variantes que el guardado de un grupo marca como inválidas. */
  rows?: {
    productId: string;
    field: "price" | "sku" | "product" | "delete" | "hidden";
    message: string;
  }[];
};

/** Línea que `PriceChanged` devuelve con el precio y las copias vigentes. */
export type RepricedLineInfo = {
  lineIndex: number;
  productPrice: number;
  basePrice?: number;
  modifiersKey?: string;
  modifiers?: {
    modifierId: string | null;
    optionId: string | null;
    modifierName: string;
    optionName: string | null;
    quantity: number;
    cost: number;
    modifierExternalRef: string | null;
    optionExternalRef: string | null;
    sortOrder: number;
  }[];
};

export type response<DataType = any> =
  | successResponse<DataType>
  | ErrorResponse;

export type ArrayElement<ArrayType extends readonly unknown[]> =
  ArrayType[number];
