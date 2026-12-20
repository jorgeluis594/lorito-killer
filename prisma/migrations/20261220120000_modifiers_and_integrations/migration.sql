-- Migración aditiva de modificadores e integraciones.
-- SET LOCAL vale solo dentro de la transacción implícita de este archivo: si no
-- obtiene un bloqueo en 5 s falla sin esperar detrás de una consulta larga y se
-- reintenta el despliegue (prisma migrate resolve --rolled-back si queda P3009).
SET LOCAL lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "PriceSource" AS ENUM ('CATALOG', 'PROVIDED');

-- AlterEnum
ALTER TYPE "OrderPaymentStatus" ADD VALUE 'PARTIAL';

-- CreateTable
CREATE TABLE "Modifier" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "minSelect" INTEGER NOT NULL DEFAULT 0,
    "maxSelect" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "externalRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Modifier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModifierOption" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "modifierId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "cost" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "implicit" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "externalRef" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModifierOption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductModifier" (
    "productId" TEXT NOT NULL,
    "modifierId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ProductModifier_pkey" PRIMARY KEY ("productId","modifierId")
);

-- CreateTable
CREATE TABLE "OrderItemModifier" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "orderItemId" TEXT NOT NULL,
    "modifierId" TEXT,
    "optionId" TEXT,
    "modifierName" TEXT NOT NULL,
    "optionName" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "cost" DECIMAL(10,2) NOT NULL,
    "modifierExternalRef" TEXT,
    "optionExternalRef" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "OrderItemModifier_pkey" PRIMARY KEY ("id")
);

-- CreateIndex (tablas nuevas y vacías)
CREATE INDEX "Modifier_companyId_active_idx" ON "Modifier"("companyId", "active");

CREATE UNIQUE INDEX "Modifier_companyId_externalRef_key" ON "Modifier"("companyId", "externalRef");

-- Nombre único entre los modificadores activos del ERP (sin distinguir mayúsculas)
CREATE UNIQUE INDEX "Modifier_companyId_lower_name_active_erp_key" ON "Modifier"("companyId", lower("name")) WHERE "active" = true AND "externalRef" IS NULL;

CREATE INDEX "ModifierOption_companyId_modifierId_active_idx" ON "ModifierOption"("companyId", "modifierId", "active");

CREATE UNIQUE INDEX "ModifierOption_modifierId_externalRef_key" ON "ModifierOption"("modifierId", "externalRef");

-- Una sola opción implícita activa por modificador
CREATE UNIQUE INDEX "ModifierOption_one_active_implicit" ON "ModifierOption"("modifierId") WHERE "implicit" = true AND "active" = true;

CREATE INDEX "ProductModifier_modifierId_idx" ON "ProductModifier"("modifierId");

CREATE INDEX "OrderItemModifier_orderItemId_idx" ON "OrderItemModifier"("orderItemId");

CREATE INDEX "OrderItemModifier_companyId_optionId_idx" ON "OrderItemModifier"("companyId", "optionId");

-- AddForeignKey (entre tablas nuevas y hacia Company)
ALTER TABLE "Modifier" ADD CONSTRAINT "Modifier_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ModifierOption" ADD CONSTRAINT "ModifierOption_modifierId_fkey" FOREIGN KEY ("modifierId") REFERENCES "Modifier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Lo que toca tablas existentes va al final para que sus bloqueos duren lo menos posible.

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "basePrice" DECIMAL(65,30),
ADD COLUMN     "description" TEXT,
ADD COLUMN     "externalRef" TEXT,
ADD COLUMN     "modifiersKey" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "priceSource" "PriceSource" NOT NULL DEFAULT 'CATALOG';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "clientRevision" INTEGER,
ADD COLUMN     "clientRevisionRef" TEXT,
ADD COLUMN     "externalRef" TEXT,
ADD COLUMN     "paidAt" TIMESTAMP(3),
ADD COLUMN     "revisedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "balanceAfter" DECIMAL(65,30),
ADD COLUMN     "collectionId" TEXT,
ADD COLUMN     "voidReason" VARCHAR(200),
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedById" TEXT;

-- AddForeignKey
ALTER TABLE "ModifierOption" ADD CONSTRAINT "ModifierOption_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductModifier" ADD CONSTRAINT "ProductModifier_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OrderItemModifier" ADD CONSTRAINT "OrderItemModifier_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductModifier" ADD CONSTRAINT "ProductModifier_modifierId_fkey" FOREIGN KEY ("modifierId") REFERENCES "Modifier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProductModifier" ADD CONSTRAINT "ProductModifier_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OrderItemModifier" ADD CONSTRAINT "OrderItemModifier_orderItemId_fkey" FOREIGN KEY ("orderItemId") REFERENCES "OrderItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Creada NOT VALID: no recorre Payment; se valida en 20261220121000.
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;
