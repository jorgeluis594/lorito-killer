CREATE UNIQUE INDEX CONCURRENTLY "Order_companyId_externalRef_key" ON "Order"("companyId", "externalRef");
