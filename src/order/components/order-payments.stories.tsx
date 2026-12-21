import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import OrderPayments from "./order-payments";
import type { Payment } from "@/order/types";

// Datos ficticios: personas y montos de prueba.
const abono = (over: Partial<Payment> = {}): Payment =>
  ({
    id: "pago-1",
    cashShiftId: "caja-1",
    method: "cash",
    amount: 250,
    received_amount: 250,
    change: 0,
    collectedByName: "Ana Torres",
    createdAt: new Date("2026-12-11T15:20:00Z"),
    shiftClosed: false,
    ...over,
  }) as Payment;

const meta = {
  title: "Pedidos/Bloque Pagos",
  component: OrderPayments,
  decorators: [
    (Story) => (
      <div className="max-w-xl p-4">
        <Story />
      </div>
    ),
  ],
  args: {
    total: 978,
    payments: [abono(), abono({ id: "pago-2", amount: 150 })],
    voidedPayments: [],
    managed: true,
    state: "partial",
    canVoid: true,
    closedShiftNotice: true,
  },
} satisfies Meta<typeof OrderPayments>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Cajero o administrador con la caja abierta: cada abono vigente se puede anular. */
export const ConAnularAbono: Story = {};

/** Vendedor: ve los pagos y el saldo, pero no anula. */
export const SinPermisoParaAnular: Story = { args: { canVoid: false } };

export const ConAbonoAnulado: Story = {
  args: {
    payments: [abono()],
    voidedPayments: [
      abono({
        id: "pago-3",
        amount: 150,
        createdAt: new Date("2026-12-11T16:00:00Z"),
        voidedAt: new Date("2026-12-12T15:40:00Z"),
        voidedByName: "Ana Torres",
        voidReason: "monto mal digitado",
      }),
    ],
  },
};

/** El abono de una caja cerrada no se anula: explica por qué y avisa qué hacer. */
export const CajaCerrada: Story = {
  args: { payments: [abono({ shiftClosed: true })] },
};

export const PagadoDeMas: Story = {
  args: {
    total: 700,
    state: "overpaid",
    payments: [abono({ amount: 800 })],
  },
};

export const Billetera: Story = {
  args: {
    payments: [
      {
        ...abono({ amount: 400 }),
        method: "wallet",
        name: "Billetera de prueba",
        operationCode: "OP-1042",
      } as Payment,
    ],
  },
};

/** Estado vacío: un pedido por cobrar sin abonos todavía. */
export const SinPagos: Story = {
  args: { payments: [], state: "pending", canVoid: false },
};

/** Pedido del ERP: solo la lista, sin Pagado ni Saldo. */
export const PedidoDelERP: Story = {
  args: {
    managed: false,
    state: null,
    canVoid: false,
    closedShiftNotice: false,
    total: 400,
    payments: [abono({ amount: 400 })],
  },
};
