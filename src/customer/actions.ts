"use server";

import {
  type Customer,
  type CustomerDocumentType,
  RUC,
} from "@/customer/types";
import { response } from "@/lib/types";
import {
  createCustomer as persistCustomer,
  findByDocumentNumber,
} from "@/customer/db_repository";
import gatewayCreator from "@/document/factpro/gateway";
import { getSession } from "@/lib/auth";
import { getBillingCredentialsFor } from "@/document/db_repository";
import { log } from "@/lib/log";
import { protectedAction } from "@/authorization/server";
import {
  lookupCustomerDocument,
  type CustomerLookupInput,
} from "@/customer/use-cases/lookup-customer-document";

export const createCustomer = async (
  customer: Customer,
): Promise<response<Customer>> => {
  const { user } = await getSession();
  if (!user) return { success: false, message: "Unauthenticated user" };

  const responseFind = await findByDocumentNumber(
    user.companyId,
    String(customer.documentNumber),
  );

  if (responseFind.success) {
    log.info("Customer is already registered", { customer, responseFind });
    return { success: false, message: "Cliente ya registrado." };
  }

  return persistCustomer({ ...customer, companyId: user.companyId });
};

export const searchCustomer = async (
  documentNumber: string,
  customerDocumentType: CustomerDocumentType,
): Promise<response<Customer>> => {
  const session = await getSession();
  if (!session.user) {
    return { success: false, message: "Unauthenticated user" };
  }
  const billingCredentialsResponse = await getBillingCredentialsFor(
    session.user.companyId,
  );
  if (!billingCredentialsResponse.success) {
    return billingCredentialsResponse;
  }

  const responseFind = await findByDocumentNumber(
    session.user.companyId,
    documentNumber,
  );

  if (responseFind.success) {
    log.info("Customer is already registered", {
      documentNumber,
      responseFind,
    });
    return { success: false, message: "Cliente ya registrado." };
  }

  const { fetchCustomerByRuc, fetchCustomerByDNI } = gatewayCreator({
    customerSearchToken: billingCredentialsResponse.data.customerSearchToken,
  });

  const fetchFunction =
    customerDocumentType === RUC ? fetchCustomerByRuc : fetchCustomerByDNI;

  const response = await fetchFunction(documentNumber);

  if (!response.success) {
    log.error("fetch_customer_failed", {
      documentNumber,
      response,
      fetchFunction: fetchFunction.name,
    });
    return { success: false, message: "No se encontro al cliente" };
  }

  return response;
};

export const lookupCustomerDocumentAction = protectedAction(
  { roles: ["ADMIN", "WAITER", "CASHIER"] },
  async (user, input: CustomerLookupInput) => {
    if (input?.documentType !== "DNI" && input?.documentType !== "RUC") {
      return { success: false, message: "Tipo de documento no válido." };
    }
    const credentials = await getBillingCredentialsFor(user.companyId);
    if (!credentials.success) return credentials;
    const { fetchCustomerByRuc, fetchCustomerByDNI } = gatewayCreator({
      customerSearchToken: credentials.data.customerSearchToken,
    });
    const result = await lookupCustomerDocument(
      {
        documentType: input.documentType,
        documentNumber: String(input.documentNumber ?? ""),
      },
      {
        findLocal: (documentNumber) =>
          findByDocumentNumber(user.companyId, documentNumber),
        fetchByRuc: fetchCustomerByRuc,
        fetchByDni: fetchCustomerByDNI,
      },
    );
    if (!result.success) {
      log.info("customer_document_lookup_not_found", {
        companyId: user.companyId,
        documentType: input.documentType,
      });
    }
    return result;
  },
);
