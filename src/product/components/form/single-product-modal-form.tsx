"use client";

import { KitchenDestinationField } from "./kitchen-destination-field";

import { Button } from "@/shared/components/ui/button";
import { Input, MoneyInput } from "@/shared/components/ui/input";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetFooter,
  SheetTitle,
  SheetHeader,
  SheetDescription,
} from "@/shared/components/ui/sheet";
import * as z from "zod";

import React, { useEffect, useRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import {
  KG_UNIT_TYPE,
  Photo,
  Product,
  SingleProduct,
  SingleProductType,
  UNIT_UNIT_TYPE,
} from "@/product/types";
import { EMPTY_SINGLE_PRODUCT } from "@/product/constants";
import * as repository from "@/product/api_repository";
import FileUpload from "@/product/components/file-upload/file-upload";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/shared/components/ui/form";
import { SingleProductSchema } from "@/product/schema";
import CategoriesSelector from "@/product/components/category/categories-selector";
import { useToast } from "@/shared/components/ui/use-toast";
import { Category } from "@/category/types";
import {
  addCategoryToProduct as attachCategoryToProduct,
  removeCategoryFromProduct,
} from "@/category/actions";
import { Textarea } from "@/shared/components/ui/textarea";
import { useProductFormStore } from "@/product/components/form/product-form-store-provider";
import { ReloadIcon } from "@radix-ui/react-icons";
import { debounce } from "@/lib/utils";
import { useUserSession } from "@/lib/use-user-session";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/components/ui/select";
import type { response } from "@/lib/types";
import ProductModifiersField from "@/product/components/form/product-modifiers-field";
import { useProductModifiers } from "@/product/components/form/use-product-modifiers";
import CategoriesModal from "@/category/components/category-list-model/category-modal";
import { HelpTooltip } from "@/shared/components/ui/help-tooltip";
import { Alert, AlertDescription } from "@/shared/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/shared/components/ui/alert-dialog";
import VariantsSection from "@/product/groups/components/variants-section";
import {
  getProductGroupAction,
  saveProductGroupAction,
} from "@/product/groups/actions";
import {
  buildSaveInput,
  draftFromGroup,
  liveRows,
  rowIssues,
  type EditorDraft,
} from "@/product/groups/use-cases/variant-draft";

type ProductFormValues = z.infer<typeof SingleProductSchema>;

/** Con opciones, precio, cantidad y código viven en cada variante, no en la ficha. */
const GroupHeaderSchema = SingleProductSchema.pick({
  companyId: true,
  kitchenId: true,
  name: true,
  description: true,
  categories: true,
  photos: true,
  unitType: true,
});

const getEmptyProductFormValues = (companyId?: string): ProductFormValues => ({
  ...EMPTY_SINGLE_PRODUCT,
  companyId: companyId || "",
});

const transformToProduct = (
  data: ProductFormValues,
  hidden = false,
): SingleProduct => {
  const {
    targetMovementProductId,
    targetMovementProductQuantity,
    ...productData
  } = data;
  const product: SingleProduct = {
    ...productData,
    categories: data.categories || [],
    type: SingleProductType,
    hidden,
  };

  if (
    targetMovementProductId &&
    targetMovementProductQuantity &&
    targetMovementProductQuantity > 0
  ) {
    product.stockConfig = {
      productId: targetMovementProductId,
      quantity: targetMovementProductQuantity,
    };
  }

  return product;
};

const photoOf = ({ name, size, key, type, url }: Photo): Photo => ({
  name,
  size,
  key,
  type,
  url,
});

interface ProductFormProps {
  onActionPerformed: () => void;
}

const SingleProductModalForm: React.FC<ProductFormProps> = ({
  onActionPerformed,
}) => {
  const formStore = useProductFormStore((store) => store);
  const user = useUserSession();
  const title = formStore.isNew ? "Agregar producto" : "Editar producto";
  const description = formStore.isNew
    ? "Registra un nuevo producto"
    : "Editar producto.";

  const action = formStore.isNew ? "Agregar Producto" : "Guardar cambios";

  const { toast } = useToast();

  // The createdAt and updatedAt fields are not part of the form
  const { createdAt, updatedAt, ...productData } =
    (formStore.product as SingleProduct) || {};

  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const initialDraft = useRef<EditorDraft | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [changed, setChanged] = useState(false);
  const changedNotice = useRef<HTMLDivElement>(null);
  const [photoTouched, setPhotoTouched] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const newGroupId = useRef(crypto.randomUUID());
  const groupMode = draft !== null;
  const groupModeRef = useRef(groupMode);
  groupModeRef.current = groupMode;
  const deferred = formStore.isNew || groupMode;

  const form = useForm<ProductFormValues>({
    resolver: (values, context, options) =>
      (groupModeRef.current
        ? zodResolver(GroupHeaderSchema)
        : zodResolver(SingleProductSchema))(
        values as never,
        context,
        options as never,
      ) as never,
    defaultValues: formStore.isNew
      ? getEmptyProductFormValues(user?.companyId)
      : productData || EMPTY_SINGLE_PRODUCT,
  });

  const modifiers = useProductModifiers(
    formStore.isNew ? undefined : formStore.product?.id,
    formStore.open,
  );

  const resetForm = () => {
    form.reset(getEmptyProductFormValues(user?.companyId));
    setDraft(null);
    initialDraft.current = null;
    setRowErrors({});
    setChanged(false);
    setPhotoTouched(false);
    newGroupId.current = crypto.randomUUID();
  };

  const variantsDirty = draft !== initialDraft.current;

  const productSku = form.watch("sku");

  const skuSearch = async function (sku: string) {
    if (!sku) return form.clearErrors("sku");

    const res = await repository.findProduct(sku!);
    if (
      !formStore.isNew &&
      res.success &&
      res.data.id !== formStore.product.id
    ) {
      form.setError("sku", {
        type: "custom",
        message: "Ya existe un producto con el mismo sku",
      });
    } else {
      form.clearErrors("sku");
    }
  };

  const skuDebounce = debounce(skuSearch, 200);

  // El aviso se monta arriba del formulario: se trae a la vista y recibe el foco
  // para que también se anuncie cuando se guarda desde el final.
  useEffect(() => {
    if (changed) changedNotice.current?.focus();
  }, [changed]);

  useEffect(() => {
    skuDebounce(productSku!).catch((error) => console.error("Error", error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productSku]);

  useEffect(() => {
    if (!formStore.open) return;

    const detail = formStore.group;
    const initial = detail
      ? draftFromGroup(detail.group, detail.variants)
      : null;
    initialDraft.current = initial;
    setDraft(initial);
    setRowErrors({});
    setChanged(false);
    setPhotoTouched(false);

    if (formStore.isNew) {
      resetForm();
    } else {
      form.reset({
        ...productData,
        name: detail ? detail.group.name : productData.name,
        targetMovementProductId:
          productData.stockConfig && productData.stockConfig.productId,
        targetMovementProductQuantity:
          productData.stockConfig && productData.stockConfig.quantity,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    formStore.open,
    formStore.isNew,
    formStore.product,
    formStore.group,
    user?.companyId,
  ]);

  const reloadGroup = async () => {
    if (!formStore.group) return;
    const res = await getProductGroupAction(formStore.group.group.id);
    if (res.success) formStore.setGroup(res.data);
    else
      toast({
        title: "Error",
        variant: "destructive",
        description: res.message,
      });
  };

  const saveGroup = async (data: ProductFormValues) => {
    if (!draft) return;
    const issues = rowIssues(draft);
    setRowErrors(issues);
    if (Object.keys(issues).length > 0) {
      toast({
        title: "Error",
        variant: "destructive",
        description: "Revisa las filas marcadas",
      });
      return;
    }
    const editing = formStore.group;
    const photo = data.photos?.[0];
    const kitchenChanged =
      data.kitchenId !== undefined &&
      (data.kitchenId ?? null) !== (formStore.product?.kitchenId ?? null);
    const variantCount = liveRows(draft).length;
    // Un guardado rechazado deja la ficha intacta: modificadores y filas se marcan.
    const modifierIds =
      modifiers.status === "ready" ? modifiers.ids : modifiers.idsForSave();
    const input = buildSaveInput(draft, {
      groupId: editing ? editing.group.id : newGroupId.current,
      expectedUpdatedAt: editing?.group.updatedAt.toISOString(),
      name: data.name,
      description: data.description,
      categoryIds: data.categories.map((category) => category.id!),
      ...(kitchenChanged ? { kitchenId: data.kitchenId ?? null } : {}),
      ...(modifierIds === undefined ? {} : { modifierIds }),
      ...(formStore.isNew
        ? photo
          ? { photo: photoOf(photo) }
          : {}
        : photoTouched
          ? { photo: photo ? photoOf(photo) : null }
          : {}),
    });
    // Última defensa: nunca se envía una conversión que deje suelto el producto.
    if (
      draft.current &&
      !input.variants.some(
        (variant) => variant.productId === draft.current?.productId,
      )
    ) {
      toast({
        title: "Error",
        variant: "destructive",
        description:
          "Falta la combinación del producto actual. Elige cuál es en «¿Qué combinación es el producto actual?»",
      });
      return;
    }
    formStore.setPerformingAction(true);
    setChanged(false);
    let res: Awaited<ReturnType<typeof saveProductGroupAction>>;
    try {
      res = await saveProductGroupAction(input);
    } catch {
      formStore.setPerformingAction(false);
      toast({
        title: "Error",
        variant: "destructive",
        description: "No se pudo guardar. Revisa tu conexión",
      });
      return;
    }
    formStore.setPerformingAction(false);
    if (res.success) {
      toast({ description: `Producto guardado con ${variantCount} variantes` });
      onActionPerformed();
      formStore.resetProduct(SingleProductType);
      resetForm();
      return;
    }
    if (res.type === "ProductGroupExists") {
      toast({ description: res.message });
      onActionPerformed();
      formStore.resetProduct(SingleProductType);
      resetForm();
      return;
    }
    if (res.type === "ProductGroupChanged") {
      setChanged(true);
      return;
    }
    if (modifiers.applyRejection(res)) return;
    if (res.rows)
      setRowErrors(
        Object.fromEntries(res.rows.map((row) => [row.productId, row.message])),
      );
    toast({
      title: "Error",
      variant: "destructive",
      description: res.message,
    });
  };

  const onSubmit = async (data: ProductFormValues) => {
    if (groupMode) return saveGroup(data);
    // Con cambios en las asignaciones el panel sigue abierto hasta saber si se
    // guardaron: un modificador que dejó de estar disponible marca su fila.
    const modifierIds = modifiers.idsForSave();
    if (modifierIds === undefined) formStore.setOpen(false);
    else formStore.setPerformingAction(true);
    const modifierFields = modifierIds === undefined ? {} : { modifierIds };
    const rejected = (res: response<Product>) =>
      !res.success &&
      modifierIds !== undefined &&
      modifiers.applyRejection(res);
    if (!formStore.isNew) {
      const res = await repository.update({
        id: formStore.product.id,
        ...transformToProduct(data, formStore.product.hidden),
        ...modifierFields,
      });
      if (rejected(res)) {
        formStore.setPerformingAction(false);
        toast({
          title: "Error",
          variant: "destructive",
          description:
            "No se guardó el producto, " + (res.success ? "" : res.message),
        });
        return;
      }
      if (res.success) {
        toast({
          description: "Producto actualizado con exito",
        });
        onActionPerformed();
      } else {
        toast({
          title: "Error",
          variant: "destructive",
          description: "Error al actualizar el producto, " + res.message,
        });
      }
    } else {
      const res = await repository.create({
        ...transformToProduct(data),
        ...modifierFields,
      });
      if (rejected(res)) {
        formStore.setPerformingAction(false);
        toast({
          title: "Error",
          variant: "destructive",
          description:
            "No se guardó el producto, " + (res.success ? "" : res.message),
        });
        return;
      }
      if (res.success) {
        toast({
          description: "Producto creado con exito",
        });
        onActionPerformed();
      } else {
        toast({
          title: "Error",
          variant: "destructive",
          description: "Error al registrar el producto, " + res.message,
        });
      }
    }

    formStore.resetProduct(SingleProductType);
    resetForm();
  };

  const addCategoryToProduct = async (category: Category) => {
    const productCategories = form.getValues("categories") || [];
    if (deferred) return;
    if (productCategories.find((c) => c.id === category.id)) return;

    await handleCategoriesUpdated([...productCategories, category]);
  };

  const handlePhotosUpdated = async (newPhotos: Photo[]) => {
    const currentPhotos = form.getValues("photos") || [];

    // If the product is new, there is no need to remove the photo from the server
    if (deferred) {
      setPhotoTouched(true);
      return form.setValue("photos", newPhotos);
    }

    const photosToRemove = currentPhotos.filter(
      (photo: Photo) =>
        !newPhotos.find((newPhoto: Photo) => newPhoto.key === photo.key),
    );
    const photosToAppend = newPhotos.filter(
      (photo: Photo) =>
        !currentPhotos.find(
          (currentPhoto: Photo) => currentPhoto.key === photo.key,
        ),
    );

    if (photosToRemove.length) {
      form.setValue("photos", newPhotos);
      for (const photo of photosToRemove) {
        const removePhotoResponse = await repository.removePhoto(
          formStore.product.id!,
          photo.id!,
        );
        if (removePhotoResponse.success) {
          toast({
            description: "Photo eliminada con exito",
          });
        } else {
          toast({
            title: "Error",
            variant: "destructive",
            description: removePhotoResponse.message,
          });
        }
      }
    }

    if (photosToAppend.length) {
      const storePhotoResponse = await repository.storePhotos(
        formStore.product.id!,
        photosToAppend,
      );
      if (storePhotoResponse.success) {
        form.setValue("photos", [...currentPhotos, ...storePhotoResponse.data]);
        toast({
          description: "Photos subidas con exito",
        });
      } else {
        toast({
          title: "Error",
          variant: "destructive",
          description: storePhotoResponse.message,
        });
      }
    }
  };

  const handleCategoriesUpdated = async (categories: Category[]) => {
    const currentCategories = form.getValues("categories") || [];
    // If the product is new, there is no need to remove the category from the server
    if (deferred) return form.setValue("categories", categories);

    const categoriesToRemove = currentCategories.filter(
      (category: Category) =>
        !categories.find(
          (newCategory: Category) => newCategory.id === category.id,
        ),
    );
    const categoriesToAppend = categories.filter(
      (category: Category) =>
        !currentCategories.find(
          (currentCategory: Category) => currentCategory.id === category.id,
        ),
    );

    if (categoriesToRemove.length) {
      form.setValue("categories", categories);
      for (const category of categoriesToRemove) {
        const removeCategoryReponse = await removeCategoryFromProduct(
          formStore.product.id!,
          category.id!,
        );
        if (removeCategoryReponse.success) {
          toast({
            description: `Categoria ${category.name} eliminada del producto con exito`,
          });
        } else {
          toast({
            title: "Error",
            variant: "destructive",
            description: `Error al eliminar la categoria ${category.name}`,
          });
        }
      }
    }

    if (categoriesToAppend.length) {
      form.setValue("categories", [
        ...currentCategories,
        ...categoriesToAppend,
      ]);
      for (const category of categoriesToAppend) {
        const attachCategoryResponse = await attachCategoryToProduct(
          formStore.product.id!,
          category.id!,
        );
        if (attachCategoryResponse.success) {
          toast({
            description: `Categoria ${category.name} agregada con exito`,
          });
        } else {
          toast({
            title: "Error",
            variant: "destructive",
            description: `Error al agregar la categoria ${category.name}`,
          });
        }
      }
    }
  };

  return (
    <Sheet
      open={formStore.open}
      onOpenChange={(val) => {
        if (!val) {
          if (variantsDirty) return setConfirmClose(true);
          resetForm();
          formStore.resetProduct(SingleProductType);
          return;
        }
        formStore.setOpen(true);
      }}
    >
      <SheetContent className="flex h-dvh w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl [&>button]:flex [&>button]:size-11 [&>button]:items-center [&>button]:justify-center">
        <SheetHeader className="shrink-0 border-b bg-card px-6 py-4 pr-16 text-left sm:px-8 sm:pr-20">
          <SheetTitle className="text-2xl font-bold tracking-tight">
            {title}
          </SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5 sm:px-8">
          {changed && (
            <Alert
              ref={changedNotice}
              tabIndex={-1}
              variant="destructive"
              className="mb-5"
            >
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                Este producto cambió mientras lo editabas. Recarga para ver la
                versión actual y vuelve a aplicar tus cambios
                <Button type="button" variant="outline" onClick={reloadGroup}>
                  Recargar
                </Button>
              </AlertDescription>
            </Alert>
          )}
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(onSubmit)}
              className="flex flex-col gap-6"
            >
              <div className="border-b pb-5">
                <h3 className="mb-3 text-base font-bold">Imágenes</h3>
                <FormField
                  control={form.control}
                  name="photos"
                  render={({ field }) => (
                    <FormItem>
                      <FormControl>
                        <FileUpload
                          onChange={handlePhotosUpdated}
                          value={field.value || []}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <div className="flex flex-col gap-4">
                <h3 className="text-base font-bold">Datos generales</h3>
                <KitchenDestinationField />
                <div className="grid grid-cols-1 gap-4">
                  <FormField
                    control={form.control}
                    name="name"
                    render={({ field }) => (
                      <FormItem className="min-w-0">
                        <FormLabel>Nombre</FormLabel>
                        <FormControl>
                          <Input autoComplete="off" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="categories"
                    render={({ field }) => (
                      <FormItem className="min-w-0">
                        <FormLabel>Categoría</FormLabel>
                        <div className="flex min-w-0 items-start gap-2">
                          <CategoriesSelector
                            value={field.value || []}
                            onChange={handleCategoriesUpdated}
                          />
                          <div className="flex h-[var(--field-height)] shrink-0 items-center gap-2">
                            <CategoriesModal
                              addCategory={addCategoryToProduct}
                            />
                            <HelpTooltip text="Categorias del Producto" />
                          </div>
                        </div>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                <div className="grid grid-cols-12 gap-4">
                  {!groupMode && (
                    <FormField
                      control={form.control}
                      name="sku"
                      render={({ field }) => (
                        <FormItem className="col-span-12 sm:col-span-6">
                          <FormLabel>Código de barras</FormLabel>
                          <FormControl>
                            <Input
                              autoComplete="off"
                              placeholder="Max 13 dígitos"
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                  {!groupMode && (
                    <FormField
                      control={form.control}
                      name="stock"
                      render={({ field }) => (
                        <FormItem className="col-span-7 sm:col-span-4">
                          <FormLabel>Cantidad</FormLabel>
                          <FormControl>
                            <Input
                              autoComplete="off"
                              type="number"
                              disabled={!formStore.isNew}
                              defaultValue={field.value}
                              placeholder="Ingrese cantidad"
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  )}
                  <FormField
                    control={form.control}
                    name="unitType"
                    render={({ field }) => (
                      <FormItem
                        className={
                          groupMode
                            ? "col-span-12 sm:col-span-4"
                            : "col-span-5 sm:col-span-2"
                        }
                      >
                        <FormLabel>Unidad</FormLabel>
                        <Select
                          onValueChange={field.onChange}
                          defaultValue={field.value}
                          disabled={!formStore.isNew || groupMode}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Seleccione unidad" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            <SelectItem value={UNIT_UNIT_TYPE}>und</SelectItem>
                            <SelectItem value={KG_UNIT_TYPE}>kg</SelectItem>
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                <FormField
                  control={form.control}
                  name="description"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Descripción</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder="Escribe la descripción del producto aqui."
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {!groupMode && (
                  <>
                    <h3 className="border-t pt-5 text-base font-bold">
                      Precios
                    </h3>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <FormField
                        control={form.control}
                        name="purchasePrice"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Precio de compra</FormLabel>
                            <FormControl>
                              <MoneyInput
                                autoComplete="off"
                                type="number"
                                placeholder="S/ 0.00"
                                {...field}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name="price"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Precio de venta</FormLabel>
                            <FormControl>
                              <MoneyInput
                                autoComplete="off"
                                type="number"
                                placeholder="S/ 0.00"
                                {...field}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                  </>
                )}
              </div>
              {(groupMode || form.watch("unitType") !== KG_UNIT_TYPE) && (
                <div className="border-t pt-5">
                  <VariantsSection
                    draft={draft}
                    readBase={() => ({
                      sku: form.getValues("sku") || null,
                      price: Number(form.getValues("price")) || 0,
                      purchasePrice:
                        Number(form.getValues("purchasePrice")) || null,
                      stock: Number(form.getValues("stock")) || 0,
                    })}
                    currentProductId={
                      formStore.isNew ? null : formStore.product.id ?? null
                    }
                    rowErrors={rowErrors}
                    onChange={setDraft}
                  />
                </div>
              )}
              <div className="border-t pt-5">
                <ProductModifiersField
                  state={modifiers}
                  price={Number(form.watch("price")) || 0}
                />
              </div>
            </form>
          </Form>
        </div>
        <SheetFooter className="shrink-0 flex-row items-center justify-end gap-3 border-t bg-card px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-8 sm:space-x-0">
          <SheetClose asChild>
            <Button type="button" variant="outline">
              Cancelar
            </Button>
          </SheetClose>
          <Button
            className="sm:min-w-40"
            type="button"
            disabled={formStore.performingAction}
            onClick={form.handleSubmit(onSubmit)}
          >
            {formStore.performingAction && (
              <ReloadIcon
                aria-hidden="true"
                className="mr-2 h-4 w-4 animate-spin"
              />
            )}
            {action}
          </Button>
        </SheetFooter>
      </SheetContent>
      <AlertDialog open={confirmClose} onOpenChange={setConfirmClose}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Descartar los cambios?</AlertDialogTitle>
            <AlertDialogDescription>
              Hiciste cambios en las variantes que todavía no se guardaron.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Seguir editando</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmClose(false);
                resetForm();
                formStore.resetProduct(SingleProductType);
              }}
            >
              Descartar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Sheet>
  );
};

export default SingleProductModalForm;
