"use server";

import { Order } from "./types";
import { response } from "@/lib/types";
import { create as createOrder } from "./db_repository";
import { revalidatePath } from "next/cache";
import { getLastOpenCashShift } from "@/cash-shift/db_repository";
import { getCompany as findCompany } from "@/company/db_repository";
import { find as findProduct } from "@/product/db_repository";
import {
  updateStock as UpdateStockFromStockTransfer,
  create as createStockTransfer,
} from "@/stock-transfer/db_repository";
import { updateStock } from "@/order/use-cases/update-stock";
import { Company } from "@/company/types";
import { buildAndPersistDocument } from "@/document/use_cases/build-and-persist-document";
import {
  createDocument as saveDocument,
  getLatestDocumentNumber,
  getBillingCredentialsFor,
} from "@/document/db_repository";
import type { Document } from "@/document/types";
import { withinTransaction } from "@/lib/prisma";
import calculateDiscount from "@/order/use-cases/calculate_discount";
import { log } from "@/lib/log";
import cancel from "@/order/use-cases/cancel";
import {
  createPendingDocumentTaxDispatch,
  enqueueDocumentTaxDispatch,
} from "@/document/tax-dispatch-outbox";
import { protectedAction } from "@/authorization/server";
import prisma from "@/lib/prisma";
import { isFeatureEnabled } from "@/feature-flags";
import { resolveOrderSellerId } from "@/order/use-cases/resolve-order-seller-id";
import { validatePayments } from "@/order/use-cases/split-payments";
import { find as findOrder } from "@/order/db_repository";
import { findBillingDocumentFor } from "@/document/db_repository";
import { canCancelOrder } from "@/order/use-cases/can-cancel-order";
import { createNameOnlyCustomer } from "@/customer/db_repository";
import { resolveOrderCustomer } from "@/customer/use-cases/name-only-customer";

async function findActiveSellerIdByCode(
  sellerCode: string,
  companyId: string,
): Promise<string | null> {
  const seller = await prisma().user.findFirst({
    where: {
      companyId,
      role: "SELLER",
      active: true,
      sellerCode,
    },
    select: { id: true },
  });

  return seller?.id ?? null;
}

export const create = protectedAction(
  { resource: "orders", action: "create" },
  async (
    user,
    userId: string,
    order: Order,
    sellerCode?: string | null,
  ): Promise<response<{ order: Order; document: Document }>> => {
    // Check if company is active
    const companyResponse = await findCompany(user.companyId);
    if (!companyResponse.success || !companyResponse.data.active) {
      return {
        success: false,
        message:
          "Tu suscripción presenta un pago pendiente. Actualiza tu situación para seguir usando el servicio.",
        type: "CompanyInactive",
      };
    }

    const openCashShiftResponse = await getLastOpenCashShift(user.id);
    const billingCredentialsResponse = await getBillingCredentialsFor(
      user.companyId,
    );
    if (!billingCredentialsResponse.success) {
      return {
        success: false,
        message: "No se encontraron credenciales de facturación",
      };
    }

    if (!openCashShiftResponse.success) {
      return { success: false, message: "No tienes una caja abierta" };
    }

    const openCashShift = openCashShiftResponse.data;
    if (openCashShift.id !== order.cashShiftId) {
      log.warn("order_cash_shift_mismatch", {
        orderCashShiftId: order.cashShiftId,
        lastOpenCashShiftId: openCashShift.id,
      });
      /*return {
        success: false,
        message: "La caja abierta no coincide con la caja de la venta",
      };*/
    }

    if (openCashShift.userId !== user.id) {
      return {
        success: false,
        message: "La caja abierta no pertenece al usuario",
      };
    }

    const sellerResponse = await resolveOrderSellerId(
      { sellerCode, companyId: user.companyId },
      { isFeatureEnabled, findActiveSellerIdByCode },
    );
    if (!sellerResponse.success) {
      return sellerResponse;
    }

    const discountResponse = calculateDiscount(order);
    if (!discountResponse.success) {
      return { success: false, message: "Error generando descuento" };
    }

    const paymentsResponse = validatePayments(
      discountResponse.data.total,
      discountResponse.data.payments,
    );
    if (!paymentsResponse.success) return paymentsResponse;

    const orderToCreate: Order = {
      ...discountResponse.data,
      cashShiftId: openCashShift.id,
      companyId: user.companyId,
      sellerId: sellerResponse.data,
      payments: discountResponse.data.payments.map((payment) => ({
        ...payment,
        cashShiftId: openCashShift.id,
      })),
    };

    const createResponse = await withinTransaction<{
      order: Order;
      document: Document;
    }>(async function () {
      const customerResponse = await resolveOrderCustomer(
        orderToCreate.customer,
        orderToCreate.documentType,
        {
          createNameOnlyCustomer: (fullName) =>
            createNameOnlyCustomer(user.companyId, fullName),
        },
      );
      if (!customerResponse.success) return customerResponse;

      const createOrderResponse = await createOrder({
        ...orderToCreate,
        customer: customerResponse.data,
      });
      if (!createOrderResponse.success) {
        log.error("create_order_failed", {});
        return createOrderResponse;
      }

      revalidatePath("/api/orders");
      const updateStockResponse = await updateStock(userId, order, {
        findProduct,
        createStockTransfer,
        updateStock: UpdateStockFromStockTransfer,
      });

      if (!updateStockResponse.success) {
        return updateStockResponse;
      }

      const { billingToken, ...billingSettings } =
        billingCredentialsResponse.data;

      // Build and persist document
      const documentResponse = await buildAndPersistDocument(
        {
          createDocument: saveDocument,
          getLastDocumentNumber: getLatestDocumentNumber,
        },
        createOrderResponse.data,
        billingSettings,
        companyResponse.data,
      );
      if (!documentResponse.success) {
        return documentResponse;
      }

      await createPendingDocumentTaxDispatch(
        documentResponse.data.id,
        user.companyId,
      );

      return {
        success: true,
        data: {
          order: { ...createOrderResponse.data },
          document: { ...documentResponse.data },
        },
      };
    });

    if (createResponse.success) {
      await enqueueDocumentTaxDispatch(
        createResponse.data.document.id,
        user.companyId,
      );
    }

    return createResponse;
  },
);

export const getCompany = protectedAction(
  { resource: "orders", action: "read" },
  async (user): Promise<response<Company>> => {
    return await findCompany(user.companyId);
  },
);

export const cancelOrder = protectedAction(
  { resource: "orders", action: "delete" },
  async (
    user,
    orderId: string,
    cancellationReason: string,
  ): Promise<response<Order>> => {
    const reason = cancellationReason.trim();
    if (!reason) {
      return { success: false, message: "Ingresa el motivo de la anulación" };
    }

    const [orderResponse, documentResponse] = await Promise.all([
      findOrder(orderId, user.companyId),
      findBillingDocumentFor(orderId, user.companyId),
    ]);

    if (!orderResponse.success || !documentResponse.success) {
      return { success: false, message: "No se encontró la venta" };
    }

    if (
      !canCancelOrder({
        hasPermission: true,
        orderStatus: orderResponse.data.status,
        documentStatus: documentResponse.data.status,
        orderCreatedAt: orderResponse.data.createdAt,
        orderType: orderResponse.data.orderType,
      })
    ) {
      return { success: false, message: "Esta venta ya no puede anularse" };
    }

    const result = await cancel(
      orderResponse.data,
      documentResponse.data,
      reason,
    );
    if (result.success) {
      revalidatePath("/dashboard/sales_reports");
      revalidatePath(`/dashboard/orders/${orderId}`);
    }
    return result;
  },
);
