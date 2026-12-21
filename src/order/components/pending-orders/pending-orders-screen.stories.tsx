import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { PendingOrdersScreen } from "./pending-orders-screen";
import { listResult, mixedRows, row } from "./pending-orders.fixtures";

const base = {
  initialQuery: { search: "", state: "all" as const, page: 1 },
  integrationName: "Tienda Web",
  syncUrl: false,
};
const neverLoads = fn(() => new Promise<never>(() => {}));

const meta = {
  title: "Pedidos por cobrar/Lista",
  component: PendingOrdersScreen,
  parameters: { layout: "fullscreen" },
  args: {
    ...base,
    initialResult: listResult(mixedRows()),
    loadOrders: fn(async () => ({
      success: true as const,
      data: listResult(mixedRows()),
    })),
  },
} satisfies Meta<typeof PendingOrdersScreen>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Pendiente, pago parcial, por emitir comprobante y pagado de más. */
export const ConPedidos: Story = {};

export const UnSoloPedido: Story = {
  args: { initialResult: listResult([row()]) },
};

export const SinPedidos: Story = { args: { initialResult: listResult([]) } };

export const SinPedidosYSinNombreDeIntegracion: Story = {
  args: { initialResult: listResult([]), integrationName: null },
};

export const SinResultados: Story = {
  args: {
    initialResult: listResult([]),
    initialQuery: { search: "Quispe", state: "all", page: 1 },
  },
};

export const ErrorAlCargar: Story = { args: { initialResult: null } };

/** «Reintentar» deja la lista cargando: resumen y cabecera siguen visibles. */
export const Cargando: Story = {
  args: { initialResult: null, loadOrders: neverLoads },
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: "Reintentar" }),
    );
    await expect(
      await within(canvasElement).findByRole("status", {
        name: "Cargando pedidos por cobrar",
      }),
    ).toBeVisible();
  },
};

export const ConMasPaginas: Story = {
  args: {
    initialResult: listResult(
      Array.from({ length: 20 }, (_, index) =>
        row({ id: `o-${index}`, externalRef: `web-${1000 + index}` }),
      ),
      { totalRows: 47 },
    ),
  },
};

export const Celular: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
