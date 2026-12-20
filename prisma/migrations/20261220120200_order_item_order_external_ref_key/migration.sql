CREATE UNIQUE INDEX CONCURRENTLY "OrderItem_orderId_externalRef_key" ON "OrderItem"("orderId", "externalRef");
