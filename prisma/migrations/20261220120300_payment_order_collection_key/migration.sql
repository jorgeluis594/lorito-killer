CREATE UNIQUE INDEX CONCURRENTLY "Payment_orderId_collectionId_method_key" ON "Payment"("orderId", "collectionId", "method") WHERE "collectionId" IS NOT NULL;
