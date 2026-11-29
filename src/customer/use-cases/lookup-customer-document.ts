import type {
  BusinessCustomer,
  Customer,
  NaturalCustomer,
} from "@/customer/types";
import type { response } from "@/lib/types";

export type CustomerLookupDocumentType = "DNI" | "RUC";

export type CustomerLookupInput = {
  documentType: CustomerLookupDocumentType;
  documentNumber: string;
};

export type CustomerLookupResult = {
  legalName: string;
  address: string;
  source: "local" | "provider";
};

export type CustomerLookupDeps = {
  findLocal: (documentNumber: string) => Promise<response<Customer>>;
  fetchByRuc: (documentNumber: string) => Promise<response<BusinessCustomer>>;
  fetchByDni: (documentNumber: string) => Promise<response<NaturalCustomer>>;
};

export const NOT_FOUND_MESSAGE =
  "No se encontraron datos para este documento. Ingrésalos manualmente.";

const formats: Record<CustomerLookupDocumentType, RegExp> = {
  DNI: /^\d{8}$/,
  RUC: /^\d{11}$/,
};

const nameOf = (customer: Customer) =>
  (customer._branch === "BusinessCustomer"
    ? customer.legalName
    : customer.fullName
  )?.trim() ?? "";

const matchesType = (
  customer: Customer,
  documentType: CustomerLookupDocumentType,
) =>
  documentType === "RUC"
    ? customer._branch === "BusinessCustomer"
    : customer._branch === "NaturalCustomer" &&
      customer.documentType !== "carnet_extranjeria";

/**
 * Finds a customer's name and address by DNI or RUC: first among the company's
 * own customers, then at the provider. Never fails hard; the caller keeps
 * manual entry when nothing is found.
 */
export async function lookupCustomerDocument(
  input: CustomerLookupInput,
  deps: CustomerLookupDeps,
): Promise<response<CustomerLookupResult>> {
  const documentNumber = input.documentNumber.trim();
  if (!formats[input.documentType]?.test(documentNumber)) {
    return {
      success: false,
      message:
        input.documentType === "RUC"
          ? "El RUC debe tener 11 dígitos."
          : "El DNI debe tener 8 dígitos.",
    };
  }

  try {
    const local = await deps.findLocal(documentNumber);
    if (
      local.success &&
      matchesType(local.data, input.documentType) &&
      nameOf(local.data)
    ) {
      return {
        success: true,
        data: {
          legalName: nameOf(local.data),
          address: local.data.address?.trim() ?? "",
          source: "local",
        },
      };
    }
  } catch {
    // A failing local lookup must not block the provider lookup.
  }

  try {
    const remote =
      input.documentType === "RUC"
        ? await deps.fetchByRuc(documentNumber)
        : await deps.fetchByDni(documentNumber);
    if (!remote.success || !nameOf(remote.data)) {
      return { success: false, message: NOT_FOUND_MESSAGE };
    }
    return {
      success: true,
      data: {
        legalName: nameOf(remote.data),
        address: remote.data.address?.trim() ?? "",
        source: "provider",
      },
    };
  } catch {
    return { success: false, message: NOT_FOUND_MESSAGE };
  }
}
