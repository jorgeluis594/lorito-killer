"use client";

import { useToast } from "@/shared/components/ui/use-toast";
import { debounce } from "@/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/shared/components/ui/popover";
import { Button } from "@/shared/components/ui/button";
import { CaretSortIcon } from "@radix-ui/react-icons";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/shared/components/ui/command";
import { CustomerType, InferCustomerType } from "@/customer/types";
import { getMany } from "@/customer/api_repository";
import * as React from "react";
import { useEffect, useState } from "react";
import { customerAllowedForDocument, fullName } from "@/customer/utils";
import { useOrderFormStore } from "@/new-order/order-form-provider";

export interface CustomerSelectorProps<T extends CustomerType | undefined> {
  value?: InferCustomerType<T>;
  onSelect?: (customer: InferCustomerType<T>) => void;
  skipCustomerIds?: string[];
  placeHolder?: string;
  customerType?: T;
  showAll?: boolean;
}

export default function CustomerSelector<T extends CustomerType | undefined>({
  value,
  onSelect,
  customerType,
  placeHolder,
  showAll = false,
}: CustomerSelectorProps<T>) {
  const order = useOrderFormStore((state) => state.order);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [customers, setCustomers] = useState<InferCustomerType<T>[]>([]);
  const { toast } = useToast();

  const visibleCustomers = showAll
    ? customers
    : customers.filter((customer) =>
        customerAllowedForDocument(customer, order.documentType),
      );

  const searchCustomers = async (q: string) => {
    const response = await getMany({ q: q, customerType });

    if (response.success) {
      setCustomers(response.data);
    } else {
      toast({
        title: "Error",
        variant: "destructive",
        description: response.message,
      });
    }
  };

  const onSearchSubmit = debounce(searchCustomers, 200);

  useEffect(() => {
    onSearchSubmit(search);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const onCustomerSelect = (customerId: string) => {
    const customer = customers.find((c) => c.id === customerId);
    if (customer) {
      onSelect && onSelect(customer);
      setOpen(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          role="combobox"
          type="button"
          aria-expanded={open}
          className="justify-between w-full"
        >
          {value
            ? fullName(value)
            : showAll
              ? placeHolder || "Seleccione un cliente"
              : order.documentType === "ticket" ||
                  order.documentType === "receipt"
                ? placeHolder || "Cliente General"
                : "Seleccione un Cliente "}
          <CaretSortIcon className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-full">
        <Command shouldFilter={false}>
          <CommandInput
            value={search}
            placeholder="Nombre o documento de cliente"
            onValueChange={setSearch}
          />
          <CommandList>
            <CommandEmpty>No se encontro ningun cliente</CommandEmpty>
            <CommandGroup>
              {visibleCustomers.map((customer) => (
                <CommandItem
                  key={customer.id}
                  value={customer.id}
                  onSelect={onCustomerSelect}
                >
                  <span>{fullName(customer)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
