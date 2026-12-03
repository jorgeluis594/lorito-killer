import { BusinessCustomer, Customer, NaturalCustomer } from "./types";
import type { DocumentType } from "@/document/types";

export function isBusinessCustomer(
  customer: Customer,
): customer is BusinessCustomer {
  return customer._branch === "BusinessCustomer";
}

export function isNaturalCustomer(
  customer: Customer,
): customer is NaturalCustomer {
  return customer._branch === "NaturalCustomer";
}

export function fullName(customer: Customer): string {
  if (isBusinessCustomer(customer)) {
    return customer.legalName;
  } else {
    return customer.fullName;
  }
}

/**
 * Which customers each sales document accepts: an invoice needs a company
 * (RUC), a receipt accepts a person or a company, and a ticket only a person.
 */
export function customerAllowedForDocument(
  customer: Customer,
  documentType: DocumentType,
): boolean {
  if (documentType === "receipt") return true;
  return documentType === "invoice"
    ? isBusinessCustomer(customer)
    : isNaturalCustomer(customer);
}
