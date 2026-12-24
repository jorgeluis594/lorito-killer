import type { Customer, NaturalCustomer } from "@/customer/types";
import type { DocumentType } from "@/document/types";
import type { response } from "@/lib/types";

export const NAME_ONLY_MIN_LENGTH = 3;
export const NAME_ONLY_MAX_LENGTH = 200;

/**
 * Cliente que solo lleva un nombre para el comprobante: no tiene documento y
 * todavía no existe en la base de datos (sin `id`) hasta que se crea la venta.
 */
export const buildNameOnlyCustomer = (
  rawName: string,
): response<NaturalCustomer> => {
  const fullName = String(rawName ?? "")
    .replace(/\s+/g, " ")
    .trim();

  if (fullName.length < NAME_ONLY_MIN_LENGTH) {
    return {
      success: false,
      message: `El nombre debe tener al menos ${NAME_ONLY_MIN_LENGTH} caracteres`,
    };
  }

  if (fullName.length > NAME_ONLY_MAX_LENGTH) {
    return {
      success: false,
      message: `El nombre no puede superar los ${NAME_ONLY_MAX_LENGTH} caracteres`,
    };
  }

  return {
    success: true,
    data: { _branch: "NaturalCustomer", id: "", companyId: "", fullName },
  };
};

type ResolveOrderCustomerDeps = {
  createNameOnlyCustomer: (
    fullName: string,
  ) => Promise<response<NaturalCustomer>>;
};

/**
 * Devuelve el cliente con el que se guarda la venta. Un cliente ya registrado
 * pasa tal cual; uno sin `id` solo puede ser un nombre para nota de venta o
 * boleta, y se guarda en ese momento.
 */
export const resolveOrderCustomer = async (
  customer: Customer | undefined,
  documentType: DocumentType,
  { createNameOnlyCustomer }: ResolveOrderCustomerDeps,
): Promise<response<Customer | undefined>> => {
  if (!customer || customer.id) return { success: true, data: customer };

  if (documentType === "invoice" || customer._branch !== "NaturalCustomer") {
    return {
      success: false,
      message: "La factura requiere un cliente registrado con RUC",
    };
  }

  const nameOnlyCustomer = buildNameOnlyCustomer(customer.fullName);
  if (!nameOnlyCustomer.success) return nameOnlyCustomer;

  return createNameOnlyCustomer(nameOnlyCustomer.data.fullName);
};
