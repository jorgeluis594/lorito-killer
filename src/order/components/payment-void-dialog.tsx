"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/shared/components/ui/alert-dialog";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/components/ui/dialog";
import { Button } from "@/shared/components/ui/button";
import { Label } from "@/shared/components/ui/label";
import { Textarea } from "@/shared/components/ui/textarea";
import { useToast } from "@/shared/components/ui/use-toast";
import {
  loadPaymentVoidStatus,
  voidOrderPaymentAction,
} from "@/order/payment-void-actions";
import { PAYMENT_VOID_MESSAGES } from "@/order/payment-void-schema";

export const PAYMENT_VOID_UNKNOWN_MESSAGE =
  "No sabemos si el abono se anuló. Consulta antes de repetir";
export const PAYMENT_VOID_OFFLINE_MESSAGE =
  "No se pudo anular. El abono sigue vigente";

type Props = {
  paymentId: string;
  /** «S/ 150.00» */
  amountText: string;
  /** Texto del cuerpo del diálogo; el de «pagado de más» es distinto. */
  description: string;
};

/**
 * «Anular abono»: pide el motivo, anula con `voidOrderPaymentAction` y, si la
 * respuesta no llega, bloquea el botón de ese abono hasta consultar su estado.
 */
export default function PaymentVoidDialog({
  paymentId,
  amountText,
  description,
}: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [stale, setStale] = useState(false);
  const [isPending, startTransition] = useTransition();

  const finish = (message: string) => {
    setOpen(false);
    setReason("");
    setError(null);
    setUnknown(false);
    setStale(false);
    toast({ title: message });
    router.refresh();
  };

  const onOpenChange = (next: boolean) => {
    if (isPending) return;
    setOpen(next);
    if (!next && stale) {
      setStale(false);
      router.refresh();
    }
  };

  const onConfirm = () => {
    if (reason.trim().length < 10) {
      setError(PAYMENT_VOID_MESSAGES.reason_too_short);
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setError(PAYMENT_VOID_OFFLINE_MESSAGE);
      return;
    }
    startTransition(async () => {
      setError(null);
      let response;
      try {
        response = await voidOrderPaymentAction({ paymentId, reason });
      } catch {
        setUnknown(true);
        setError(PAYMENT_VOID_UNKNOWN_MESSAGE);
        return;
      }
      if (response.success) {
        finish(
          `Abono anulado · Saldo ${formatBalance(response.data.balance)}`,
        );
        return;
      }
      setError(response.message);
      if (response.reason !== "reason_too_short") setStale(true);
    });
  };

  const onConsult = () => {
    startTransition(async () => {
      let response;
      try {
        response = await loadPaymentVoidStatus(paymentId);
      } catch {
        setError(PAYMENT_VOID_UNKNOWN_MESSAGE);
        return;
      }
      if (!response.success) {
        setError(response.message);
        return;
      }
      if (response.data.voided) {
        finish("Abono anulado");
        return;
      }
      setUnknown(false);
      setError("El abono sigue vigente. Puedes intentarlo de nuevo");
    });
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          Anular abono
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Anular el abono de {amountText}?</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2">
          <Label htmlFor={`void-reason-${paymentId}`}>Motivo</Label>
          <Textarea
            id={`void-reason-${paymentId}`}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
              if (error && !unknown) setError(null);
            }}
            placeholder="Escribe el motivo"
            rows={3}
            disabled={isPending}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `void-error-${paymentId}` : undefined}
          />
          {error && (
            <p
              id={`void-error-${paymentId}`}
              role="alert"
              className="text-sm text-destructive"
            >
              {error}
            </p>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>
            Conservar abono
          </AlertDialogCancel>
          {unknown && (
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={onConsult}
            >
              {isPending ? "Consultando…" : "Consultar estado"}
            </Button>
          )}
          <Button
            type="button"
            variant="destructive"
            disabled={isPending || unknown}
            onClick={onConfirm}
          >
            {isPending && !unknown ? "Anulando…" : "Anular abono"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const formatBalance = (balance: number) =>
  new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" }).format(
    balance,
  );

/** «¿El monto está mal?»: el aviso de una caja ya cerrada. */
export function ClosedShiftNotice() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="link" size="sm" className="h-auto p-0">
          ¿El monto está mal?
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Caja cerrada</DialogTitle>
          <DialogDescription>
            {PAYMENT_VOID_MESSAGES.shift_closed}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Entendido
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
