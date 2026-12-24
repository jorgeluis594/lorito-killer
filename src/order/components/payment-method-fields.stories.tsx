import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { fn } from "storybook/test";
import {
  PaymentMethodFields,
  ReceiptFields,
  usePaymentMethodForm,
  useReceiptForm,
} from "./payment-method-fields";

const lookup = fn(async () => ({
  success: true as const,
  data: {
    legalName: "Distribuidora Andina S.A.C.",
    address: "Av. Los Pinos 123",
  },
}));

function Example({
  canCollectCash,
  amount,
  documents,
  disabledDocuments,
  documentType,
}: {
  canCollectCash: boolean;
  amount: number;
  documents: ("ticket" | "receipt" | "invoice")[];
  disabledDocuments?: ("ticket" | "receipt" | "invoice")[];
  documentType: "ticket" | "receipt" | "invoice";
}) {
  const receipt = useReceiptForm(
    {
      documentType,
      customer:
        documentType === "ticket"
          ? undefined
          : {
              documentType: documentType === "invoice" ? "RUC" : "DNI",
              documentNumber:
                documentType === "invoice" ? "20123456789" : "45678912",
              legalName: "Rosa Quispe",
              address: "",
            },
    },
    lookup,
  );
  const payment = usePaymentMethodForm();
  return (
    <form className="mx-auto flex max-w-md flex-col gap-7 p-6">
      <ReceiptFields
        form={receipt}
        documents={documents}
        disabledDocuments={disabledDocuments}
        disabledNote="Un comprobante electrónico no puede ser de S/ 0.00"
      />
      <PaymentMethodFields
        form={payment}
        amount={amount}
        canCollectCash={canCollectCash}
        onMethodChange={payment.setMethod}
      />
    </form>
  );
}

const meta = {
  title: "Pedidos por cobrar/Campos de pago",
  component: Example,
  args: {
    canCollectCash: true,
    amount: 400,
    documents: ["ticket", "receipt", "invoice"],
    documentType: "ticket",
  },
} satisfies Meta<typeof Example>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Cajero: Story = {};
export const SinEfectivo: Story = { args: { canCollectCash: false } };
export const Boleta: Story = { args: { documentType: "receipt" } };
export const Factura: Story = { args: { documentType: "invoice" } };
export const TotalCero: Story = {
  args: { amount: 0, disabledDocuments: ["receipt", "invoice"] },
};
