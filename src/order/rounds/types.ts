import type { ModifierSelectionInput } from "@/modifier/types";

export type RoundLineInput = {
  productId: string;
  quantity: number;
  notes?: string;
  /** Elecciones del cliente; ausentes en un borrador viejo (= sin modificadores). */
  modifiers?: ModifierSelectionInput[];
};

export type OrderRoundView = {
  id: string;
  number: number;
  responsible: { id: string; name: string | null };
  createdAt: Date;
  items: Array<{
    id: string;
    productName: string;
    quantity: number;
    cancelledQuantity: number;
    currentQuantity: number;
    notes: string | null;
    kitchen: { id: string; name: string } | null;
  }>;
};

export type SendRoundResult = {
  orderId: string;
  roundId: string;
  number: number;
  tableId: string | null;
  printJobIds: string[];
};
