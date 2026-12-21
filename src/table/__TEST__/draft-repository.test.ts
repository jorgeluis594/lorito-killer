import { beforeEach, expect, test, vi } from "vitest";

const db = vi.hoisted(() => ({
  session: vi.fn(),
  updateSession: vi.fn(),
  products: vi.fn(),
  updateOrder: vi.fn(),
  assignments: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  default: () => ({ $transaction: db.transaction }),
}));
vi.mock("../db_repository", () => ({ findActiveSession: vi.fn() }));
import { Prisma } from "@prisma/client";
import { updateTableDraft } from "../draft-repository";
import { TableDraftSchema } from "../schemas";

const input = {
  companyId: "company-a",
  userId: "waiter-a",
  sessionId: "session-a",
  revision: 2,
} as const;
const session = () => ({
  id: "session-a",
  tableId: "table-a",
  waiterId: "waiter-a",
  draftRevision: 2,
  status: "OPEN",
  draft: [{ productId: "food", quantity: 2, notes: "Sin cebolla" }],
  order: {
    id: "order-a",
    status: "PENDING",
    orderItems: [],
    payments: [],
    documents: [],
  },
});

beforeEach(() => {
  vi.resetAllMocks();
  db.transaction.mockImplementation(async (callback) =>
    callback({
      tableSession: { findFirst: db.session, updateMany: db.updateSession },
      product: { findMany: db.products },
      productModifier: { findMany: db.assignments },
      order: { update: db.updateOrder },
    }),
  );
  db.session.mockResolvedValue(session());
  db.updateSession.mockResolvedValue({ count: 1 });
  db.products.mockResolvedValue([
    { id: "food", name: "Lomo", price: 25.5, productType: "SERVICE_PRODUCT" },
  ]);
  db.assignments.mockResolvedValue([]);
});

test("reads the protected draft without consuming it", async () => {
  expect(await updateTableDraft({ ...input, operation: "read" })).toEqual({
    success: true,
    data: {
      revision: 2,
      tableId: "table-a",
      items: [
        { productId: "food", quantity: 2, notes: "Sin cebolla", modifiers: [] },
      ],
    },
  });
  expect(db.updateSession).not.toHaveBeenCalled();
});

test("rejects a stale draft revision", async () => {
  db.session.mockResolvedValue({ ...session(), draftRevision: 3 });
  expect(
    (await updateTableDraft({ ...input, operation: "read" })).success,
  ).toBe(false);
});

test("saves an empty draft", async () => {
  expect(
    (await updateTableDraft({ ...input, operation: "save", items: [] }))
      .success,
  ).toBe(true);
  expect(db.updateSession).toHaveBeenCalledOnce();
});

test("release frees an empty table opened by another waiter", async () => {
  db.session.mockResolvedValue({
    ...session(),
    draft: [],
    waiterId: "waiter-b",
  });
  expect(
    (await updateTableDraft({ ...input, operation: "release" })).success,
  ).toBe(true);
  expect(db.updateSession.mock.calls[0][0].data.status).toBe("CANCELLED");
  expect(db.updateOrder).toHaveBeenCalledOnce();
});

test("leaving an empty delivery keeps it open", async () => {
  db.session.mockResolvedValue({ ...session(), tableId: null, draft: [] });
  expect(
    (await updateTableDraft({ ...input, operation: "leave" })).success,
  ).toBe(true);
  expect(db.updateSession).not.toHaveBeenCalled();
  expect(db.updateOrder).not.toHaveBeenCalled();
});

test("release rejects a table with products", async () => {
  expect(
    (await updateTableDraft({ ...input, operation: "release" })).success,
  ).toBe(false);
  db.session.mockResolvedValue({
    ...session(),
    draft: [],
    order: { ...session().order, orderItems: [{ id: "item" }] },
  });
  expect(
    (await updateTableDraft({ ...input, operation: "release" })).success,
  ).toBe(false);
  expect(db.updateSession).not.toHaveBeenCalled();
});

test("release ignores round items cancelled to quantity 0", async () => {
  db.session.mockResolvedValue({ ...session(), draft: [] });
  expect(
    (await updateTableDraft({ ...input, operation: "release" })).success,
  ).toBe(true);
  expect(db.session.mock.calls[0][0].include.order.include.orderItems).toEqual({
    where: { quantity: { gt: 0 } },
  });
});

test("draft validation rejects malformed quantities and long notes", () => {
  const base = {
    sessionId: "11111111-1111-4111-8111-111111111111",
    revision: 0,
  };
  for (const quantity of [0, -1, 1.2, NaN]) {
    expect(
      TableDraftSchema.safeParse({
        ...base,
        items: [{ productId: "a", quantity }],
      }).success,
    ).toBe(false);
  }
  expect(
    TableDraftSchema.safeParse({
      ...base,
      items: [{ productId: "a", quantity: 1, notes: "x".repeat(201) }],
    }).success,
  ).toBe(false);
});

const serializationConflict = () =>
  Object.assign(new Error("conflict"), { code: "P2034" });

test("reintenta un conflicto de serialización y guarda el borrador si la revisión no cambió", async () => {
  db.transaction.mockRejectedValueOnce(serializationConflict());
  db.transaction.mockImplementationOnce(async (callback) =>
    callback({
      tableSession: { findFirst: db.session, updateMany: db.updateSession },
      product: { findMany: db.products },
      productModifier: { findMany: db.assignments },
      order: { update: db.updateOrder },
    }),
  );
  const result = await updateTableDraft({
    ...input,
    operation: "save",
    items: [],
  });
  expect(result.success).toBe(true);
  expect(db.transaction).toHaveBeenCalledTimes(2);
});

test("tras tres conflictos de serialización responde que el pedido cambió", async () => {
  db.transaction.mockRejectedValue(serializationConflict());
  const result = await updateTableDraft({
    ...input,
    operation: "save",
    items: [],
  });
  expect(result).toMatchObject({
    success: false,
    message: expect.stringContaining("cambió en otro dispositivo"),
  });
  expect(db.transaction).toHaveBeenCalledTimes(3);
});

test("responde SessionClosed al liberar una sesión que otro dispositivo cerró", async () => {
  db.session
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...session(), tableId: null, current: null });
  expect(
    await updateTableDraft({ ...input, operation: "release" }),
  ).toMatchObject({ success: false, type: "SessionClosed" });
  expect(db.updateSession).not.toHaveBeenCalled();
});

test("responde SessionUnavailable cuando la sesión no existe o es de otra empresa", async () => {
  db.session.mockResolvedValue(null);
  expect(
    await updateTableDraft({ ...input, operation: "release" }),
  ).toMatchObject({ success: false, type: "SessionUnavailable" });
  // La relectura filtra por empresa: otra empresa no devuelve nada.
  expect(db.session.mock.calls[1][0].where).toMatchObject({
    id: "session-a",
    companyId: "company-a",
  });
});

test("responde SessionChanged al liberar con una revisión vieja", async () => {
  db.session.mockResolvedValue({ ...session(), draftRevision: 3, draft: [] });
  expect(
    await updateTableDraft({ ...input, operation: "release" }),
  ).toMatchObject({ success: false, type: "SessionChanged" });
});

test("responde SessionChanged cuando otro dispositivo ganó la escritura o los reintentos se agotan", async () => {
  db.updateSession.mockResolvedValue({ count: 0 });
  expect(
    await updateTableDraft({ ...input, operation: "save", items: [] }),
  ).toMatchObject({ success: false, type: "SessionChanged" });
  db.transaction.mockRejectedValue(serializationConflict());
  expect(
    await updateTableDraft({ ...input, operation: "save", items: [] }),
  ).toMatchObject({ success: false, type: "SessionChanged" });
});

test("responde OrderLocked en una orden cobrada con la revisión al día", async () => {
  db.session.mockResolvedValue({
    ...session(),
    order: { ...session().order, payments: [{ id: "payment" }] },
  });
  expect(
    await updateTableDraft({ ...input, operation: "save", items: [] }),
  ).toMatchObject({
    success: false,
    type: "OrderLocked",
    message: "Esta mesa ya no admite cambios en el pedido.",
  });
});

test("responde SessionHasProducts y conserva el texto de mesa al liberar con productos", async () => {
  expect(
    await updateTableDraft({ ...input, operation: "release" }),
  ).toMatchObject({
    success: false,
    type: "SessionHasProducts",
    message: "La mesa tiene productos y no se puede liberar.",
  });
});

test("una mesa cambiada conserva el texto «La mesa cambió en otro dispositivo…»", async () => {
  db.session.mockResolvedValue({ ...session(), draftRevision: 3 });
  expect(
    await updateTableDraft({ ...input, operation: "release" }),
  ).toMatchObject({
    message: expect.stringContaining("La mesa cambió en otro dispositivo"),
  });
});

// «Extra queso» +3.00 (opción implícita) asignado a «Lomo»; «Ají» desactivado.
const CHEESE = "11111111-1111-4111-8111-1111111111aa";
const AJI = "11111111-1111-4111-8111-1111111111bb";
const assignment = (
  id: string,
  name: string,
  cost: number,
  modifier: { active?: boolean } = {},
) => ({
  productId: "food",
  modifierId: id,
  sortOrder: 0,
  modifier: {
    id,
    companyId: "company-a",
    name,
    minSelect: 0,
    maxSelect: 1,
    active: modifier.active ?? true,
    sortOrder: 0,
    externalRef: null,
    options: [
      {
        id: `${id}-opt`,
        name,
        cost: new Prisma.Decimal(cost),
        implicit: true,
        active: true,
        sortOrder: 0,
        externalRef: null,
      },
    ],
  },
});
const saved = () => db.updateSession.mock.calls[0][0].data.draft;
const save = (items: unknown[]) =>
  updateTableDraft({ ...input, operation: "save", items: items as never });

test("guarda precio, huella y copia leídos del catálogo y no el precio del cliente [P13]", async () => {
  db.assignments.mockResolvedValue([assignment(CHEESE, "Extra queso", 3)]);
  const result = await save([
    {
      productId: "food",
      quantity: 1,
      productPrice: 1,
      modifiers: [{ modifierId: CHEESE, quantity: 1 }],
    },
  ]);
  expect(result.success).toBe(true);
  expect(saved()).toEqual([
    expect.objectContaining({
      productId: "food",
      productName: "Lomo",
      productPrice: 28.5,
      modifiersKey: `${CHEESE}-opt:1`,
      modifiers: [
        expect.objectContaining({ modifierName: "Extra queso", cost: 3 }),
      ],
      selections: [{ modifierId: CHEESE, quantity: 1 }],
    }),
  ]);
});

test("fusiona líneas iguales con las notas unidas y deja aparte las de otra huella [P14, P15]", async () => {
  db.assignments.mockResolvedValue([assignment(CHEESE, "Extra queso", 3)]);
  await save([
    { productId: "food", quantity: 1, notes: "bien helada" },
    { productId: "food", quantity: 1, notes: "sin hielo" },
    {
      productId: "food",
      quantity: 1,
      modifiers: [{ modifierId: CHEESE, quantity: 1 }],
    },
  ]);
  expect(saved()).toEqual([
    expect.objectContaining({ quantity: 2, notes: "bien helada · sin hielo" }),
    expect.objectContaining({ quantity: 1, productPrice: 28.5 }),
  ]);
});

test("una nota unida de 201 caracteres responde LineRejected con el índice y no guarda", async () => {
  const result = await save([
    { productId: "food", quantity: 1, notes: "a".repeat(100) },
    { productId: "food", quantity: 1, notes: "b".repeat(98) },
  ]);
  expect(result).toMatchObject({
    success: false,
    type: "LineRejected",
    lineIndex: 1,
  });
  expect(db.updateSession).not.toHaveBeenCalled();
});

test("no rechaza una opción desactivada: guarda las elecciones con el precio de lo que sí existe", async () => {
  db.assignments.mockResolvedValue([
    assignment(CHEESE, "Extra queso", 3),
    assignment(AJI, "Ají", 1, { active: false }),
  ]);
  const result = await save([
    {
      productId: "food",
      quantity: 1,
      modifiers: [
        { modifierId: CHEESE, quantity: 1 },
        { modifierId: AJI, quantity: 1 },
      ],
    },
  ]);
  expect(result.success).toBe(true);
  expect(saved()).toEqual([
    expect.objectContaining({
      productPrice: 28.5,
      selections: [
        { modifierId: CHEESE, quantity: 1 },
        { modifierId: AJI, quantity: 1 },
      ],
      modifiers: [expect.objectContaining({ modifierName: "Extra queso" })],
    }),
  ]);
});

test("una línea ya guardada que deja de valorarse conserva su último precio y copia", async () => {
  const previous = {
    productId: "food",
    productName: "Lomo",
    productPrice: 31,
    quantity: 1,
    notes: "",
    modifiersKey: `${AJI}-opt:1`,
    modifiers: [{ modifierName: "Ají", cost: 5.5 }],
    selections: [{ modifierId: AJI, quantity: 1 }],
  };
  db.session.mockResolvedValue({ ...session(), draft: [previous] });
  db.assignments.mockResolvedValue([
    assignment(AJI, "Ají", 1, { active: false }),
  ]);
  await save([
    {
      productId: "food",
      quantity: 2,
      modifiers: [{ modifierId: AJI, quantity: 1 }],
    },
  ]);
  expect(saved()).toEqual([
    expect.objectContaining({
      quantity: 2,
      productPrice: 31,
      modifiers: previous.modifiers,
    }),
  ]);
});

test("las lecturas del guardado van en lote: un modificador de otra empresa no se asigna", async () => {
  await save([
    { productId: "food", quantity: 1 },
    { productId: "food", quantity: 2, notes: "x" },
  ]);
  expect(db.assignments).toHaveBeenCalledOnce();
  expect(db.assignments.mock.calls[0][0].where).toMatchObject({
    companyId: "company-a",
  });
  // Sin selecciones asignadas, una elección ajena se guarda sin valor.
  await save([
    {
      productId: "food",
      quantity: 1,
      modifiers: [{ modifierId: CHEESE, quantity: 1 }],
    },
  ]);
  expect(db.updateSession.mock.calls[1][0].data.draft).toEqual([
    expect.objectContaining({ productPrice: 25.5, modifiers: [] }),
  ]);
});

test("un borrador viejo sin modifiers se lee y se envía sin modificadores [P13]", async () => {
  const read = await updateTableDraft({ ...input, operation: "read" });
  expect(read).toMatchObject({
    success: true,
    data: { items: [expect.objectContaining({ modifiers: [] })] },
  });
});

test("el esquema completa modifiers vacío y limita las elecciones", () => {
  const base = {
    sessionId: "11111111-1111-4111-8111-111111111111",
    revision: 0,
  };
  const parsed = TableDraftSchema.parse({
    ...base,
    items: [{ productId: "a", quantity: 1 }],
  });
  expect(parsed.items?.[0].modifiers).toEqual([]);
  const pick = { modifierId: CHEESE, quantity: 1 };
  expect(
    TableDraftSchema.safeParse({
      ...base,
      items: [{ productId: "a", quantity: 1, modifiers: Array(21).fill(pick) }],
    }).success,
  ).toBe(false);
  expect(
    TableDraftSchema.safeParse({
      ...base,
      items: [
        {
          productId: "a",
          quantity: 1,
          modifiers: [{ modifierId: CHEESE, quantity: 11 }],
        },
      ],
    }).success,
  ).toBe(false);
});
