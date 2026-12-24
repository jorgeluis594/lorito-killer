import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { find } from "@/order/db_repository";
import { errorResponse } from "@/lib/utils";
import { getCompany } from "@/company/db_repository";
import { findBillingDocumentFor } from "@/document/db_repository";
import { findCustomer } from "@/customer/db_repository";
import { withDocumentCustomer } from "@/document/use_cases/with-document-customer";
import QRCode from "qrcode";
import { isBillableDocument } from "@/document/utils";
import generateInvoicePdfStream from "@/document/generate-invoice-pdf-stream";

const generateQRBase64 = (qrValue: string): Promise<string> =>
  new Promise((resolve, reject) => {
    QRCode.toDataURL(qrValue, function (err, code) {
      if (err) {
        reject(reject);
        return;
      }
      resolve(code);
    });
  });

export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await getSession();
  if (!session.user) {
    return NextResponse.json(
      { success: false, message: "Unauthenticated user" },
      { status: 401 },
    );
  }
  const [companyResponse, orderResponse, documentResponse] = await Promise.all([
    getCompany(session.user.companyId),
    find(params.id, session.user.companyId),
    findBillingDocumentFor(params.id, session.user.companyId),
  ]);

  if (!companyResponse.success) {
    return NextResponse.json(errorResponse("No se encontro empresa"), {
      status: 505,
    });
  }

  if (!orderResponse.success || !documentResponse.success) {
    return NextResponse.json(
      errorResponse("No se encontro pedido o documento"),
      {
        status: 404,
      },
    );
  }

  const document = documentResponse.data;
  const qr = isBillableDocument(document) && document.qr !== ""
    ? await generateQRBase64(document.qr)
    : undefined;

  // El comprobante lleva el cliente del documento si lo tiene.
  const order = await withDocumentCustomer(
    orderResponse.data,
    document,
    findCustomer,
  );
  const stream = await generateInvoicePdfStream(
    order,
    companyResponse.data,
    document,
    qr,
  );

  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    if (typeof chunk === "string") {
      chunks.push(Buffer.from(chunk));
    } else {
      chunks.push(chunk as Buffer);
    }
  }
  const buffer = Buffer.concat(chunks as any);

  return new NextResponse(buffer as any, {
    headers: { "Content-Type": "application/pdf" },
  });
}
