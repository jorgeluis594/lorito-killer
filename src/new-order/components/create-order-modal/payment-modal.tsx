"use client";

import { Button } from "@/shared/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/components/ui/dialog";
import {
  useOrderFormActions,
  useOrderFormStore,
} from "@/new-order/order-form-provider";
import { formatPrice } from "@/lib/utils";
import {
  NonePayment,
  CashPayment,
  CardPayment,
  CombinedPayment,
  WalletPayment,
} from "./payment_views";
import { create } from "@/order/actions";
import { useToast } from "@/shared/components/ui/use-toast";
import React, { useCallback, useState } from "react";
import { ReloadIcon } from "@radix-ui/react-icons";
import { useUserSession } from "@/lib/use-user-session";
import DiscountFields from "@/new-order/components/create-order-modal/discount-fields";
import { useCompany } from "@/lib/use-company";
import useSignOut from "@/lib/use-sign-out";
import SellerCodeField, {
  type ValidSellerSelection,
} from "@/new-order/components/create-order-modal/seller-code-field";
import { printOrderReceipt } from "@/printing/print-order-receipt";
import { useFeatureEnabled } from "@/feature-flags/client";

import PriceNotice from "@/new-order/components/cart/price-notice";
import { walletPaymentDetailsSchema } from "@/order/wallet-payment";

const PaymentViews = {
  none: NonePayment,
  cash: CashPayment,
  card: CardPayment,
  wallet: WalletPayment,
  combine: CombinedPayment,
};

interface CreateOrderModalProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  /** Tras `LineRejected` o `PriceChanged` el catálogo de modificadores se vuelve a pedir. */
  onCatalogStale?: () => void;
}

const allowedCompanyIdsToSeDiscount = (
  process.env.NEXT_PUBLIC_ALLOWED_DISCOUNT_COMPANY_IDS || ""
).split(",");

const companyHasDiscountFeature = (companyId: string) =>
  allowedCompanyIdsToSeDiscount.includes(companyId);

const CreateOrderButton = ({
  amountIsInvalid,
  creatingOrder,
  onCreateOrder,
  paymentMode,
}: {
  amountIsInvalid: boolean;
  creatingOrder: boolean;
  onCreateOrder: () => void;
  paymentMode: keyof typeof PaymentViews;
}) => {
  if (creatingOrder) {
    return (
      <Button className="btn-success" type="button" disabled={true}>
        <ReloadIcon className="mr-2 h-4 w-4 animate-spin" />
      </Button>
    );
  }

  if (paymentMode !== "none") {
    return (
      <Button type="button" disabled={amountIsInvalid} onClick={onCreateOrder}>
        Realiza pago
      </Button>
    );
  }

  return (
    <Button type="button" disabled={true}>
      Realiza pago
    </Button>
  );
};

const PaymentModal: React.FC<CreateOrderModalProps> = ({
  isOpen,
  onOpenChange,
  onCatalogStale,
}) => {
  const { order, paymentMode } = useOrderFormStore((state) => state);
  const {
    getPaidAmount,
    reset,
    resetPayment,
    setDiscount,
    markLineRejected,
    applyPriceChanged,
    dismissPriceNotice,
  } = useOrderFormActions();
  const PaymentView = PaymentViews[paymentMode];
  const { toast } = useToast();
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [validatedSeller, setValidatedSeller] =
    useState<ValidSellerSelection | null>(null);
  const user = useUserSession();
  const company = useCompany();
  const signOut = useSignOut();
  const sellerEnabled = useFeatureEnabled("seller");

  const handleOrderCreation = async () => {
    if (walletError) {
      toast({ variant: "destructive", description: walletError });
      return;
    }
    if (sellerEnabled && !validatedSeller) {
      toast({
        variant: "destructive",
        description: "Ingrese un codigo de seller valido",
      });
      return;
    }

    if (!order.documentType) {
      toast({
        variant: "destructive",
        description: "Seleccione un tipo de documento",
      });
      return;
    }

    dismissPriceNotice();
    setCreatingOrder(true);
    const response = await create(
      user!.id,
      {
        ...order,
        status: "completed",
        createdAt: new Date(),
      },
      sellerEnabled ? validatedSeller?.sellerCode : null,
    );
    if (response.success) {
      toast({
        title: "En hora buena!",
        description: "Venta realizada con éxito, generando comprobante",
      });
      reset();
      onOpenChange(false);
      const printResult = await printOrderReceipt(response.data.order.id!);

      if (printResult.success && printResult.mode === "pdf") {
        toast({
          description: printResult.message,
        });
      } else if (!printResult.success) {
        toast({
          variant: "destructive",
          description: printResult.message,
        });
      }
    } else {
      if (response.type === "CompanyInactive") {
        toast({
          variant: "destructive",
          title: "Cuenta suspendida",
          description: response.message,
          duration: 10000,
        });
        await signOut();
        window.location.assign(window.location.origin);
      } else if (response.type === "PriceChanged") {
        // La venta no se registró: las líneas toman el precio nuevo y el medio
        // de pago escrito se conserva para revisarlo y cobrar otra vez.
        applyPriceChanged(response);
        onCatalogStale?.();
      } else if (response.type === "LineRejected") {
        // La línea queda marcada; el resto de la venta sigue intacto.
        if (response.lineIndex !== undefined) {
          markLineRejected(response.lineIndex, response.message);
        }
        onCatalogStale?.();
        toast({
          variant: "destructive",
          title: "No se pudo registrar la venta",
          description: response.message,
        });
        onOpenChange(false);
      } else {
        toast({
          variant: "destructive",
          description: response.message,
        });
      }
    }
    setCreatingOrder(false);
  };

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      setDiscount(undefined);
      setValidatedSeller(null);
    }
    onOpenChange(isOpen);
  };

  const handleValidSellerChange = useCallback(
    (selection: ValidSellerSelection | null) => {
      setValidatedSeller(selection);
    },
    [],
  );

  const invalidWallet = order.payments
    .filter((payment) => payment.method === "wallet")
    .map((payment) => walletPaymentDetailsSchema.safeParse(payment))
    .find((result) => !result.success);
  const walletError =
    invalidWallet && !invalidWallet.success
      ? invalidWallet.error.issues[0].message
      : undefined;
  const paidAmount = getPaidAmount();
  const amountIsInvalid = paidAmount !== order.total;
  const paymentCanBeCreated =
    paymentMode !== "none" &&
    !amountIsInvalid &&
    !walletError &&
    (!sellerEnabled || Boolean(validatedSeller));

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent
        className="w-full max-h-[90dvh] overflow-y-auto md:max-w-4xl sm:max-w-3xl"
        onInteractOutside={(e) => {
          e.preventDefault(); // Prevents close modal when clicking outside of modal
        }}
      >
        <DialogHeader>
          <DialogTitle>Pagar pedido</DialogTitle>
        </DialogHeader>
        <div className="my-2 relative pb-16">
          <div className="text-center">
            <div className="grid grid-cols-2 gap-1 mt-3">
              <div className="text-3xl font-medium leading-none md:text-right ">
                TOTAL:
              </div>
              <div className="text-3xl font-medium leading-none md:text-left ml-[-82px] md:ml-0">
                {formatPrice(order.total)}
              </div>
            </div>
          </div>
          {paymentMode !== "none" && (
            <div className="flex justify-center mt-2">
              <Button
                type="button"
                variant="link"
                onClick={resetPayment}
                className="mt-2 md:absolute md:top-0 md:right-0 md:py-0"
              >
                CAMBIAR MÉTODO
              </Button>
            </div>
          )}
          {sellerEnabled && (
            <SellerCodeField
              key={isOpen ? "seller-code-open" : "seller-code-closed"}
              onValidSellerChange={handleValidSellerChange}
            />
          )}
          <PriceNotice />
          <PaymentView />
          {walletError && (
            <p role="status" className="text-sm text-destructive">
              {walletError}
            </p>
          )}
          {paymentMode !== "none" && companyHasDiscountFeature(company.id) && (
            <DiscountFields defaultDiscount={order.discount} />
          )}
        </div>
        <DialogFooter className="sticky bottom-0 bg-background pt-2">
          <CreateOrderButton
            amountIsInvalid={!paymentCanBeCreated}
            creatingOrder={creatingOrder}
            onCreateOrder={handleOrderCreation}
            paymentMode={paymentMode}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PaymentModal;
