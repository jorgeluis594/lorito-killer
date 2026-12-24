import type {
  CollectibleListResult,
  CollectibleOrderRow,
  CollectibleOrderView,
  CollectionResult,
} from "@/order/collection-schema";

/** Datos ficticios para stories y pruebas. */

export const row = (
  overrides: Partial<CollectibleOrderRow> = {},
): CollectibleOrderRow => ({
  id: "order-1",
  externalRef: "web-1001",
  customerName: "Rosa Quispe",
  sellerName: null,
  total: 978,
  paid: 0,
  balance: 978,
  state: "pending",
  createdAt: new Date("2026-12-10T15:40:00Z"),
  ...overrides,
});

export const listResult = (
  rows: CollectibleOrderRow[],
  overrides: Partial<CollectibleListResult> = {},
): CollectibleListResult => ({
  rows,
  page: 1,
  pageSize: 20,
  totalRows: rows.length,
  summary: {
    balanceDue: rows
      .filter((r) => r.balance > 0)
      .reduce((sum, r) => sum + r.balance, 0),
    balanceDueCount: rows.filter((r) => r.balance > 0).length,
    unsettledAbonos: rows
      .filter((r) => r.paid <= r.total)
      .reduce((sum, r) => sum + r.paid, 0),
    overpaid: rows
      .filter((r) => r.paid > r.total)
      .reduce((sum, r) => sum + (r.paid - r.total), 0),
    overpaidCount: rows.filter((r) => r.paid > r.total).length,
  },
  loadedAt: new Date("2026-12-20T15:40:00Z"),
  ...overrides,
});

/** Cuatro pedidos: pendiente, pago parcial, por emitir comprobante y pagado de más. */
export const mixedRows = (): CollectibleOrderRow[] => [
  row(),
  row({
    id: "order-2",
    externalRef: "web-1002",
    customerName: "Luis Mendoza",
    sellerName: "Ana Torres",
    total: 978,
    paid: 400,
    balance: 578,
    state: "partial",
  }),
  row({
    id: "order-3",
    externalRef: "web-1003",
    customerName: null,
    total: 400,
    paid: 400,
    balance: 0,
    state: "zero_balance",
  }),
  row({
    id: "order-4",
    externalRef: "web-1004",
    total: 350,
    paid: 400,
    balance: -50,
    state: "overpaid",
  }),
];

export const orderView = (
  overrides: Partial<CollectibleOrderView> = {},
): CollectibleOrderView => ({
  id: "order-1",
  externalRef: "web-1001",
  createdAt: new Date("2026-12-10T15:40:00Z"),
  status: "PENDING",
  paymentStatus: "PENDING",
  customer: {
    id: "customer-1",
    name: "Rosa Quispe",
    documentType: "DNI",
    documentNumber: "45678912",
    address: null,
  },
  seller: null,
  total: 978,
  paid: 0,
  balance: 978,
  state: "pending",
  lines: [
    {
      id: "line-1",
      productId: "product-1",
      name: "Hamburguesa clásica",
      description: "Evento del sábado · Entrega 15:00",
      notes: "sin cebolla",
      quantity: 2,
      unitPrice: 59,
      total: 118,
      modifiers: [
        {
          modifierId: "modifier-1",
          optionId: "option-1",
          modifierName: "Punto de cocción",
          optionName: "Bien cocido",
          quantity: 1,
          cost: 0,
          modifierExternalRef: null,
          optionExternalRef: null,
          sortOrder: 1,
        },
      ],
    },
    {
      id: "line-2",
      productId: "product-2",
      name: "Limonada",
      description: null,
      notes: null,
      quantity: 10,
      unitPrice: 86,
      total: 860,
      modifiers: [],
    },
  ],
  payments: [],
  hasClosedShiftAbonos: false,
  loadedAt: new Date("2026-12-20T15:40:00Z"),
  ...overrides,
});

export const partialView = (): CollectibleOrderView =>
  orderView({
    paid: 400,
    balance: 578,
    state: "partial",
    paymentStatus: "PARTIAL",
  });

export const abonoResult: CollectionResult = {
  kind: "abono",
  orderId: "order-1",
  amount: 400,
  method: "cash",
  balance: 578,
};
