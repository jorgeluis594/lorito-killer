import { Order, OrderWithBusinessCustomer } from "@/order/types";
import { ErrorResponse, successResponse, response } from "@/lib/types";
import {
  Invoice,
  Receipt,
  Ticket,
  Document,
  RegisteredTicket,
  RegisteredInvoince,
  RegisteredReceipt,
} from "@/document/types";
import {
  FactproCancelResponse,
  FactproDocument,
  FactproDocumentItem,
  FactproResponse,
} from "@/document/factpro/types";
import { log } from "@/lib/log";
import {
  BusinessCustomer,
  CARNET_EXTRANJERIA,
  Customer,
  NaturalCustomer,
} from "@/customer/types";
import { isBusinessCustomer } from "@/customer/utils";
import {
  DocumentGateway,
  DocumentMetadata,
} from "@/document/use_cases/create-document";
import { formatInTimeZone } from "date-fns-tz";
import { div, errorResponse } from "@/lib/utils";
import { update as updateDocument } from "@/document/db_repository";
import { isInvoice, isReceipt } from "@/document/utils";
import {
  buildDocumentLines,
  documentItemText,
  truncateDocumentItemText,
  type DocumentLine,
} from "@/document/document-lines";

const url = process.env.FACTPRO_URL;

const factproEndpoint = (path: "documentos" | "anular") => {
  if (!url) return `/${path}`;
  return `${url.replace(/\/$/, "")}/${path}`;
};

const FACTPRO_DOCUMENT_ERROR = "Error al crear el documento en FactPro";

type FactproDocumentErrorResponse = ErrorResponse & {
  rawResponseBody?: string;
  responseStatus?: number;
  responseContentType?: string | null;
};

type FactproDocumentResponse =
  | successResponse<FactproResponse>
  | FactproDocumentErrorResponse;

const factproDocumentErrorResponse = (
  message: string,
  res: Response,
  responseBody: string,
): FactproDocumentErrorResponse => ({
  success: false,
  message,
  rawResponseBody: responseBody,
  responseStatus: res.status,
  responseContentType: res.headers.get("content-type"),
});

const GENERIC_CUSTOMER_DOCUMENT_NUMBER = "11111111";

function clientParamsBuilder(
  customer: Customer | undefined,
): FactproDocument["cliente"] {
  if (!customer) {
    return {
      cliente_tipo_documento: "1",
      cliente_numero_documento: GENERIC_CUSTOMER_DOCUMENT_NUMBER,
      cliente_denominacion: "Clientes Varios",
      codigo_pais: "PE",
      ubigeo: "",
      cliente_direccion: "-",
      cliente_telefono: "",
      cliente_email: "",
    };
  }

  if (isBusinessCustomer(customer)) {
    return {
      cliente_tipo_documento: "6",
      cliente_numero_documento: customer.documentNumber,
      cliente_denominacion: customer.legalName,
      codigo_pais: "PE",
      ubigeo: customer.geoCode,
      cliente_direccion: customer.address,
      cliente_email: customer.email,
      cliente_telefono: customer.phoneNumber,
    };
  }

  const clienteTipoDocumento =
    customer.documentType === CARNET_EXTRANJERIA ? "4" : "1";

  return {
    cliente_tipo_documento: clienteTipoDocumento,
    // Un cliente sin documento (solo nombre) viaja con el documento del
    // cliente general y su propio nombre.
    cliente_numero_documento:
      customer.documentNumber || GENERIC_CUSTOMER_DOCUMENT_NUMBER,
    cliente_denominacion: customer.fullName,
    codigo_pais: "PE",
    ubigeo: customer.geoCode || "",
    cliente_direccion: customer.address || "-",
    cliente_email: customer.email || "",
    cliente_telefono: customer.phoneNumber || "",
  };
}

const sendDocument = async (
  body: FactproDocument,
  orderId: string,
  token: string,
): Promise<FactproDocumentResponse> => {
  const startDate = new Date();
  const endpoint = factproEndpoint("documentos");
  log.info("sending_factpro_document", { orderId, document: body });
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const responseBody = await res.text();

  let resJson: FactproResponse;
  try {
    resJson = JSON.parse(responseBody) as FactproResponse;
  } catch {
    log.error("factpro_document_processed", {
      status: "error",
      document: body,
      orderId,
      time: new Date().getTime() - startDate.getTime(),
      response_body: responseBody,
      error: "format_error",
    });

    return factproDocumentErrorResponse(
      "FactPro devolvió una respuesta no JSON",
      res,
      responseBody,
    );
  }

  if (res.ok && resJson.success) {
    log.info("factpro_document_processed", {
      status: "success",
      document: body,
      orderId,
      time: new Date().getTime() - startDate.getTime(),
    });
    return {
      success: true,
      data: resJson,
    };
  }

  const errorMessage =
    (resJson.success ? undefined : resJson.message) || FACTPRO_DOCUMENT_ERROR;

  log.error("factpro_document_processed", {
    status: "error",
    document: body,
    orderId,
    time: new Date().getTime() - startDate.getTime(),
    response_body: responseBody,
    error: errorMessage,
    factpro_response: resJson,
  });
  return factproDocumentErrorResponse(errorMessage, res, responseBody);
};

const lineToDocumentItem = (line: DocumentLine): FactproDocumentItem => {
  const item: FactproDocumentItem = {
    unidad: line.unit,
    codigo: line.sku || "",
    descripcion: truncateDocumentItemText(documentItemText(line)),
    cantidad: line.quantity,
    valor_unitario: line.unitPrice,
    precio_unitario: line.unitPrice,
    codigo_producto_sunat: "",
    codigo_producto_gsl: "",
    tipo_tax: "20", // Exonerado - Operación Onerosa
    total_base_tax: line.total,
    porcentaje_tax: 0,
    total_tax: 0,
    total: line.total,
  };

  if (line.discountAmount) {
    item.descuentos = {
      codigo: "00",
      descripcion: "Descuento",
      porcentaje: line.netTotal
        ? parseFloat(div(line.discountAmount)(line.netTotal).toFixed(4))
        : 0,
      monto: line.discountAmount,
      base: line.netTotal,
    };
  }

  return item;
};

const orderTotals = (order: Order) => ({
  netTotal: order.netTotal,
  totalTax: 0,
  total: order.total,
  discountAmount: order.discount ? order.discountAmount : 0,
});

const globalDiscountParams = (
  order: Order,
): FactproDocument["totales"]["descuentos"] =>
  order.discount
    ? {
        codigo: "02",
        descripcion: "Descuento general",
        porcentaje: order.netTotal
          ? div(order.discountAmount)(order.netTotal)
          : 0,
        monto: order.discountAmount,
        base: order.netTotal,
      }
    : undefined;

// Api documentation https://docs.factpro.la/
export default function gateway({
  billingToken,
  customerSearchToken,
}: {
  billingToken?: string;
  customerSearchToken?: string;
}): DocumentGateway & {
  fetchCustomerByRuc: (
    documentNumber: string,
  ) => Promise<response<BusinessCustomer>>;
  fetchCustomerByDNI: (
    documentNumber: string,
  ) => Promise<response<NaturalCustomer>>;
  cancelDocument: (
    document: Document,
    cancellationReason: string,
  ) => Promise<response<Document>>;
} {
  const createInvoice = async (
    order: OrderWithBusinessCustomer,
    documentMetadata: DocumentMetadata,
  ): Promise<response<RegisteredInvoince>> => {
    if (!billingToken) {
      return { success: false, message: "Billing token not found" };
    }

    const totals = orderTotals(order);
    const body: FactproDocument = {
      tipo_documento: "01",
      serie: documentMetadata.serialNumber,
      numero: documentMetadata.documentNumber.toString(),
      tipo_operacion: "0101",
      fecha_de_emision: formatInTimeZone(
        order.createdAt,
        "America/Lima",
        "yyyy-MM-dd",
      ),
      hora_de_emision: formatInTimeZone(
        order.createdAt,
        "America/Lima",
        "HH:mm:ss",
      ),
      moneda: "PEN",
      enviar_automaticamente_al_cliente: false,
      datos_del_emisor: {
        codigo_establecimiento: documentMetadata.establishmentCode,
      },
      cliente: clientParamsBuilder(order.customer),
      totales: {
        total_exoneradas: order.total,
        total_tax: 0,
        total_venta: order.total,
        total_gravadas: 0,
        total_exportacion: 0,
        total_inafectas: 0,
        total_gratuitas: 0,
        descuentos: globalDiscountParams(order),
      },
      items: buildDocumentLines(order).map(lineToDocumentItem),
      acciones: {
        formato_pdf: "a4",
      },
      termino_de_pago: {
        descripcion: "Contado",
        tipo: "0",
      },
      metodo_de_pago: "Efectivo",
      canal_de_venta: "",
      orden_de_compra: "",
      almacen: "",
      observaciones: "",
      fecha_de_vencimiento: "",
    };

    const response = await sendDocument(body, order.id!, billingToken);
    if (!response.success) return response;
    if (!response.data.success)
      return {
        success: false,
        message: response.data.message || FACTPRO_DOCUMENT_ERROR,
      };

    return {
      success: true,
      data: {
        id: crypto.randomUUID(),
        orderId: order.id!,
        companyId: order.companyId,
        customerId: order.customer.id!,
        netTotal: totals.netTotal,
        taxTotal: totals.totalTax,
        discountAmount: totals.discountAmount,
        total: totals.total,
        documentType: "invoice",
        series: body.serie,
        number: body.numero,
        xml: response.data.links.xml,
        status: "registered",
        qr: response.data.data.qr,
        hash: response.data.data.hash,
        dateOfIssue: order.createdAt,
      },
    };
  };

  const createReceipt = async (
    order: Order,
    documentMetadata: DocumentMetadata,
  ): Promise<response<RegisteredReceipt>> => {
    if (!billingToken) {
      return { success: false, message: "Billing token not found" };
    }

    const totals = orderTotals(order);
    const body: FactproDocument = {
      tipo_documento: "03",
      serie: documentMetadata.serialNumber,
      numero: documentMetadata.documentNumber.toString(),
      tipo_operacion: "0101",
      fecha_de_emision: formatInTimeZone(
        order.createdAt,
        "America/Lima",
        "yyyy-MM-dd",
      ),
      hora_de_emision: formatInTimeZone(
        order.createdAt,
        "America/Lima",
        "HH:mm:ss",
      ),
      moneda: "PEN",
      enviar_automaticamente_al_cliente: false,
      datos_del_emisor: {
        codigo_establecimiento: documentMetadata.establishmentCode,
      },
      cliente: clientParamsBuilder(order.customer),
      totales: {
        total_exoneradas: order.total,
        total_tax: 0,
        total_venta: order.total,
        total_gravadas: 0,
        total_exportacion: 0,
        total_inafectas: 0,
        total_gratuitas: 0,
        descuentos: globalDiscountParams(order),
      },
      items: buildDocumentLines(order).map(lineToDocumentItem),
      acciones: {
        formato_pdf: "a4",
      },
      termino_de_pago: {
        descripcion: "Contado",
        tipo: "0",
      },
      metodo_de_pago: "Efectivo",
      canal_de_venta: "",
      orden_de_compra: "",
      almacen: "",
      observaciones: "",
      fecha_de_vencimiento: "",
    };

    const response = await sendDocument(body, order.id!, billingToken);
    if (!response.success) return response;
    if (!response.data.success)
      return {
        success: false,
        message: response.data.message || FACTPRO_DOCUMENT_ERROR,
      };

    return {
      success: true,
      data: {
        id: crypto.randomUUID(),
        orderId: order.id!,
        companyId: order.companyId,
        customerId: order.customer?.id!,
        netTotal: totals.netTotal,
        taxTotal: totals.totalTax,
        discountAmount: totals.discountAmount,
        total: totals.total,
        documentType: "receipt",
        series: body.serie,
        number: body.numero,
        xml: response.data.links.xml,
        status: "registered",
        qr: response.data.data.qr,
        hash: response.data.data.hash,
        dateOfIssue: order.createdAt,
      },
    };
  };

  const createTicket = async (
    order: Order,
    documentMetadata: Omit<DocumentMetadata, "establishmentCode">,
  ): Promise<response<RegisteredTicket>> => {
    return {
      success: true,
      data: {
        id: crypto.randomUUID(),
        companyId: order.companyId,
        orderId: order.id!,
        customerId: order.customer?.id,
        netTotal: order.netTotal,
        taxTotal: 0,
        discountAmount: order.discountAmount,
        total: order.total,
        status: "registered",
        documentType: "ticket",
        series: documentMetadata.serialNumber,
        number: documentMetadata.documentNumber.toString(),
        dateOfIssue: order.createdAt!,
      },
    };
  };

  type FactproBusinessCustomer = {
    ruc: string; // "20337564373",
    nombre: string; // "TIENDAS POR DEPARTAMENTO RIPLEY S.A.C.",
    estado: string; // "ACTIVO",
    condicion: string; // "HABIDO",
    direccion: string; // "AV. LAS BEGONIAS NRO. 545 URB. JARDIN",
    direccion_completa: string; // "AV. LAS BEGONIAS NRO. 545 URB. JARDIN LIMA LIMA SAN ISIDRO",
    ubigeo: string; // "150131",
    departamento: string; // "LIMA",
    provincia: string; // "LIMA",
    distrito: string; // "SAN ISIDRO",
    tipo_via: string; // "AV.",
    nombre_via: string; // "LAS BEGONIAS",
    codigo_zona: string; // "URB.",
    tipo_zona: string; // "JARDIN",
    numero: string; // "545",
    interior: string; // "",
    lote: string; // "",
    dpto: string; // "",
    manzana: string; // "",
    kilometro: string; // ""
  };

  const fetchCustomerByRuc = async (
    documentNumber: string,
  ): Promise<response<BusinessCustomer>> => {
    const response = await fetch(
      `https://consultas.factpro.la/api/v1/ruc/${documentNumber}`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${customerSearchToken}`,
        },
      },
    );

    if (!response.ok) {
      log.error("search_customer_failed", {
        documentNumber,
        response: await response.json(),
      });
      return { success: false, message: "No customers found" };
    }

    const data: FactproBusinessCustomer = await response.json();

    return {
      success: true,
      data: {
        _branch: "BusinessCustomer",
        id: "",
        companyId: "",
        legalName: data.nombre,
        address: data.direccion || "",
        email: "",
        documentNumber: data.ruc,
        districtName: data.distrito,
        provinceName: data.provincia,
        departmentName: data.departamento,
        documentType: "ruc",
        phoneNumber: "",
        geoCode: data.ubigeo || "",
      },
    };
  };

  const fetchCustomerByDNI = async (
    documentNumber: string,
  ): Promise<response<NaturalCustomer>> => {
    const response = await fetch(
      `https://consultas.factpro.la/api/v1/dni/${documentNumber}`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${customerSearchToken}`,
        },
      },
    );

    if (!response.ok) {
      log.error("search_customer_failed", {
        documentNumber,
        data: await response.json(),
      });
      return { success: false, message: "No customer found" };
    }

    const data = await response.json();

    return {
      success: true,
      data: {
        _branch: "NaturalCustomer",
        id: "",
        companyId: "",
        fullName: data.nombres,
      },
    };
  };

  const cancelTicket = async (
    document: Ticket,
    cancellationReason: string,
  ): Promise<response<Document>> => {
    const updatedDocument = await updateDocument({
      ...document,
      cancellationReason: cancellationReason,
      status: "cancelled",
    });
    if (!updatedDocument.success) {
      log.error("update_document_failed", { document, updatedDocument });
      return errorResponse("Update document failed");
    }

    return { success: true, data: updatedDocument.data };
  };

  const cancelBillingDocument = async (
    document: Invoice | Receipt,
    cancellationReason: string,
  ): Promise<response<Document>> => {
    if (document.status != "registered") {
      throw new Error(
        "Invalid document, only registered documents are supported",
      );
    }

    const body = {
      tipo_documento: isInvoice(document) ? "01" : "03",
      serie: document.series,
      numero: document.number,
      motivo: cancellationReason,
    };

    const res = await fetch(factproEndpoint("anular"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${billingToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    const responseBody = await res.text();
    let result: FactproCancelResponse;
    try {
      result = JSON.parse(responseBody) as FactproCancelResponse;
    } catch {
      log.error("cancel_factpro_document_failed", {
        document,
        response_body: responseBody,
        error: "format_error",
      });
      return errorResponse("FactPro devolvió una respuesta no JSON");
    }

    if (!res.ok || !result.success) {
      log.error("cancel_factpro_document_failed", {
        document,
        response_body: responseBody,
        result,
      });
      return errorResponse(
        result.message || "Error al anular el documento en FactPro",
      );
    }

    log.info("cancel_factpro_document_succeeded", { document, result });
    return {
      success: true,
      data: {
        ...document,
        status: "cancelled",
        cancellationReason: cancellationReason,
      },
    };
  };

  const cancelDocument = async (
    document: Document,
    cancellationReason: string,
  ): Promise<response<Document>> => {
    if (isReceipt(document) || isInvoice(document))
      return cancelBillingDocument(document, cancellationReason);

    return cancelTicket(document, cancellationReason);
  };

  return {
    createInvoice,
    createReceipt,
    createTicket,
    fetchCustomerByRuc,
    fetchCustomerByDNI,
    cancelDocument,
  };
}
