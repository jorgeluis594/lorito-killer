CREATE INDEX CONCURRENTLY "Order_companyId_createdAt_collectible_idx" ON "Order"("companyId", "createdAt") WHERE "externalRef" IS NOT NULL AND status NOT IN ('CANCELLED', 'COMPLETED');
