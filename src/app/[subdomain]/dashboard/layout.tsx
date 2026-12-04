import { OrderFormProvider } from "@/new-order/order-form-provider";
import { CategoryStoreProvider } from "@/category/components/category-store-provider";
import { CashShiftProvider } from "@/cash-shift/components/cash-shift-provider";
import CategoriesLoader from "@/category/components/categories-loader";
import { CompanyProvider } from "@/lib/use-company";
import React from "react";
import { getSession } from "@/lib/auth";
import { getCompany } from "@/company/db_repository";
import SignOutRedirection from "@/shared/components/sign-out-redirection";
import InactiveCompanyRedirection from "@/shared/components/inactive-company-redirection";
import { ProductFormProvider } from "@/new-order/components/products-view/product-searcher-form-provider";
import { RealtimeProvider } from "@/shared/components/layout/realtime-provider";
import { userExists } from "@/cash-shift/db_repository";
import { findWorkingCashShift } from "@/cash-shift/use-cases/find-working-cash-shift";
import { getCompanyFeatures } from "@/feature-flags";
import { FeatureFlagsProvider } from "@/feature-flags/client";
import { PrintJobFailureListener } from "@/printing/components/print-job-failure-listener";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSession();
  if (!session.user) return <SignOutRedirection />;

  const [
    cashShiftResponse,
    userPresent,
    companyResponse,
    featureFlags,
  ] = await Promise.all([
    findWorkingCashShift(session.user),
    // this is used to log out the user if it doesn't exist, the logout is done in the CashShiftProvider
    userExists(session.user.id),
    getCompany(session.user.companyId),
    getCompanyFeatures(session.user.companyId),
  ]);
  if (!companyResponse.success) {
    return <SignOutRedirection />;
  }
  if (!companyResponse.data.active) {
    return <InactiveCompanyRedirection />;
  }

  return (
    <CompanyProvider company={companyResponse.data}>
      <FeatureFlagsProvider features={featureFlags}>
        <RealtimeProvider>
          <PrintJobFailureListener userId={session.user.id} />
          <OrderFormProvider>
            <ProductFormProvider>
              <CategoryStoreProvider>
                <CashShiftProvider
                  cashShiftResponse={
                    userPresent
                      ? cashShiftResponse
                      : {
                          success: false,
                          message: "Usuario no autenticado",
                          type: "AuthError",
                        }
                  }
                >
                  <CategoriesLoader>{children}</CategoriesLoader>
                </CashShiftProvider>
              </CategoryStoreProvider>
            </ProductFormProvider>
          </OrderFormProvider>
        </RealtimeProvider>
      </FeatureFlagsProvider>
    </CompanyProvider>
  );
}
