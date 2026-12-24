"use client";

import {
  useCallback,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  ArrowRight,
  Banknote,
  CreditCard,
  Layers,
  Loader2,
  Search,
  Smartphone,
} from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { Input } from "@/shared/components/ui/input";
import { Label } from "@/shared/components/ui/label";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@/shared/components/ui/toggle-group";
import { cn, formatPrice } from "@/lib/utils";
import {
  TableReceiptSchema,
  type TablePaymentInput,
  type TableReceiptInput,
} from "@/table/payment-schema";

/**
 * Campos de comprobante y de medio de pago compartidos por el cobro de mesas y
 * el de pedidos por cobrar. Controlados por quien los usa: aquí no hay
 * acciones ni reglas de cobro.
 */

export const PAYMENT_LABELS: Record<string, string> = {
  debit_card: "Tarjeta de débito",
  credit_card: "Tarjeta de crédito",
  wallet: "Yape / Plin",
  cash: "Efectivo",
  combine: "Combinado",
  register: "Cobro en caja",
};

export const DOCUMENT_LABELS = {
  ticket: "Nota de venta",
  receipt: "Boleta",
  invoice: "Factura",
} as const;

export type DocumentType = keyof typeof DOCUMENT_LABELS;
export type ReceiptCustomer = NonNullable<TableReceiptInput["customer"]>;

const EMPTY_CUSTOMER: ReceiptCustomer = {
  documentType: "DNI",
  documentNumber: "",
  legalName: "",
  address: "",
};
const LOOKUP_FORMATS = { DNI: /^\d{8}$/, RUC: /^\d{11}$/ } as const;
const isLookupType = (type: string): type is keyof typeof LOOKUP_FORMATS =>
  type === "DNI" || type === "RUC";

type LookupState = { state: "idle" | "loading" | "error"; message: string };
export type LookupDocument = (input: {
  documentType: "DNI" | "RUC";
  documentNumber: string;
}) => Promise<
  | { success: true; data: { legalName: string; address?: string | null } }
  | { success: false; message: string }
>;

/** Estado del comprobante: tipo, cliente, búsqueda de documento y errores. */
export function useReceiptForm(
  initial: TableReceiptInput,
  lookup: LookupDocument,
) {
  const [receipt, setReceipt] = useState<TableReceiptInput>(initial);
  const [customer, setCustomer] = useState<ReceiptCustomer>(
    initial.customer ?? EMPTY_CUSTOMER,
  );
  const [includeCustomer, setIncludeCustomer] = useState(!!initial.customer);
  const [lookupStatus, setLookupStatus] = useState<LookupState>({
    state: "idle",
    message: "",
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const lookupSeq = useRef(0);

  const cancelLookup = useCallback(() => {
    lookupSeq.current += 1;
    setLookupStatus({ state: "idle", message: "" });
  }, []);

  const lookupDocument = useCallback(
    async (documentType: string, rawNumber: string) => {
      if (!isLookupType(documentType)) return;
      const documentNumber = rawNumber.trim();
      if (!LOOKUP_FORMATS[documentType].test(documentNumber)) {
        setLookupStatus({
          state: "error",
          message:
            documentType === "RUC"
              ? "El RUC debe tener 11 dígitos."
              : "El DNI debe tener 8 dígitos.",
        });
        return;
      }
      const seq = ++lookupSeq.current;
      setLookupStatus({
        state: "loading",
        message: "Buscando datos del cliente…",
      });
      try {
        const response = await lookup({ documentType, documentNumber });
        if (seq !== lookupSeq.current) return;
        if (!response.success) {
          setLookupStatus({ state: "error", message: response.message });
          return;
        }
        setCustomer((current) =>
          current.documentType === documentType &&
          current.documentNumber.trim() === documentNumber
            ? {
                ...current,
                legalName: response.data.legalName,
                address: response.data.address || current.address,
              }
            : current,
        );
        setFieldErrors(({ "customer.legalName": _name, ...rest }) => rest);
        setLookupStatus({ state: "idle", message: "" });
      } catch {
        if (seq !== lookupSeq.current) return;
        setLookupStatus({
          state: "error",
          message:
            "No se pudo consultar el documento. Ingresa los datos manualmente.",
        });
      }
    },
    [lookup],
  );

  const receiptValue = useCallback(
    (): TableReceiptInput => ({
      documentType: receipt.documentType,
      customer:
        receipt.documentType === "invoice" ||
        (receipt.documentType === "receipt" && includeCustomer)
          ? customer
          : undefined,
    }),
    [receipt.documentType, includeCustomer, customer],
  );

  const validateReceipt = useCallback(
    (container?: RefObject<HTMLElement | null>) => {
      const parsed = TableReceiptSchema.safeParse(receiptValue());
      if (parsed.success) {
        setFieldErrors({});
        return true;
      }
      setFieldErrors(
        Object.fromEntries(
          parsed.error.issues.map((issue) => [
            issue.path.join("."),
            issue.message,
          ]),
        ),
      );
      setTimeout(
        () =>
          container?.current
            ?.querySelector<HTMLInputElement>('[aria-invalid="true"]')
            ?.focus(),
        0,
      );
      return false;
    },
    [receiptValue],
  );

  /** Reemplaza todo lo escrito (el cobro de mesas lo hace al cambiar el comprobante en caja). */
  const reset = useCallback((next: TableReceiptInput) => {
    setReceipt(next);
    setCustomer(next.customer ?? EMPTY_CUSTOMER);
    setIncludeCustomer(!!next.customer);
    setFieldErrors({});
  }, []);

  const selectDocument = useCallback((value: DocumentType) => {
    setReceipt({ documentType: value });
    if (value === "invoice") {
      setCustomer((current) => ({ ...current, documentType: "RUC" }));
      setIncludeCustomer(true);
    }
    setFieldErrors({});
  }, []);

  return {
    receipt,
    customer,
    setCustomer,
    includeCustomer,
    setIncludeCustomer,
    lookup: lookupStatus,
    lookupDocument,
    cancelLookup,
    fieldErrors,
    setFieldErrors,
    receiptValue,
    validateReceipt,
    selectDocument,
    reset,
  };
}
export type ReceiptForm = ReturnType<typeof useReceiptForm>;

/** Tipo de comprobante y datos del cliente. Mismo marcado que el cobro de mesas. */
export function ReceiptFields({
  form,
  documents,
  disabled = false,
  disabledDocuments = [],
  disabledNote,
}: {
  form: ReceiptForm;
  documents: ReadonlyArray<DocumentType>;
  disabled?: boolean;
  /** Tipos que se muestran pero no se pueden elegir (total 0.00). */
  disabledDocuments?: ReadonlyArray<DocumentType>;
  disabledNote?: string;
}) {
  const {
    receipt,
    customer,
    setCustomer,
    includeCustomer,
    setIncludeCustomer,
    lookup,
    lookupDocument,
    cancelLookup,
    fieldErrors,
    selectDocument,
  } = form;
  const withCustomer =
    receipt.documentType === "invoice" ||
    (receipt.documentType === "receipt" && includeCustomer);

  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-3 text-sm font-bold">Comprobante</legend>
      <ToggleGroup
        type="single"
        value={receipt.documentType}
        onValueChange={(value) => {
          if (value) selectDocument(value as DocumentType);
        }}
        className="grid grid-cols-3 items-stretch gap-2"
        aria-label="Comprobante"
      >
        {documents.map((value) => (
          <ToggleGroupItem
            key={value}
            value={value}
            variant="outline"
            disabled={disabledDocuments.includes(value)}
            className="h-auto min-h-12 px-2 py-2 text-sm"
          >
            {DOCUMENT_LABELS[value]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {disabledNote && disabledDocuments.length > 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">{disabledNote}</p>
      ) : null}
      {receipt.documentType === "receipt" ? (
        <label className="mt-3 flex min-h-11 items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={includeCustomer}
            onChange={(event) => setIncludeCustomer(event.target.checked)}
            className="size-5 accent-primary"
          />
          Agregar datos del cliente
        </label>
      ) : null}
      {withCustomer ? (
        <div className="mt-5 flex flex-col gap-4">
          {receipt.documentType === "receipt" ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="customer-type">Tipo de documento</Label>
              <select
                id="customer-type"
                value={customer.documentType}
                onChange={(event) => {
                  cancelLookup();
                  setCustomer({
                    ...customer,
                    documentType: event.target
                      .value as typeof customer.documentType,
                  });
                }}
                className="min-h-11 rounded-lg border border-input bg-background px-3 text-base"
              >
                <option value="DNI">DNI</option>
                <option value="CARNET_EXTRANJERIA">
                  Carnet de extranjería
                </option>
                <option value="RUC">RUC</option>
              </select>
            </div>
          ) : null}
          {(
            [
              [
                "documentNumber",
                customer.documentType === "RUC" ? "RUC" : "Número de documento",
              ],
              [
                "legalName",
                customer.documentType === "RUC"
                  ? "Razón social"
                  : "Nombre completo",
              ],
              [
                "address",
                receipt.documentType === "invoice"
                  ? "Dirección fiscal"
                  : "Dirección (opcional)",
              ],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="flex flex-col gap-2">
              <Label htmlFor={`customer-${key}`}>{label}</Label>
              <div className="flex gap-2">
                <Input
                  id={`customer-${key}`}
                  className="scroll-mt-6 text-base"
                  value={customer[key]}
                  inputMode={
                    key === "documentNumber" &&
                    customer.documentType !== "CARNET_EXTRANJERIA"
                      ? "numeric"
                      : "text"
                  }
                  maxLength={
                    key === "documentNumber"
                      ? customer.documentType === "DNI"
                        ? 8
                        : customer.documentType === "RUC"
                          ? 11
                          : 15
                      : key === "legalName"
                        ? 200
                        : 300
                  }
                  onChange={(event) => {
                    const value = event.target.value;
                    setCustomer({ ...customer, [key]: value });
                    if (key !== "documentNumber") return;
                    const type = customer.documentType;
                    if (
                      isLookupType(type) &&
                      LOOKUP_FORMATS[type].test(value.trim())
                    )
                      void lookupDocument(type, value);
                    else cancelLookup();
                  }}
                  aria-invalid={!!fieldErrors[`customer.${key}`]}
                  aria-describedby={
                    [
                      fieldErrors[`customer.${key}`] ? `error-${key}` : "",
                      key === "documentNumber" && lookup.message
                        ? "customer-lookup-status"
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" ") || undefined
                  }
                />
                {key === "documentNumber" &&
                isLookupType(customer.documentType) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-11 shrink-0"
                    aria-label="Buscar datos del documento"
                    disabled={lookup.state === "loading"}
                    onClick={() =>
                      void lookupDocument(
                        customer.documentType,
                        customer.documentNumber,
                      )
                    }
                  >
                    {lookup.state === "loading" ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Search className="size-4" />
                    )}
                  </Button>
                ) : null}
              </div>
              {key === "documentNumber" && lookup.message ? (
                <p
                  id="customer-lookup-status"
                  role="status"
                  className={cn(
                    "text-sm",
                    lookup.state === "error"
                      ? "text-destructive"
                      : "text-muted-foreground",
                  )}
                >
                  {lookup.message}
                </p>
              ) : null}
              {fieldErrors[`customer.${key}`] ? (
                <p
                  id={`error-${key}`}
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {fieldErrors[`customer.${key}`]}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </fieldset>
  );
}

export type PaymentMethod = TablePaymentInput["method"];
export type Contributions = {
  cash: string;
  debit_card: string;
  credit_card: string;
  wallet: string;
};

/** Estado de los medios de pago: método, efectivo recibido, combinado y billetera. */
export function usePaymentMethodForm() {
  const [method, setMethod] = useState<PaymentMethod | "">("");
  const [cashReceived, setCashReceived] = useState("");
  const [contributions, setContributions] = useState<Contributions>({
    cash: "",
    debit_card: "",
    credit_card: "",
    wallet: "",
  });
  const [wallet, setWallet] = useState({
    name: "Yape / Plin",
    operationCode: "",
  });
  return {
    method,
    setMethod,
    cashReceived,
    setCashReceived,
    contributions,
    setContributions,
    wallet,
    setWallet,
  };
}
export type PaymentMethodForm = ReturnType<typeof usePaymentMethodForm>;

/** Qué campos pide el medio elegido para un cobro de `amount`. */
export function paymentNeeds(
  form: Pick<PaymentMethodForm, "method" | "contributions">,
  amount: number,
  canCollectCash: boolean,
) {
  const { method, contributions } = form;
  return {
    needsWallet:
      canCollectCash &&
      (method === "wallet" ||
        (method === "combine" && Number(contributions.wallet) > 0)),
    needsCash:
      method === "cash" ||
      (method === "combine" && Number(contributions.cash) > 0),
    cashAmount: method === "cash" ? amount : Number(contributions.cash),
  };
}

/** Medio de pago, tarjeta, combinado, efectivo recibido y código de operación. */
export function PaymentMethodFields({
  form,
  amount,
  canCollectCash,
  disabled = false,
  onMethodChange,
  legend = "Medio de pago",
  children,
}: {
  form: PaymentMethodForm;
  /** Importe que este cobro debe cubrir: el total de la cuenta o el monto del abono. */
  amount: number;
  canCollectCash: boolean;
  disabled?: boolean;
  /** Quien usa los campos decide si acepta el cambio (p. ej. valida el comprobante antes). */
  onMethodChange: (method: PaymentMethod) => void;
  legend?: string;
  /** Va debajo del tipo de tarjeta (la mesa ofrece aquí «Enviar a caja»). */
  children?: ReactNode;
}) {
  const {
    method,
    cashReceived,
    setCashReceived,
    contributions,
    setContributions,
    wallet,
    setWallet,
  } = form;
  const { needsWallet, needsCash, cashAmount } = paymentNeeds(
    form,
    amount,
    canCollectCash,
  );
  const assigned =
    Object.values(contributions).reduce(
      (sum, value) => sum + Math.round(Number(value) * 100),
      0,
    ) / 100;

  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-3 text-sm font-bold">{legend}</legend>
      <ToggleGroup
        type="single"
        value={method === "credit_card" ? "debit_card" : method}
        onValueChange={(value) => {
          if (value) onMethodChange(value as PaymentMethod);
        }}
        className="grid grid-cols-2 gap-3"
        aria-label="Medio de pago"
      >
        {[
          { value: "debit_card", label: "Tarjeta", icon: CreditCard },
          { value: "wallet", label: "Yape / Plin", icon: Smartphone },
          ...(canCollectCash
            ? [
                { value: "cash", label: "Efectivo", icon: Banknote },
                { value: "combine", label: "Combinado", icon: Layers },
              ]
            : []),
        ].map(({ value, label, icon: Icon }) => (
          <ToggleGroupItem
            key={value}
            value={value}
            variant="outline"
            className="flex h-auto min-h-20 flex-col gap-2 py-3"
          >
            <Icon className="size-5" aria-hidden />
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {method === "debit_card" || method === "credit_card" ? (
        <ToggleGroup
          type="single"
          value={method}
          aria-label="Tipo de tarjeta"
          onValueChange={(value) => {
            if (value) onMethodChange(value as "debit_card" | "credit_card");
          }}
          className="mt-3 justify-start"
        >
          <ToggleGroupItem value="debit_card" className="min-h-11">
            Débito
          </ToggleGroupItem>
          <ToggleGroupItem value="credit_card" className="min-h-11">
            Crédito
          </ToggleGroupItem>
        </ToggleGroup>
      ) : null}
      {children}
      {method === "combine" ? (
        <div className="mt-4 grid grid-cols-2 gap-4">
          {Object.entries(contributions).map(([key, value]) => (
            <div key={key} className="flex flex-col gap-2">
              <Label htmlFor={`amount-${key}`}>
                {PAYMENT_LABELS[key]} · S/
              </Label>
              <Input
                id={`amount-${key}`}
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                value={value}
                onChange={(event) =>
                  setContributions({
                    ...contributions,
                    [key]: event.target.value,
                  })
                }
              />
            </div>
          ))}
          <p className="col-span-2 text-sm">
            Por asignar: <strong>{formatPrice(amount - assigned)}</strong>
          </p>
        </div>
      ) : null}
      {needsCash ? (
        <div className="mt-4 flex flex-col gap-2">
          <Label htmlFor="cash-received">
            Efectivo recibido · S/{method === "combine" ? " (opcional)" : ""}
          </Label>
          <Input
            id="cash-received"
            required={method === "cash"}
            type="number"
            inputMode="decimal"
            min={cashAmount}
            step="0.01"
            value={cashReceived}
            onChange={(event) => setCashReceived(event.target.value)}
          />
          {method === "cash" || cashReceived !== "" ? (
            <p className="text-sm">
              Vuelto:{" "}
              {formatPrice(Math.max(0, Number(cashReceived) - cashAmount))}
            </p>
          ) : null}
        </div>
      ) : null}
      {needsWallet ? (
        <div className="mt-4 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="wallet-operationCode">
              Código de operación (opcional)
            </Label>
            <Input
              id="wallet-operationCode"
              value={wallet.operationCode}
              maxLength={100}
              onChange={(event) =>
                setWallet({ ...wallet, operationCode: event.target.value })
              }
            />
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}

/** «Enviar a caja» de la mesa: va como `children` de `PaymentMethodFields`. */
export function SendToRegisterAction({ onClick }: { onClick: () => void }) {
  return (
    <div className="mt-4 border-t pt-3">
      <Button
        type="button"
        variant="ghost"
        className="w-full justify-between"
        onClick={onClick}
      >
        Enviar a caja
        <ArrowRight aria-hidden />
      </Button>
      <p className="px-4 text-xs text-muted-foreground">
        Para efectivo o pago combinado
      </p>
    </div>
  );
}
