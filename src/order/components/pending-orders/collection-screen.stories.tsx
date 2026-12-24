import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { fn } from "storybook/test";
import { CollectionScreen } from "./collection-screen";
import { CollectionResultView } from "./collection-result";
import { abonoResult, orderView, partialView } from "./pending-orders.fixtures";

const actions = {
  load: fn(async () => ({ success: true as const, data: partialView() })),
  confirm: fn(async () => ({
    success: true as const,
    data: {
      kind: "abono" as const,
      orderId: "order-1",
      amount: 400,
      method: "cash",
      balance: 578,
    },
  })),
  verify: fn(async () => ({
    success: true as const,
    data: { registered: false as const, order: partialView() },
  })),
  lookupCustomer: fn(async () => ({
    success: true as const,
    data: {
      legalName: "Distribuidora Andina S.A.C.",
      address: "Av. Los Pinos 123",
    },
  })),
};

const meta = {
  title: "Pedidos por cobrar/Cobro",
  component: CollectionScreen,
  parameters: { layout: "fullscreen" },
  args: {
    initialView: partialView(),
    origin: "list",
    listQuery: {},
    documents: ["ticket", "receipt", "invoice"],
    cashShift: { id: "shift-1", name: "Caja de Ana" },
    canCollectCash: true,
    canAdjustStock: true,
    actions,
  },
} satisfies Meta<typeof CollectionScreen>;
export default meta;
type Story = StoryObj<typeof meta>;

/** El monto precargado es el saldo: salda el pedido y despliega «Comprobante». */
export const SaldaElPedido: Story = {};

export const Abono: Story = { args: { initialAmount: "400.00" } };

export const MontoInvalido: Story = { args: { initialAmount: "900" } };

export const SinPagosPrevios: Story = { args: { initialView: orderView() } };

export const AbonosDeCajasCerradas: Story = {
  args: { initialView: { ...partialView(), hasClosedShiftAbonos: true } },
};

export const SinCajaAbierta: Story = { args: { cashShift: null } };

export const VendedorSinEfectivo: Story = { args: { canCollectCash: false } };

export const PorEmitirComprobante: Story = {
  args: {
    initialView: orderView({ paid: 978, balance: 0, state: "zero_balance" }),
  },
};

export const TotalCero: Story = {
  args: {
    initialView: orderView({
      total: 0,
      paid: 0,
      balance: 0,
      state: "zero_balance",
      lines: [],
    }),
  },
};

export const PagadoDeMas: Story = {
  args: {
    initialView: orderView({
      total: 350,
      paid: 400,
      balance: -50,
      state: "overpaid",
    }),
  },
};

export const CobroSinRespuesta: Story = {
  args: { initialUncertain: { kind: "collect", collectionId: "attempt-1" } },
};

export const EmisionSinRespuesta: Story = {
  args: {
    initialView: orderView({ paid: 978, balance: 0, state: "zero_balance" }),
    initialUncertain: { kind: "emit", collectionId: "attempt-2" },
  },
};

export const DesdeElDetalle: Story = { args: { origin: "detail" } };

export const AbonoRegistrado: StoryObj<typeof CollectionResultView> = {
  render: () => (
    <CollectionResultView
      result={abonoResult}
      total={978}
      methodLabel="Efectivo"
      listQuery={{}}
    />
  ),
};

export const PagoConfirmado: StoryObj<typeof CollectionResultView> = {
  render: () => (
    <CollectionResultView
      result={{
        kind: "settled",
        orderId: "order-1",
        documentId: "d",
        documentType: "receipt",
        total: 978,
      }}
      total={978}
      methodLabel="Yape / Plin"
      listQuery={{}}
      print={fn(async () => ({ success: true }))}
    />
  ),
};

export const ComprobanteEmitido: StoryObj<typeof CollectionResultView> = {
  render: () => (
    <CollectionResultView
      result={{
        kind: "emitted",
        orderId: "order-1",
        documentId: "d",
        documentType: "invoice",
        total: 978,
      }}
      total={978}
      methodLabel={null}
      listQuery={{}}
      print={fn(async () => ({ success: true }))}
    />
  ),
};
