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
    | "PriceChanged";
  lineIndex?: number;
  modifierIds?: string[];
  repriced?: { lineIndex: number; productPrice: number }[];
  total?: number;
  previousTotal?: number;
};

export type response<DataType = any> =
  | successResponse<DataType>
  | ErrorResponse;

export type ArrayElement<ArrayType extends readonly unknown[]> =
  ArrayType[number];
