import { response } from "@/lib/types";
import { Order, OrderWithBusinessCustomer } from "@/order/types";
import type {
  Document,
  Invoice,
  Receipt,
  Ticket,
  DocumentType,
  BillingCredentials,
} from "@/document/types";
import { hasBusinessCustomer } from "@/order/utils";
import type { Customer } from "@/customer/types";
import { findCustomer as findCustomerById } from "@/customer/db_repository";
import { withDocumentCustomer } from "@/document/use_cases/with-document-customer";
import { errorResponse } from "@/lib/utils";
import { log } from "@/lib/log";
import type { Company } from "@/company/types";
import {
  documentDetailsForNotification,
  notifyDocumentFailure,
} from "@/document/notifications";

export interface DocumentMetadata {
  serialNumber: string;
  documentNumber: number;
  establishmentCode: string;
}

export interface DocumentGateway {
  createInvoice: (
    order: OrderWithBusinessCustomer,
    documentMetadata: DocumentMetadata,
  ) => Promise<response<Invoice>>;
  createReceipt: (
    order: Order,
    documentMetadata: DocumentMetadata,
  ) => Promise<response<Receipt>>;
  createTicket: (
    order: Order,
    documentMetadata: Omit<DocumentMetadata, "establishmentCode">,
  ) => Promise<response<Ticket>>;
}

interface Repository {
  updateDocument: (
    documentId: string,
    data: {
      xml?: string;
      qr?: string;
      hash?: string;
      issuedToTaxEntity?: boolean;
      issuedAt?: Date;
    }
  ) => Promise<response<Document>>;
  findDocument: (documentId: string) => Promise<response<Document>>;
  getOrder: (orderId: string, companyId: string) => Promise<response<Order>>;
  /** Cliente del comprobante; por defecto, el repositorio de clientes. */
  findCustomer?: (
    id: string,
    companyId?: string,
  ) => Promise<response<Customer>>;
}

type BillingSettings = Omit<
  BillingCredentials,
  "billingToken" | "customerSearchToken"
>;

type SendToTaxEntityOptions = {
  notifyOnFailure?: boolean;
};

const serverError = errorResponse(
  "Error al enviar el documento a la entidad tributaria",
);

type TaxEntityFailureResponse = Extract<
  response<Document>,
  { success: false }
> & {
  rawResponseBody?: string;
  responseStatus?: number;
  responseContentType?: string | null;
};

const taxEntityFailureLogData = (
  taxEntityResponse: Extract<response<Document>, { success: false }>,
) => {
  const response = taxEntityResponse as TaxEntityFailureResponse;

  return {
    ...(response.rawResponseBody !== undefined && {
      response_body: response.rawResponseBody,
    }),
    ...(response.responseStatus !== undefined && {
      response_status: response.responseStatus,
    }),
    ...(response.responseContentType !== undefined && {
      response_content_type: response.responseContentType,
    }),
  };
};

export const sendToTaxEntity = async (
  documentGateway: DocumentGateway,
  repository: Repository,
  documentId: string,
  billingConfig: BillingSettings & { billingToken?: string },
  company?: Company,
  options: SendToTaxEntityOptions = {},
): Promise<response<Document>> => {
  const notifyOnFailure = options.notifyOnFailure ?? true;

  // Get the document and order
  const documentResponse = await repository.findDocument(documentId);
  if (!documentResponse.success) {
    log.error("document_not_found", { documentId });
    return serverError;
  }

  const document = documentResponse.data;
  if (document.issuedToTaxEntity) {
    log.info("document_already_sent_to_tax_entity", { documentId });
    return documentResponse;
  }

  const orderResponse = await repository.getOrder(document.orderId, document.companyId);
  if (!orderResponse.success) {
    log.error("order_not_found", { orderId: document.orderId, documentId });
    return serverError;
  }

  // El comprobante de un pedido por cobrar puede llevar otro cliente que el pedido.
  const order = await withDocumentCustomer(
    orderResponse.data,
    document,
    repository.findCustomer ?? findCustomerById,
  );

  const documentMetadata = {
    serialNumber: document.series,
    documentNumber: parseInt(document.number),
    establishmentCode: billingConfig.establishmentCode || "",
  };

  const { establishmentCode, ...restMetadata } = documentMetadata;

  let taxEntityResponse: response<Document>;

  try {
    switch (document.documentType) {
      case "ticket":
        taxEntityResponse = await documentGateway.createTicket(order, restMetadata);
        log.info("ticket_sent_to_tax_entity", { order, documentMetadata, taxEntityResponse });
        break;
      case "receipt":
        if (!establishmentCode) {
          return serverError;
        }

        taxEntityResponse = await documentGateway.createReceipt(order, {
          ...restMetadata,
          establishmentCode,
        });
        log.info("receipt_sent_to_tax_entity", { order, documentMetadata, taxEntityResponse });
        break;
      case "invoice":
        if (!hasBusinessCustomer(order)) {
          return {
            success: false,
            message: "El cliente debe ser empresa",
          };
        }

        if (!establishmentCode) {
          return serverError;
        }

        taxEntityResponse = await documentGateway.createInvoice(order, {
          ...restMetadata,
          establishmentCode,
        });

        log.info("invoice_sent_to_tax_entity", { order, documentMetadata, taxEntityResponse });
        break;
      default:
        throw new Error("Invalid document type");
    }

    if (!taxEntityResponse.success) {
      log.error("tax_entity_submission_failed", { 
        documentId, 
        documentType: document.documentType,
        error: taxEntityResponse.message,
        ...taxEntityFailureLogData(taxEntityResponse),
      });
      if (notifyOnFailure) {
        await notifyDocumentFailure({
          event: "factpro_submission_failed",
          company,
          ...documentDetailsForNotification(document),
          cause: taxEntityResponse.message,
        });
      }

      return serverError;
    }

    // Update document with tax entity response data
    const updateData: {
      xml?: string;
      qr?: string;
      hash?: string;
      issuedToTaxEntity: boolean;
      issuedAt: Date;
    } = {
      issuedToTaxEntity: true,
      issuedAt: new Date(),
    };

    // Only add QR and hash and xml for billable documents
    if (document.documentType !== "ticket" && 'qr' in taxEntityResponse.data) {
      updateData.qr = taxEntityResponse.data.qr;
      updateData.hash = taxEntityResponse.data.hash;
      updateData.xml = taxEntityResponse.data.xml;
    }

    const updatedDocumentResponse = await repository.updateDocument(documentId, updateData);
    if (!updatedDocumentResponse.success) {
      log.error("document_update_failed", { documentId, updateData });
      if (notifyOnFailure) {
        await notifyDocumentFailure({
          event: "document_update_failed",
          company,
          ...documentDetailsForNotification(document),
          cause: updatedDocumentResponse.message,
        });
      }

      return serverError;
    }

    log.info("document_successfully_sent_to_tax_entity", { 
      documentId, 
      documentType: document.documentType,
      issuedAt: updateData.issuedAt 
    });

    return updatedDocumentResponse;

  } catch (error: any) {
    const errorMessage = error instanceof Error ? error.message : String(error);

    log.error("tax_entity_submission_error", { 
      documentId, 
      error: errorMessage 
    });
    if (notifyOnFailure) {
      await notifyDocumentFailure({
        event: "tax_entity_submission_error",
        company,
        ...documentDetailsForNotification(document),
        cause: errorMessage,
      });
    }

    return serverError;
  }
};
