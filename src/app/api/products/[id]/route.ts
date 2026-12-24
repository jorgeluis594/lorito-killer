import {
  find as findProduct,
  update as UpdateProduct,
  deleteProduct,
  findProductGroupedResponse,
  findBy,
  orderByProductIdCount,
} from "@/product/db_repository";
import { DishProductType, Product } from "@/product/types";
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { protectedRoute } from "@/authorization/server";
import productRemoverCreator from "@/product/use-cases/product-remover";
import { isFeatureEnabled } from "@/feature-flags/server";

const MODIFIER_IDS_MAX = 100;

const isModifierIdList = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= MODIFIER_IDS_MAX &&
  value.every((id) => typeof id === "string" && id.length > 0);

const groupedResponse = async (companyId: string, id: string) =>
  NextResponse.json(await findProductGroupedResponse(companyId, id), {
    status: 409,
  });

export const PUT = protectedRoute(
  { resource: "products", action: "update" },
  async (req, user) => {
    const url = new URL(req.url);
    const id = url.pathname.split("/").pop()!;
    const productData: Product = await req.json();
    productData.id = id;
    productData.companyId = user.companyId;

    // Ausente = no se tocan las asignaciones; una lista (aunque vacía) las reemplaza.
    if (
      productData.modifierIds !== undefined &&
      !isModifierIdList(productData.modifierIds)
    ) {
      return NextResponse.json(
        { success: false, message: "La lista de modificadores no es válida" },
        { status: 400 },
      );
    }

    const findProductResponse = await findProduct(id, user.companyId);
    if (!findProductResponse.success) {
      return NextResponse.json(
        { success: false, message: "Product not found" },
        { status: 404 },
      );
    }
    if (findProductResponse.data.groupId)
      return groupedResponse(user.companyId, id);
    const changesKitchen =
      productData.kitchenId !== undefined &&
      productData.kitchenId !== findProductResponse.data.kitchenId;
    if (
      (user.role !== "ADMIN" &&
        (productData.type === DishProductType ||
          findProductResponse.data.type === DishProductType ||
          changesKitchen)) ||
      (changesKitchen &&
        !(await isFeatureEnabled(user.companyId, "restaurants")))
    ) {
      return NextResponse.json(
        {
          success: false,
          message:
            "Solo un administrador puede configurar la Kitchen de un producto",
        },
        { status: 403 },
      );
    }

    if (productData.sku && productData.sku.length) {
      const response = await findBy({
        sku: productData.sku,
        companyId: user.companyId,
      });
      if (response.success && response.data.id !== id) {
        return NextResponse.json({
          success: false,
          message: "Ya existe un producto con el sku",
        });
      }
    } else if (productData.sku === "") {
      productData.sku = undefined;
    }

    const updateResponse = await UpdateProduct(productData);
    revalidatePath("/products/" + id);
    return NextResponse.json(updateResponse, {
      status: updateResponse.success
        ? 200
        : updateResponse.type === "ProductGrouped"
          ? 409
          : 400,
    });
  },
);

export const DELETE = protectedRoute(
  { resource: "products", action: "delete" },
  async (req, user) => {
    const url = new URL(req.url);
    const id = url.pathname.split("/").pop()!;

    const findProductResponse = await findProduct(id, user.companyId);
    if (!findProductResponse.success) {
      return NextResponse.json(
        { success: false, message: "Product not found" },
        { status: 404 },
      );
    }
    if (findProductResponse.data.groupId)
      return groupedResponse(user.companyId, id);

    revalidatePath("/api/products");

    const response = await productRemoverCreator(
      deleteProduct,
      orderByProductIdCount,
    )(findProductResponse.data);
    return NextResponse.json(response, {
      status: response.success ? 200 : 400,
    });
  },
);

export const GET = protectedRoute(
  { resource: "products", action: "read" },
  async (req, user) => {
    const url = new URL(req.url);
    const id = url.pathname.split("/").pop()!;

    let response = await findProduct(id, user.companyId);
    if (!response.success) {
      response = await findBy({
        sku: id,
        companyId: user.companyId,
      });
    }

    return NextResponse.json(response, {
      status: response.success ? 200 : 404,
    });
  },
);
