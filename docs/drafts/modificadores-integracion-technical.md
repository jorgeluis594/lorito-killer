# Modificadores genéricos y API de integraciones: diseño técnico

**Estado:** diseño cerrado, pendiente de implementación. Alineado con la definición de producto cerrada («definición
lista para implementar», `f76e71bb`) y aprobado por la revisión de arquitectura (diseño r5, rendimiento r3). Las
decisiones que tomó la revisión están en «Preguntas decididas por la revisión» (§17) para que el founder las confirme en
el pull request. Basado en el contrato aprobado
[`docs/modificadores.md`](../modificadores.md), [`docs/api-integraciones.md`](../api-integraciones.md) y
[`docs/api-integraciones.openapi.yaml`](../api-integraciones.openapi.yaml), y en el borrador de producto
[`docs/drafts/modificadores-integracion.md`](modificadores-integracion.md). Base: `jorgeluis594/modificadores-integracion`
en `4473ec12`.

El contrato es normativo: este documento no reabre sus decisiones y remite a sus secciones (`modificadores.md §N`,
`api-integraciones.md §N`). El borrador de producto define lo visible (textos, estados, columnas); aquí se cita como
«producto», sus criterios de aceptación como `[P1]`…`[P56]`, y sus textos no se repiten salvo cuando un caso de uso los
devuelve. Este documento decide dónde vive cada pieza, cómo se tipa, qué transacción y bloqueo usa cada escritura, qué
se prueba, qué se registra y en qué orden se implementa.

Regla dura: el ERP no conoce el dominio de ningún cliente. El código, los textos, las semillas y los datos de prueba
hablan solo de producto, modificador, opción, costo e integración. Los datos de ejemplo y de prueba son ficticios
(«Hamburguesa clásica», «Limonada», «Extra queso», «Tienda Web», «mod-prueba-1»).

## 1. Objetivo técnico

Al terminar, el ERP:

1. Guarda modificadores reutilizables con opciones (o una opción implícita) y los asigna a productos desde la ficha.
2. Vende en Nueva venta, Mesas, Para llevar y Delivery con selector de modificadores; el servidor valida y calcula el
   precio `CATALOG`; la línea se identifica por `productId` + `modifiersKey`.
3. Expone tres escrituras idempotentes bajo `/api/integrations/v1` con token fijo y empresa única; guarda el precio
   `PROVIDED` sin recalcularlo y solo verifica el total.
4. Cobra en partes los pedidos de la integración sin sesión (abonos y saldo) en la caja abierta; el pago que salda, o
   **Emitir comprobante** cuando lo pagado ya iguala al total, emite el comprobante en la misma transacción; un abono
   mal registrado se anula con motivo.
5. Cuadra cada turno por sí solo: «Ingreso» = lo que suma hoy más los abonos vigentes y los pagos que saldan pedidos por
   cobrar; «Ventas» con lo cobrado en el turno y los abonos anteriores; «Abonos de pedidos por cobrar» aparte, con una
   clasificación que no cambia cuando el turno se cierra. Una empresa sin la integración cierra igual que hoy.
6. Muestra descripción y modificadores en detalle, carrito, borrador, cuenta de mesa, precuenta, ticket, térmica, PDF,
   FactPro y comanda.

```text
Cliente de API ──Bearer──▶ route handler (src/app/api/integrations/v1)
                              │ authenticateIntegration (env) → companyId
                              ▼
                       src/integration/use-cases ──▶ src/modifier/db_repository (catálogo)
                              │                     src/order/provided-order-repository (pedido)
                              ▼
                          PostgreSQL ◀── collection-repository ◀── Pedidos por cobrar (sesión: cobrar, emitir, anular abono)
                              │                │ settleOrder: stock + PAID + paidAt + Document + outbox
                              ▼                ▼
                         cash-shift / reportes    worker: DocumentTaxDispatch → FactPro
POS / mesas / rondas (sesión) ──▶ priceCatalogLine (src/modifier) ──▶ OrderItem + OrderItemModifier ──▶ comanda
```

## 2. Decisiones

| Tema | Decisión |
| --- | --- |
| Alcance de UI del restaurante | **Decidido por el founder (2026-12-20):** entra (selector en POS, mesas y rondas; líneas con modificadores; comanda; catálogo en Configuración; sección de la ficha) |
| Pantalla de pedidos por cobrar | **Decidido por el founder:** pantalla nueva «Pedidos por cobrar» con cliente, total, pagado, saldo, búsqueda y **Cobrar** con importe editable |
| Qué pedidos se cobran ahí | Producto: `externalRef` no nulo, sin `TableSession`, sin documento, `status` distinto de `CANCELLED` y `COMPLETED`. Predicado único `collectibleOrderWhere` (§6.6). Ningún pedido existente entra. Cobrar cualquier otro pedido → «Este pedido no está por cobrar» |
| Abonos en caja y ventas | **Decidido por el founder:** cada abono cuenta en el cierre de su caja, por medio de pago; la venta cuenta en reportes y dashboard solo al saldarse, con la fecha del pago que salda o de la emisión |
| Fecha de venta | Nueva columna `Order.paidAt`, escrita por `settleOrder` en todo cobro que deja el pedido pagado (mesa incluida). Fecha de venta = `paidAt` y, si es nula, la regla actual (primer pago o creación): los históricos no cambian |
| Recibo del abono | **Decidido por el founder:** ninguno; no se imprime nada. Tampoco comprobante electrónico (`modificadores.md §7.4`) |
| Cancelación de pedidos de la integración | **Decidido por el founder:** un pedido con `externalRef` no se anula desde el ERP; la UI no lo ofrece y el servidor lo rechaza |
| Revisión con total menor a lo pagado | **Decidido por el founder:** se acepta; estado derivado «Pagado de más», sin cobro ni emisión |
| «Por emitir comprobante» | Producto: pagado vigente = total sin documento, incluido un pedido de S/ 0.00. Se cierra con **Emitir comprobante** sin pago (`amount = 0`, `settleOrder`), exige caja abierta; la venta cae en esa caja y esa fecha. Total 0.00 solo con nota de venta |
| Anular abono | Producto: ADMIN y CASHIER, motivo de al menos 10 caracteres, solo con el pedido no pagado y la caja del abono abierta. Un abono de una caja cerrada no se anula: el servidor responde `shift_closed` con el texto de «Caja cerrada» y el detalle lo explica. Columnas de anulación en la migración aditiva de T0 (W1); todo saldo, total de caja, reporte y lector de pagos usa `currentPaymentWhere = { voidedAt: null }` (§5.18) |
| Totales del turno | Producto: lo que suma hoy (pagos del turno de pedidos de la caja `PAID` y no `CANCELLED`) más los pagos vigentes del turno de pedidos con `externalRef` no cancelados (abonos y pagos que saldan). Se calcula en dos partes disjuntas: pedidos sin `externalRef` con la regla y la fórmula de hoy, sin tocarlas; pedidos con `externalRef` en memoria sobre los pagos del turno que ya se cargan, con una sola lectura por id de los pedidos ajenos a la caja solo cuando la caja tiene pagos de pedidos ajenos (§5.11). Así no hay dobles conteos y una empresa sin la integración obtiene exactamente los mismos totales, también `amountInCashRegister` |
| Clasificación de abonos | Un pago vigente de un pedido con `externalRef` va a «Abonos de pedidos por cobrar» de su caja salvo que el pedido haya quedado pagado en esa misma caja (`Order.cashShiftId` = caja y `PAID`), en cuyo caso va a «Cobrado en este turno» de su venta. Todo abono anulado se lista en su caja. La clasificación es estable: una caja cerrada no recibe cobros ni emisiones ni anulaciones, así que ningún hecho posterior la cambia. `balanceAfter` solo se muestra; no clasifica |
| Resumen de Pedidos por cobrar | «Saldo por cobrar» suma y cuenta «Pendiente» y «Pago parcial»; «Abonos recibidos sin saldar» suma lo pagado en «Pago parcial» y «Por emitir comprobante»; «Pagado de más» va aparte, con su suma y cuenta. Solo pagos vigentes |
| Actualización de Pedidos por cobrar | La lista y el detalle no se actualizan solos: muestran la hora de carga y **Actualizar**, y recargan al volver. No hay realtime; cobrar o emitir siempre relee en el servidor |
| Salida del detalle | Función pura `resolveOrderDetailExit({ from, role, permissions, isCollectible, hasRestaurant })`: vuelve al origen (`from` = Pedidos por cobrar, Caja chica o Ventas) y, sin origen, a una pantalla que el rol puede abrir. Cocina y barra (sin `orders:read`) reciben «No encontramos este pedido» con «Volver a Mesas» |
| Nombre repetido en un producto | Un producto no tiene dos modificadores asignados con el mismo nombre, aunque uno sea gestionado. `setProductModifiers` rechaza la asignación del ERP con `DuplicateModifierName`. La sincronización de la API no se rechaza por esto (contrato cerrado); si llega a ocurrir, la ficha marca las dos filas con el aviso |
| Permiso para anular abono | Nueva acción `payments:update` para ADMIN y CASHIER en `src/authorization/permissions.ts`. Es la única ampliación de permisos |
| Límites de FactPro | **Decidido por el founder:** conservadores (nombre 100, descripción 200, 100 líneas); el texto del ítem se trunca al límite más seguro conocido, con prueba |
| Límite del texto del ítem | 500 caracteres (`DOCUMENT_ITEM_TEXT_MAX`), máximo de la descripción del ítem en UBL 2.1 de SUNAT; corta con «…» solo en FactPro. Valor inicial, ajustable cuando FactPro confirme |
| Migraciones | Solo T0, todas en la ola 1: una aditiva con `SET LOCAL lock_timeout` y la clave foránea `NOT VALID`, una por índice sobre tablas grandes con `CREATE INDEX CONCURRENTLY` (un solo enunciado por archivo) y una que valida la clave foránea (§7.2). Se miden sobre una copia de tamaño de producción |
| Módulos nuevos | `src/modifier/` y `src/integration/` |
| Dónde vive el cobro en partes | `src/order/` (cobro, emisión y anulación de abonos). `payTable` se mantiene y comparte `buildPayments` y `settleOrder` |
| Cliente del comprobante | Lo escrito en el comprobante crea un `Customer` que va solo en `Document.customerId`; `Order.customerId` no cambia. FactPro, impresión y PDF usan el cliente del documento cuando lo tiene |
| Permisos de cobro | Cobrar, emitir y Pedidos por cobrar: `payments:create` (ADMIN, CASHIER, SELLER). Bloque «Pagos»: `payments:read`. Catálogo y asignación: `products:update` |
| Acceso a rutas por rol | `src/proxy.ts` redirige antes de renderizar según la primera coincidencia de `routePermissions`. T14 (ola 3) extrae esa tabla a `src/authorization/route-permissions.ts` y añade: `/dashboard/settings/modifiers` con `products:update` (antes de `/dashboard/settings`, que exige `company:read`, solo ADMIN), así el cajero entra al catálogo; `/dashboard/pending_orders` con `payments:create`; y el detalle `/dashboard/orders/<id>` sin permiso en el proxy, con guardas `orders:read` en la misma tarea: el layout `orders/(index)/layout.tsx` no carga la caja, sus pedidos ni sus documentos sin ese permiso, y la página muestra «No encontramos este pedido» con «Volver a Mesas»; así cocina y barra ven esa pantalla y nunca la lista de ventas del turno [P56]. `/dashboard/orders/new` sigue con `orders:create`. El menú de Configuración muestra solo lo que el rol puede abrir y «Configuración» del menú de usuario lleva a la primera entrada permitida (el cajero, a Modificadores) |
| Entrada del menú | Visible con `payments:create` y además si `companyId === INTEGRATION_COMPANY_ID` o la empresa tiene al menos un pedido por cobrar; lo calcula el layout del dashboard |
| Caja del cobro | La de `findWorkingCashShift`: en restaurantes, la abierta de la empresa; en el resto, la del usuario |
| Stock | Se descuenta con el pago que salda o con la emisión, en la misma transacción que el comprobante. Un abono no revisa ni mueve stock. Falta de stock → falla `stock` con producto, disponible y necesario; la UI elige el final del mensaje según `stock:create` |
| Estado del pedido saldado | `PAID`, `COMPLETED`, `paidAt`, `cashShiftId` = caja del pago que salda o de la emisión; `sellerId` y `customerId` sin cambio |
| «Consultar estado del pago» | Cada intento de cobro lleva un `collectionId` generado por el cliente y guardado en sus `Payment`; toda búsqueda por `collectionId` va acotada al pedido bloqueado y su empresa, con índice único parcial (`orderId`, `collectionId`, `method`). Repetir o consultar con el mismo id devuelve lo registrado y nunca crea otro pago ni devuelve el resultado de otro pedido. Una emisión no deja pago: se reconoce porque el pedido ya tiene documento, y su reenvío responde `already_paid` con `documentId` |
| Notas al sumar líneas | `mergeSaleLine` une notas con « · » y avisa; una nota unida de más de 200 caracteres se rechaza. El servidor aplica la misma regla al agrupar dentro de una ronda y en el borrador |
| Líneas iguales entre rondas | Cada ronda conserva sus propios `OrderItem` (como hoy: `OrderRoundItem.orderItemId` es único, la cancelación calcula sobre su `OrderItem` y la reimpresión lee lo que envió esa ronda). «El pedido las suma» se cumple al mostrar: `groupDisplayLines` agrupa por `productId` + `modifiersKey` + `basePrice` + `productPrice` + costos de las copias las líneas `CATALOG` sin `externalRef`, con cantidad mayor que 0, que no son plato, en la cuenta de la mesa, la precuenta, el detalle, el ticket, el PDF y el comprobante (un ítem por grupo). Precios distintos quedan en líneas separadas. La nota mostrada es la de la línea enviada primero; cada comanda imprime la de su ronda. Rondas enviadas y cancelaciones siguen por ronda (§5.6) |
| Validación de la API | Objetos sin `.strict()`: un campo desconocido se ignora, como permite el contrato. Una `referenciaExterna` repetida en `lineas[]` o en `opciones[]` responde `400 SOLICITUD_INVALIDA` desde Zod, antes de tocar la base; `productoIds` repetidos se deduplican. Solo la violación de unicidad prevista se traduce (`Order` por (`companyId`, `externalRef`) → `200 reutilizado`; `Modifier` por (`companyId`, `externalRef`) → un reintento); cualquier otra es `500 ERROR_INTERNO`. Importes con el patrón del contrato `^-?\d+\.\d{2}$`; el tope de 8 enteros solo en `costo` (columna `Decimal(10,2)`). `precioUnitario` admite signo y `lineas[].cantidad` admite cualquier número en Zod; el caso de uso responde `422 PRECIO_INVALIDO` y `422 CANTIDAD_INVALIDA` (`api-integraciones.md`), aunque el OpenAPI los declare no negativo y `exclusiveMinimum: 0` |
| Aritmética de dinero en el cobro | `decideCollection`, `collectibleState`, `summarizeCollectibleOrders`, `balanceAfter` y la consulta de la lista calculan con `Prisma.Decimal` (o `plus`/`sub` de `src/lib/utils.ts`), nunca con `number`; la conversión a `number` solo ocurre al presentar |
| Aislamiento de las escrituras nuevas | Cobro y emisión: `Serializable` como `payTable` (la numeración del documento depende de ello), con índices que acotan lo leído, lecturas mínimas y tres intentos con espera aleatoria. Anulación de abono: `ReadCommitted` con `FOR UPDATE` pedido → pago → caja y escritura incondicional de la fila `Order` (`paymentStatus` y `updatedAt`), para que un cobro `Serializable` que espera el bloqueo reciba `40001` y reintente con el saldo nuevo; la revisión de la API ya escribe siempre `total` y `revisedAt`. API y catálogo: `ReadCommitted`. Guardar producto: el nivel de hoy (`Serializable` al editar y en platos). Regla de transacciones (§11): una transacción interactiva explícita (`basePrisma().$transaction(async (tx) => …)`) solo envuelve código cuyas escrituras y lecturas reciben ese `tx`; ningún repositorio llamado dentro usa `prisma()`. El `create` del POS sigue en `withinTransaction` como hoy, porque su callback escribe cliente, stock, documento y outbox por `prisma()`; refactorizarlo queda fuera |
| Precio en Nueva venta | Si el precio del servidor difiere del carrito, la venta no se registra y se responde `PriceChanged` con los precios nuevos por línea y el total nuevo |
| Pantalla de cocina | No existe una pantalla que liste ítems de rondas (`kitchen-attention-panel.tsx` lista comandas sin ítems). Sin trabajo de UI de cocina |
| Variables de entorno | `INTEGRATION_API_TOKEN`, `INTEGRATION_COMPANY_ID`, `INTEGRATION_NAME` (opcional), en `.env.example` sin valores; se leen en cada petición |
| Pruebas | Unitarias en `src/<feature>/__TEST__/`; integración en `tests/integration/` contra Postgres real; suite con `TZ=UTC`, como CI |

## 3. Estado actual verificado

Verificado en `4473ec12`.

| Pieza | Ubicación | Estado |
| --- | --- | --- |
| `OrderItem` sin modificadores ni `companyId`; `notes String?` | `prisma/schema.prisma` | Se amplía (§7) |
| `Order` con `companyId`, `cashShiftId` y `customerId` nulos | `prisma/schema.prisma` | Gana `externalRef`, `clientRevision`, `clientRevisionRef`, `revisedAt`, `paidAt` |
| `OrderPaymentStatus` = `PENDING`, `PAID` | `prisma/schema.prisma` | Se añade `PARTIAL` |
| `Payment` con `cashShiftId` propio y `data Json` (`confirmedById`, `source`) | `prisma/schema.prisma` | Gana `collectionId`, `balanceAfter`, `voidedAt`, `voidedById`, `voidReason` |
| `Document.customerId` propio | `prisma/schema.prisma` | Se usa como cliente del comprobante |
| Cobro de una cuenta existente solo como `payTable` (exige `TableSession`, cobra el total exacto, rechaza si ya hay pagos, sobrescribe `sellerId` y `customerId`) | `src/table/payment-repository.ts` | Se extraen `buildPayments` y `settleOrder`; el comportamiento de mesas no cambia |
| `validatePayments` exige suma = total | `src/order/use-cases/split-payments.ts` | Se usa con el importe cobrado |
| `buildAndPersistDocument` crea el documento con `order.customerId` | `src/document/use_cases/build-and-persist-document.ts` | Sin cambio: recibe un `Order` de dominio con el cliente del comprobante |
| `sendToTaxEntity` y la impresión leen `order.customer` | `src/document/use_cases/send-to-tax-entity.ts`, `src/document/print-strategy.ts`, `src/app/api/orders/[id]/documents/route.ts` | Usan el cliente del documento si lo tiene |
| Outbox `DocumentTaxDispatch` + `enqueueDocumentTaxDispatch` | `src/document/tax-dispatch-outbox.ts` | Se reutiliza |
| Totales de caja: pagos de la caja cuyo pedido está en `validOrderIds` (pedidos de la caja `PAID` y no `CANCELLED`); `amountInCashRegister` suma `Order.total` | `src/cash-shift/db_repository.ts` | Un abono o un saldo cobrado en otra caja no entra; se amplía sin cambiar la regla actual (§5.11) |
| Reporte del turno: totales por medio, «Ventas» desde `cashShift.orders`, utilidad desde esas ventas | `src/cash-shift/cash-shift-report-tailwind.tsx`, `src/app/[subdomain]/dashboard/(dashboard)/cash_shifts/[id]/reports/page.tsx` | Gana «Ingreso», columnas de abonos en «Ventas» y la sección de abonos; la utilidad no cambia (la venta queda en la caja que la salda) |
| Fecha de venta: primer pago (`MIN`) en dashboard; «algún pago en el rango» en reportes; `COMPLETED` histórico sin pagos por creación | `src/dashboard/db_repository.ts` (`SALE_DATE_SQL`), `src/order/use-cases/sales-order-status-filter.ts` | Se antepone `paidAt` |
| `DocumentLine` sin descripción ni modificadores | `src/document/document-lines.ts` | Se amplía |
| Precuenta con nombre, cantidad e importe por ítem | `src/table/print-strategy.ts` | Gana descripción y modificadores |
| Cuenta de la mesa en la pantalla de cobro | `getTablePaymentData` en `src/table/payment-repository.ts`, `src/table/components/table-payment-view.tsx` | Gana modificadores |
| Comanda: snapshot en `persist` de la ronda; reimpresión desde `OrderRoundItem.orderItem` | `src/order/rounds/db_repository.ts`, `src/kitchen/print-strategy.ts`, `src/printing/create-kitchen-ticket-content.tsx` | Gana modificadores |
| Fusión por `productId` | `src/new-order/order-form-provider.tsx` (L179, L204, L473), `store.ts` (L27–L33), `products-view/product-item.tsx` (L35), `products-searcher.tsx` (L342), `src/order/rounds/use-cases/send-round.ts` (L55–L84), `src/table/components/table-order-view.tsx` (L176–L181, L499), `table-actions-menu.tsx` (L212–L216, L264), `src/table/draft-repository.ts` (L159–L190) | Pasa a `productId` + `modifiersKey` con unión de notas |
| POS retail: `create` confía en `productPrice` del cliente | `src/order/actions.ts` | Calcula el precio en el servidor |
| Producto: alta y edición por `POST /api/products` y `PUT /api/products/[id]` | `src/app/api/products/route.ts`, `[id]/route.ts` | Ganan `modifierIds` en la misma transacción |
| Detalle del pedido: «documento no encontrado» sin documento (`order-data.tsx` L58), «No se encontro el pedido» (`[id]/page.tsx` L12), tabla «Método de pago / Monto» | `src/order/components/order-data.tsx`, `src/app/[subdomain]/dashboard/orders/(index)/[id]/page.tsx` | Se reemplazan |
| Anulación: `cancelOrder` y columna de Ventas | `src/order/actions.ts`, `cancel-order-button.tsx`, `src/sale_report/components/table/columns.tsx` | Rechazo y ocultamiento con `externalRef` |
| Permisos: `payments: create, read` en ADMIN, CASHIER, SELLER; `stock` solo ADMIN y CASHIER; WAITER con `orders: create, read`; KITCHEN y BARTENDER solo `tables:read` | `src/authorization/permissions.ts` | Se añade `payments:update` a ADMIN y CASHIER |
| Menú estático con `permission` por entrada | `src/constants/data.ts`, `src/shared/components/layout/sidebar.tsx`, `mobile-sidebar.tsx`, `src/app/[subdomain]/dashboard/(dashboard)/layout.tsx` | Gana una condición de visibilidad |
| No existen `src/modifier/`, `src/integration/`, `src/app/api/integrations/` | — | Se crean |
| `Payment` y `Document` sin índices secundarios; `Order.cashShiftId` sin índice | `prisma/schema.prisma`, `prisma/migrations` | T0 los crea de forma concurrente (§7.2) |
| Rondas: `persist` crea un `OrderItem` y un `OrderRoundItem` por línea en cada ronda; solo se fusiona dentro de la ronda (`send-round.ts` L76–L83); `OrderRoundItem.orderItemId` es `@unique`; la cancelación calcula `productPrice × restante` sobre su `OrderItem` | `src/order/rounds/db_repository.ts`, `send-round.ts` | Se conserva; la suma entre rondas es de presentación (§5.6) |
| Lectores de `order.payments` sin filtro: efectivo esperado y desglose del dashboard, lista de ventas del dashboard, documento (reporte de ventas y hoja SIRE), detalle, ticket, térmica y PDF | `src/dashboard/db_repository.ts` (L288–L330, L405, L506–L549), `src/document/db_repository.ts` (L402, L429), `src/order/db_repository.ts` (L150, L221), `src/printing/receipt-builder.ts` (L127), `src/order/components/voucher.tsx` | Solo pagos vigentes (§5.18) |
| Comprobaciones `payments.length` de pedidos con sesión | `src/table/db_repository.ts` (L504, L627), `src/table/draft-repository.ts` (L84, L114), `src/order/rounds/db_repository.ts` (L368, L438) | Sin cambio: un pedido con sesión nunca tiene abonos anulados |
| `withinTransaction` cambia el cliente de todo el proceso (`setPrismaClient(tx)`); hoy solo lo usa `create` del POS, cuyo callback llama a repositorios de cliente, stock, documento y outbox que usan `prisma()`. `update` de producto abre su propia `$transaction` `Serializable` y pasa `db` a todo lo que llama; `create` de producto usa `prisma()` en sus cuatro variantes (solo platos en una `$transaction` `Serializable`) y guarda fotos y categorías después, aparte | `src/lib/prisma.ts`, `src/order/actions.ts`, `src/product/db_repository.ts` | El POS no cambia; las transacciones nuevas siguen la regla de §11 |
| `payTable` ya pasa `tx` a todo lo que llama dentro de su transacción: `findProduct(id, companyId, tx)` para el stock, `createDocument(doc, tx)`, `getLatestDocumentNumber(…, tx)`, `tx.customer.create` y `tx.documentTaxDispatch.create` | `src/table/payment-repository.ts` (L245–L517) | `settleOrder` lo extrae sin perder esa propiedad |
| Numeración del documento: `getLatestDocumentNumber` lee el mayor número por (`companyId`, `series`) dentro de la transacción, sin unicidad en base | `src/document/db_repository.ts` | Por eso el cobro que emite sigue en `Serializable` (§11) |
| Rutas protegidas por rol en el proxy: `/dashboard/settings` exige `company:read` (solo ADMIN); `/dashboard/orders` exige `orders:read` (KITCHEN y BARTENDER no lo tienen y van a `/dashboard/tables`); sin entrada para `/dashboard/pending_orders`. El menú de Configuración (`settings-nav-items.tsx`) y el enlace «Configuración» del menú de usuario (`user-nav.tsx`) apuntan a `/dashboard/settings` | `src/proxy.ts`, `src/authorization/default-route.ts`, `src/shared/settings-nav-items.tsx`, `src/shared/components/layout/user-nav.tsx`, `settings/layout.tsx` | T14 (§8.3) |
| Memoria del repositorio | `happy-memory` | No inicializada; el diseño se apoya en documentos y código |

## 4. Brechas que cierra este diseño

1. No hay modelo de modificadores, opciones, asignaciones ni copia en la venta (§7).
2. No hay huella de línea; seis lugares fusionan por `productId` y pierden notas; las líneas iguales de rondas distintas se muestran separadas (§5.5, §5.6).
3. El servidor no valida modificadores ni calcula precio `CATALOG`; el POS confía en el precio del cliente (§5.2, §5.6).
4. No hay autenticación de integración ni rutas de la API (§5.12–§5.14).
5. No se puede cobrar un pedido sin sesión ni en partes, emitir sin pago, consultar un cobro dudoso ni anular un abono (§5.8–§5.10).
6. La caja no cuenta abonos ni los separa de las ventas, la fecha de venta toma el primer pago y ningún lector de pagos distingue un abono anulado (§5.11, §5.18).
7. Ninguna pantalla lista pedidos por cobrar ni muestra sus pagos (§10).
8. Documentos, precuenta y comanda no muestran descripción ni modificadores; FactPro no trunca el texto (§5.16).
9. Nada impide editar desde el ERP lo que gestiona la integración, ni anular sus pedidos (§5.15).
10. No hay catálogo, ficha con modificadores, detección de edición concurrente ni aviso de precio negativo (§5.17).

## 5. Casos de uso

Todos devuelven `response<T>` (`src/lib/types.ts`) salvo los de `src/integration` (`IntegrationResponse<T>`, §6.4), el
cobro (`CollectionResponse`, §6.5) y la anulación de abono (`PaymentVoidResponse`, §6.5). El contexto confiable
(`companyId`, usuario, rol) se resuelve en el borde: la sesión en acciones, la variable de entorno en la API.

### 5.1 `modifiersKey` (puro)

- **Dueño:** `src/modifier/modifiers-key.ts`. Sin imports de servidor.
- `modifiersKey(selections: ReadonlyArray<{ optionId: string; quantity: number }>): string`: ordena por `optionId` y une
  `optionId:cantidad` con `|`; sin elecciones, `""` (`modificadores.md §5`).

### 5.2 `priceCatalogLine` (puro)

- **Dueño:** `src/modifier/use-cases/price-catalog-line.ts`.
- **Input:** `{ product: { id; name; price: Decimal }, selections: ModifierSelectionInput[], catalog: SaleModifier[] }`.
- **Output:** `CatalogPricedLine = { basePrice; productPrice; modifiersKey; modifiers: OrderItemModifierSnapshot[] }`.
- **Fallas** (`CatalogLineRejection = { reason; message }`), con los textos del producto:

| `reason` | Mensaje |
| --- | --- |
| `option_unavailable` (opción inactiva, de otro modificador o inexistente) | «La opción «Ají» ya no está disponible. Edita la línea» |
| `modifier_unavailable` (no asignado o inactivo) | «El modificador «Salsas» ya no está disponible. Edita la línea» |
| `option_required` / `min_not_met` | «Elige 1 opción en «Punto de cocción»» |
| `max_exceeded` / `quantity_exceeded` | ««Salsas» admite como máximo 2 opciones» / máximo 10 por opción |
| `option_not_applicable` | «Edita la línea» |
| `negative_price` | «El precio de Hamburguesa clásica no puede quedar negativo con estos modificadores» |

- **Flujo:** valida cada elección contra `catalog`; exige los `minSelect ≥ 1` (incluido «Siempre incluido»);
  `productPrice = basePrice + Σ(cost × quantity)` con `Prisma.Decimal`; rechaza `< 0`; arma copia y huella. El precio es
  por unidad de venta: en un producto por peso, el costo se suma al precio por kilo y la cantidad de la línea son los kilos
  (0.500 kg a S/ 40.00 + S/ 4.00 = S/ 22.00).

### 5.3 `resolveProvidedSelections` (puro)

- **Dueño:** `src/modifier/use-cases/resolve-provided-selections.ts`.
- Resuelve por referencia las elecciones de la API contra los modificadores gestionados (activos e inactivos) y, por
  línea, las `optionId` que ya tenía; acumula `MODIFICADOR_DESCONOCIDO`, `MODIFICADOR_INACTIVO`, `OPCION_DESCONOCIDA`,
  `OPCION_INACTIVA`, `OPCION_REQUERIDA`, `OPCION_NO_APLICA` con `campo` y `valor`. No valida asignación ni mínimos
  (`api-integraciones.md §5.2`). Devuelve por línea `{ modifiersKey, modifiers }`.

### 5.4 `isManagedExternally` y `managedMessage` (puros)

- **Dueño:** `src/modifier/use-cases/managed.ts`. Única función de bloqueo (`modificadores.md §3`). El mensaje usa
  `INTEGRATION_NAME`: «Lo administra una integración externa (Tienda Web)» o sin paréntesis.

### 5.5 `mergeSaleLine` (puro, cliente y servidor)

- **Dueño:** `src/modifier/use-cases/merge-sale-line.ts`. Sin imports de servidor.
- `mergeSaleLine<L extends SaleLine>(lines: L[], incoming: L, opts: { editingIndex: number | null; isDish: boolean; source: "selector" | "grid" }): MergeResult<L>`,
  con `SaleLine = { productId; modifiersKey; quantity; notes: string | null }` y
  `MergeResult<L> = { lines: L[]; mergedInto: number | null; noteNotice: { existing: string; result: string } | null; noteTooLong: boolean }`.
- Con `editingIndex` reemplaza esa línea (**Actualizar línea**). Después, si otra línea tiene igual `productId` +
  `modifiersKey` y el producto no es plato, suma las cantidades en la primera. Notas distintas se unen con « · » y
  devuelven `noteNotice`; si solo una tiene nota, se conserva sin aviso; con `source = "grid"` (botón **+**) la nota
  existente no cambia. Una nota unida de más de 200 caracteres no fusiona y devuelve `noteTooLong`.
- La usan el carrito (T5), el borrador y el carrito de mesa (T4), el selector (T10) y, en el servidor, `sendRound` y
  `updateTableDraft` (T4).

### 5.6 `sendRound`, borrador y POS (modificados)

- `sendRound` (`src/order/rounds/use-cases/send-round.ts`): `RoundLineInput` gana `modifiers`; nueva dependencia
  `findSaleModifiers(productIds)`; precio con `priceCatalogLine`; agrupa con `mergeSaleLine` las líneas de **esta**
  ronda (los `DISH` no se fusionan; notas unidas con « · »). Una línea rechazada o una nota unida demasiado larga devuelve
  `{ success: false, type: "LineRejected", lineIndex, message }`: no se envía nada, el borrador queda intacto y la UI
  marca esa línea. El mozo no recibe aviso de precio: queda fijado al enviar (producto).
  - **Entre rondas:** `persist` sigue creando un `OrderItem` y un `OrderRoundItem` por línea de la ronda, aunque la
    línea coincida con una de una ronda anterior. No se escribe sobre un `OrderItem` ya enviado: `OrderRoundItem.orderItemId`
    es único, la cancelación calcula `productPrice × restante` sobre su `OrderItem` y la reimpresión de cada comanda lee lo
    que envió esa ronda. Así una línea a S/ 3.00 en la ronda 1 y a S/ 4.50 en la ronda 2 conserva cada precio.
  - **«El pedido las suma» (presentación):** `groupDisplayLines(lines)` (puro, `src/order/use-cases/group-display-lines.ts`,
    T1) descarta primero las líneas con cantidad 0 tras una cancelación (como `payTable`, `quantity.gt(0)`) y agrupa las
    que tienen igual `productId` + `modifiersKey` + `basePrice` + `productPrice` + costos de sus copias (por opción, en el
    orden de la huella), `priceSource = CATALOG`, sin `externalRef` y que no son plato. Así 25.00 + «Extra queso» 3.00 y
    24.00 + «Extra queso» 4.00 no se agrupan aunque los dos den 28.00, y cada sublínea muestra su costo. El grupo suma `quantity`, `discountAmount`, `netTotal` y `total`, conserva el precio
    unitario y lleva la nota y la descripción de la línea enviada primero (por `createdAt`, luego `id`). Las líneas
    `PROVIDED`, los platos y las de precio distinto no se agrupan. La clave no incluye el descuento de la línea: el
    grupo une líneas con descuentos distintos (o sin descuento) y suma sus `discountAmount`. Todo destino lee ese monto
    sumado (`discountAmount > 0` para mostrar el renglón de descuento) y ninguno lee el objeto `discount` de un miembro;
    `DocumentLine` no lo expone. Lo usan la cuenta de la mesa (`getTablePaymentData`,
    T6), la precuenta, el ticket, el PDF y el comprobante (`buildDocumentLines`, T8: un ítem por grupo) y el detalle del
    pedido (T12). Las rondas enviadas, la cancelación de ítems y la comanda siguen por ronda; cada comanda imprime la nota
    de su ronda.
- `updateTableDraft` (`src/table/draft-repository.ts`): cada ítem lleva `modifiers`; el servidor relee y guarda en el JSON
  `{ productId, productName, productPrice, quantity, notes, modifiersKey, modifiers: [...] }`; un elemento viejo sin
  `modifiers` se lee como lista vacía (`.default([])`); fusiona con `mergeSaleLine`. Guardar el borrador no rechaza por
  catálogo cambiado: si una línea no se puede valorar (opción desactivada), el JSON guarda las elecciones tal como
  llegaron con el último precio y la copia válidos de esa línea (en una línea nueva, el precio base y la copia de lo que sí
  existe). Ese precio solo se muestra; el envío vuelve a valorar y rechaza con `LineRejected`. Las lecturas del guardado
  van en lote: productos por `id IN` y modificadores con sus opciones filtrando por `companyId` (índice
  `(companyId, modifierId, active)`), nunca por línea.
  Una nota unida de más de 200 caracteres sí se rechaza al guardar (`LineRejected` con el índice), como en el cliente.
- `priceRetailOrder` (`src/order/use-cases/price-retail-order.ts`) en `create` del POS, **antes** de abrir el
  `withinTransaction` actual: es solo lectura y su verificación `PriceChanged` no necesita ser atómica con las
  escrituras, así que no alarga la ventana en la que `withinTransaction` cambia el cliente de todo el proceso. Ignora importes del cliente,
  relee productos y modificadores, aplica `priceCatalogLine`, luego `calculateDiscount` y `validatePayments`. Línea
  rechazada → `LineRejected` con `lineIndex`. Si algún `productPrice` recalculado difiere del enviado como
  `expectedProductPrice` (o el total del que vio el cajero) →
  `{ success: false, type: "PriceChanged", repriced: [{ lineIndex, productPrice }], total, previousTotal, message }` con
  «El precio de Hamburguesa clásica cambió. El total ahora es S/ 62.00 (antes S/ 59.00). Revisa y vuelve a cobrar». No
  registra nada.

### 5.7 Lectura de modificadores para vender

- `listSaleModifiers()` (`src/modifier/sale-actions.ts`, `products:read`): respuesta normalizada
  `{ modifiers: Record<modifierId, { name; minSelect; maxSelect; options }>; products: Record<productId, { modifierIds: string[]; needsSelector: boolean }> }`.
  Cada modificador activo asignado viaja una vez con sus opciones activas, aunque esté en 500 productos; `modifierIds`
  sigue el orden de la ficha; `needsSelector` es falso si todos los modificadores activos del producto son «Siempre
  incluido». Se carga una vez por pantalla y se recarga tras un
  `LineRejected` o `PriceChanged`.
- La lectura vive en `src/modifier/sale-catalog-repository.ts` (`readSaleCatalog`), no en `db_repository.ts`; al cliente
  solo viajan los campos de copia de cada modificador y opción.
- **Un producto sin modificadores nunca queda bloqueado por el catálogo** (decidido por el coordinador en la ronda de
  corrección de T10; motivo: el borrador de producto dice que un producto sin modificadores se agrega como hoy). Mientras
  el catálogo **carga**, el toque espera («Cargando opciones…»). Si **falla**, los productos se agregan como hoy, sin
  opciones, y la pantalla muestra un aviso que no bloquea con **Reintentar**; el aviso no afirma que un producto tenga
  opciones. La guarda de los obligatorios que faltan sigue siendo el servidor (`LineRejected`).
- `PriceChanged` devuelve, por línea, `productPrice`, `basePrice`, `modifiersKey` y la copia vigente de los modificadores:
  el carrito reemplaza las sublíneas para que la línea sume su precio nuevo.

### 5.8 `collectOrderPayment`: cobrar o emitir un pedido por cobrar

- **Dueño:** decisión pura en `src/order/use-cases/decide-collection.ts`; transacción en
  `src/order/collection-repository.ts`; borde en `src/order/collection-actions.ts`.
- **Input (Zod en `src/order/collection-schema.ts`):**

```ts
export const CollectOrderPaymentSchema = z.object({
  collectionId: z.string().uuid(),          // por intento; clave de «Consultar estado del pago»
  orderId: z.string().uuid(),
  expectedTotal: money,                     // total que vio el cajero
  expectedBalance: money,                   // saldo que vio el cajero
  cashShiftId: z.string().uuid(),
  amount: money,                            // 0 solo en modo emisión
  method: z.enum(["debit_card", "credit_card", "wallet", "cash", "combine"]).optional(), // ausente si amount = 0
  cashReceived: money.optional(),
  contributions: z.object({ cash: money, debit_card: money, credit_card: money, wallet: money }).optional(),
  wallet: z.object({ name: z.string().max(80), operationCode: z.string().max(100) }).optional(),
  receipt: TableReceiptSchema.optional(),   // obligatorio al saldar o emitir
}).strict();
```

- **Output:** `CollectionResult = { kind: "abono"; orderId; amount; method; balance } | { kind: "settled"; orderId;
  documentId; documentType; total } | { kind: "emitted"; orderId; documentId; documentType; total }`.
- **Fallas** (`CollectionFailure`, §6.5), con los textos del producto:

| `reason` | Cuándo | Mensaje (la UI lo completa con los campos) |
| --- | --- | --- |
| `not_collectible` | No cumple `collectibleOrderWhere` o es de otra empresa | «Este pedido no está por cobrar» |
| `total_changed` | `expectedTotal` difiere del total actual (y no aplica una falla anterior) | «El total del pedido cambió a S/ 1,021.00. El saldo ahora es S/ 621.00» (en emisión: «… Ahora tiene saldo S/ 43.00»); lleva `total`, `balance` |
| `balance_changed` | Mismo total, `expectedBalance` difiere (otro cobro o una anulación) | «El saldo cambió a S/ 178.00» (lleva `balance`) |
| `already_paid` | Ya `PAID` | «Este pedido ya está pagado» (lleva `documentId`) |
| `overpaid` | Saldo < 0, aunque la pantalla esté desactualizada | «Este pedido tiene pagado de más S/ 50.00 y no se puede cobrar» |
| `zero_balance` | Saldo 0 y `amount > 0` | «Este pedido ya no tiene saldo. Emite su comprobante» |
| `invalid_amount` | `amount ≤ 0` con saldo > 0, o `amount` > saldo | «El monto debe ser mayor que S/ 0.00 y no mayor que el saldo (S/ 578.00)» |
| `receipt_required` | Salda o emite sin `receipt` | «Elige el comprobante para cerrar la venta» |
| `zero_total_document` | Total 0.00 con boleta o factura | «Un comprobante electrónico no puede ser de S/ 0.00» |
| `no_cash_shift` | Sin caja, cerrada o distinta | «Abre la caja para cobrar» |
| `payment_invalid` | Reglas de medios (`buildPayments`) | Los de `payTable` |
| `stock` | Stock insuficiente al saldar o emitir | Lleva `productName`, `available`, `required`. La UI arma «No hay stock suficiente de Limonada (disponible 2, se necesitan 5)» y el final según el modo («… vuelve a cobrar» / «… vuelve a emitir el comprobante») y según `stock:create` («Registra un «Nuevo ajuste» de tipo «Incremento» en Movimientos de stock…» o «Pide a un cajero o administrador que registre el ajuste») |
| `stock_unverifiable` | Un producto de una línea no se encuentra al verificar el stock | «No se pudo verificar el stock de un producto del pedido. Revisa que siga existiendo y vuelve a intentar» |
| `document_failed` | Falla del comprobante | «No se registró el pago: no se pudo generar el comprobante (motivo)» o «No se emitió el comprobante (motivo)» |

- **Precedencia de `decideCollection`** (pura; recibe `{ total, paid, isPaid, isCollectible, documentId }` del pedido
  bloqueado y la entrada; `balance = total − paid` con pagos vigentes). Todo importe es `Prisma.Decimal`: `paid` se suma
  con `plus`, `balance` se resta con `sub` y las comparaciones usan `eq`/`lt`/`gt`. Con abonos de 100.10 y 200.20 sobre
  978.00, el saldo es exactamente 677.70 y un pago de 677.70 salda (con `number` daría 677.7000000000001 y quedaría como
  abono). La primera que aplica gana, en ambos modos:
  1. `already_paid` si el pedido está `PAID` (con `documentId`); `not_collectible` si no cumple el predicado o es de otra
     empresa.
  2. `overpaid` si `balance < 0`. Una pantalla abierta antes de la revisión de 978.00 a 350.00 con 400.00 pagados recibe
     «Este pedido tiene pagado de más S/ 50.00…», no `total_changed` [P45].
  3. `zero_balance` si `amount > 0` y `balance = 0`.
  4. `total_changed` si `expectedTotal ≠ total`, con `total` y `balance`. En modo emisión (`amount = 0`) con saldo, la UI
     termina con «Ahora tiene saldo S/ 43.00».
  5. `balance_changed` si `expectedBalance ≠ balance` (el total no cambió): otro cajero abonó o se anuló un abono.
  6. `invalid_amount` si `amount < 0`, `amount > balance`, o `amount = 0` con `balance > 0`.
  7. `receipt_required` si salda o emite sin `receipt`; `zero_total_document` si el total es 0.00 con boleta o factura.
  8. En la transacción, después: `no_cash_shift`, `payment_invalid`, `stock`, `stock_unverifiable`, `document_failed`.

  No hay versión del pedido: `Order.updatedAt` cambia con cada abono y anulación, y compararla haría inalcanzable
  `balance_changed`. Total y saldo vistos bastan para decidir qué mensaje corresponde.
- **Flujo:** 1) bloquea el pedido (`SELECT … FOR UPDATE` con `companyId`, solo columnas de cabecera); 2) busca pagos con
  `orderId` = ese pedido y ese `collectionId` y, si existen, devuelve el resultado registrado (reintento); esta búsqueda
  se repite al comienzo de cada intento de la transacción; un `collectionId` de otro pedido nunca se consulta ni se
  devuelve; un `P2002` sobre `Payment_orderId_collectionId_method_key` es la señal esperada de un envío duplicado
  simultáneo (se reintenta y se registra en `info`, no en `error`); 3) comprueba `PAID` y `collectibleOrderWhere`; 4) relee
  de los pagos vigentes solo `amount`, `method` y `voidedAt`; 5) `decideCollection` → `abono` (`0 < amount < balance`),
  `settle` (`amount = balance > 0`), `emit` (`amount = 0 = balance`) o falla; 6) bloquea la caja con
  `lockWorkingCashShift(tx, user)` (como `sharedCashShift` de `payTable`: la abierta de la empresa en restaurantes o la del
  usuario, solo `id` y `status`, `FOR UPDATE`; nunca `findWorkingCashShift`, que carga todo el turno); 7) salvo emisión,
  `buildPayments(input, amount)` y `validatePayments(amount, payments)` y crea los `Payment` con `collectionId`,
  `balanceAfter = sub(balance, amount)` (Decimal), `data.confirmedById`, `data.source = "order"`; 8a) abono: `paymentStatus = PARTIAL`;
  8b) saldo o emisión: lee ahora líneas y productos y llama a `settleOrder`. Un abono no lee líneas ni productos. Después
  del commit: `revalidatePath` y, si no es nota de venta, `enqueueDocumentTaxDispatch`. Nada se imprime tras un abono.
- **Reenvío de una emisión:** no deja `Payment`, así que el paso 2 no la encuentra y el paso 3 responde `already_paid`
  con `documentId`. La pantalla, que tras una falta de respuesta consulta con `verifyOrderCollection`, la muestra como
  «Comprobante emitido»; nunca se emite otro documento.
- **Lectura para la pantalla:** `findCollectibleOrder` devuelve `CollectibleOrderView` con líneas agrupadas
  (`groupDisplayLines`), total, pagado, saldo, estado, vendedor, pagos (con quién cobró, anulación y `shiftClosed`) y
  `hasClosedShiftAbonos`, que la pantalla de cobro usa para el aviso «Este pedido tiene abonos de cajas ya cerradas…».
  Los nombres de quien cobró (`data.confirmedById`) y de quien anuló (`voidedById`) salen de un solo
  `user.findMany({ where: { id: { in } }, select: { id, name } })` por pedido.
- **Vendedor y cliente:** el cobro no toca `sellerId` ni `customerId`. Si los datos del comprobante difieren de los del
  cliente del pedido, se crea un `Customer` y va en `Document.customerId`; si no, se usa `Order.customerId`.

### 5.9 `verifyOrderCollection`, `settleOrder` y `buildPayments`

- `verifyOrderCollection({ orderId, collectionId, kind })` (`payments:create`; `kind` = `collect` o `emit`, el intento que se consulta):
  `{ registered: true; result } | { registered: false; order: CollectibleOrderView }`. Busca pagos con ese
  `collectionId`: un intento `collect` está registrado solo si existe ese pago; un intento `emit` lo está además si el pedido
  tiene documento, y solo en pedidos por cobrar (con `externalRef` y sin sesión): un pedido de mesa o histórico con documento
  nunca responde «emitido». La UI bloquea **Cobrar** y **Emitir
  comprobante** del pedido mientras un intento esté sin respuesta. Un reenvío con el mismo `collectionId` nunca crea otro
  pago (paso 2 y unicidad parcial (`orderId`, `collectionId`, `method`)). La búsqueda exige que el pedido sea de la
  empresa de la sesión; uno ajeno responde como inexistente.
- `buildPayments(input, amount, canCollectCash) => response<Payment[]>` en `src/order/use-cases/build-payments.ts`: el
  bloque de `payTable` parametrizado por el importe.
- `settleOrder(tx, { user, order, payments, receipt, documentCustomerId, shiftId, config, status })` en
  `src/order/settle-order-repository.ts`: todo lo que llama recibe `tx` (como hoy en `payTable`: documento, numeración,
  cliente del comprobante y outbox). Descuenta stock (si falta, falla con `{ productName, available, required }` y la
  transacción se revierte); `payTable` traduce esa falla a su texto actual «Stock insuficiente: X. Solicita una revisión
  en caja», así que su comportamiento no cambia, y el cobro de pedidos usa el texto del producto. Después marca `PAID`, `paidAt = now()`, `cashShiftId`, `documentType` y el `status` pedido, crea el
  documento y la fila `DocumentTaxDispatch` si no es nota de venta. No toca `sellerId` ni `customerId`; `payTable` los
  sigue actualizando antes de llamarlo, como hoy. El descuento de stock es la lógica actual de `payTable` con una sola
  diferencia: los productos se leen una vez (`id IN` con `tx`: `id`, `name`, `stock`, `unitType` y sus ítems de paquete,
  en la misma forma que devuelve `findProduct`), más una segunda lectura por `id IN` de los productos componentes de los
  paquetes con su `stock`; `generateOrderStocksTransfers` recibe esa búsqueda en memoria en lugar de una consulta por
  línea. Un paquete falla por un componente: `productName` y `available` son los del componente y `required` es el
  `transfer.value` (cantidad del componente × cantidad de la línea). Todo sale de esas dos lecturas. Las escrituras siguen siendo un `product.updateMany` y un
  `stockTransfer.create` por transferencia. Un pedido de 100 líneas se salda dentro del `timeout` (prueba en T6). Moverlo a
  las exportaciones de `stock-transfer` queda fuera (cambiaría el cobro de mesas sin necesidad de esta función).
- `collection-repository.ts` reúne bloqueo, decisión y escrituras en una transacción, siguiendo deliberadamente el
  precedente de `payTable`: la decisión es pura (`decideCollection`) y se prueba sola; el repositorio solo ordena lecturas,
  bloqueos y escrituras.

### 5.10 `voidOrderPayment`: anular un abono

- **Dueño:** decisión pura en `src/order/use-cases/decide-payment-void.ts`; transacción en
  `src/order/payment-void-repository.ts`; borde en `src/order/payment-void-actions.ts`.
- **Input:** `VoidOrderPaymentSchema = z.object({ paymentId: z.string().uuid(), reason: z.string().trim().min(10).max(200) }).strict()`.
- **Guarda:** `payments:update` (ADMIN, CASHIER). Un vendedor recibe `{ success: false, type: "Unauthorized" }`.
- **Output:** `{ paymentId; orderId; balance; state: CollectibleState }`.
- **Fallas** (`PaymentVoidFailure.reason`): `reason_too_short` («Escribe el motivo (al menos 10 caracteres)», Zod),
  `shift_closed` («La caja de este abono ya se cerró y no se puede corregir desde el ERP. Antes de cobrar el saldo,
  confirma con el cliente cuánto pagó. Si el monto está mal, no cobres el saldo y avisa al administrador»; el abono sigue
  vigente), `order_paid` («El pedido ya está pagado»),
  `already_voided` («Este abono ya fue anulado»), `not_found` (pago inexistente, de otra empresa o de un pedido fuera de
  `collectibleOrderWhere`).
- **Flujo:** transacción `ReadCommitted` (§11), abierta con un `runInTransaction` inyectado: bloquea el pedido del pago,
  luego el pago, luego su caja (`FOR UPDATE`, y lee su estado después del bloqueo);
  `decidePaymentVoid` exige pedido no `PAID`, pago no anulado y caja abierta; escribe `voidedAt`, `voidedById`,
  `voidReason`; actualiza **siempre** la fila `Order` con `paymentStatus` (`PENDING` si no quedan pagos vigentes, si no
  `PARTIAL`) y `updatedAt = now()`, aunque `paymentStatus` no cambie. Esa escritura es obligatoria: un cobro
  `Serializable` que esperaba el bloqueo del pedido tomó su instantánea antes de la anulación; al ver la fila modificada
  por una transacción ya confirmada, su `FOR UPDATE` falla con `40001`, reintenta y lee el saldo nuevo
  (`balance_changed`). Sin ella, el cobro leería el abono anulado como vigente y podría saldar sobre un saldo viejo. Un pedido «Pagado de más» se
  anula igual. Después del commit: `revalidatePath`.
- **Reintento y consulta:** un segundo intento responde `already_voided` y nunca toca otro abono;
  `findPaymentVoidStatus(paymentId)` responde «Consultar estado» tras una falta de respuesta; un pago de otra empresa
  responde `not_found`.

### 5.11 Totales y reporte de caja

- **Qué pagos cuentan** (`countedShiftPaymentWhere(shiftId)`, en `src/cash-shift/db_repository.ts`): pagos con
  `cashShiftId` = caja y `voidedAt: null` cuyo pedido no está `CANCELLED` y que cumplen una de dos condiciones:
  - la regla actual: el pedido está en `validOrderIds` (pedido de la caja, `PAID`);
  - el agregado: el pedido tiene `externalRef` (abonos y pagos que saldan pedidos por cobrar).

  Es una sola condición `OR` sobre cada pago, así que un pago que cumple las dos cuenta una vez. Para una empresa sin
  pedidos con `externalRef`, el conjunto es exactamente el de hoy.
- **Cómo se calcula en cada render.** `findWorkingCashShift` corre en cada página del dashboard, así que el mapeo
  `prismaCashShiftToCashShift` no carga nada nuevo. El conjunto se parte en dos mitades disjuntas por `externalRef`:
  - **Sin `externalRef`:** la regla y la fórmula de hoy, en memoria, sobre los pedidos y pagos que el mapeo ya carga:
    `validOrderIds` (de la caja, `PAID`, no `CANCELLED`), totales por medio con `sumPaymentsAmount` y
    `amountInCashRegister` con `Σ Order.total` de esos pedidos. Solo se excluyen de esa suma los pedidos con
    `externalRef`.
  - **Con `externalRef`:** en memoria sobre los pagos de la caja que el mapeo ya carga (`include: { payments }`, con
    `voidedAt`). Los pedidos de la caja ya están cargados; para los pagos cuyo pedido no es de la caja (abonos y saldos de
    pedidos de otras cajas) se hace un solo `order.findMany({ where: { id: { in: foreignIds }, companyId }, select: { id, externalRef, status } })`,
    y solo si `foreignIds` no está vacío. Se suman los pagos vigentes de pedidos con `externalRef` no cancelados a los
    totales por medio, al ingreso y a `amountInCashRegister`, con `Prisma.Decimal`. Una caja sin pagos de pedidos ajenos
    no hace ninguna consulta nueva por render; una con ellos (también un turno histórico de una empresa sin la
    integración) hace solo esa lectura por id.

  Así `amountInCashRegister` de una empresa sin la integración es exactamente el de hoy, aunque algún turno histórico
  tenga pagos de un pedido en otra caja, y una venta saldada en esta caja suma lo cobrado aquí y no su total (los abonos
  anteriores ya sumaron en su caja).
- **Solo en el reporte.** `abonos[]`, los abonos anulados y `collectedInShift` / `priorAbonos` por venta se leen en
  `listShiftReportData(shiftId)`, que solo carga la página del reporte: pagos vigentes y anulados de la caja de pedidos con
  `externalRef` (con pedido, cliente y nombres en un solo `user.findMany`) y, para las ventas de la caja con
  `externalRef`, sus pagos vigentes de todas las cajas en una sola consulta:
  `payment.findMany({ where: { orderId: { in }, voidedAt: null }, select: { orderId, cashShiftId, amount } })`.
- **Lista de cajas.** `getManyCashShifts` / `listCashShifts` siguen igual (suman `Order.total` de los pedidos de cada
  caja, como hoy). El producto no define esa columna, y cambiarla alteraría las cifras de empresas sin la integración (hoy
  incluye pedidos cancelados). Una caja con solo abonos muestra ahí 0.00 y su «Ingreso» real en el reporte; queda en
  pendientes (§17).
- **`buildShiftReport`** (`src/cash-shift/use-cases/build-shift-report.ts`, puro). Recibe los pagos contados, los abonos
  anulados de la caja y las ventas de la caja (`cashShift.orders`, con sus pagos vigentes de todas las cajas). Devuelve:
  - totales por medio e `ingreso = Σ pagos contados`;
  - `amountInCashRegister` con la fórmula de las dos mitades de arriba;
  - `sales[]` como hoy, con las anuladas marcadas «Venta anulada» y sin sumar. Las ventas con `externalRef` llevan
    `collectedInShift` (pagos vigentes del pedido en esta caja) y `priorAbonos` (pagos vigentes de otras cajas). El
    agregado se muestra si el pedido tuvo algún abono o se cerró por emisión. Una venta saldada con un solo pago no lo
    muestra y cuenta su total como cobrado;
  - `abonos[]`: los pagos contados de pedidos con `externalRef` cuyo pedido **no** quedó pagado en esta caja
    (`!(paymentStatus = PAID && Order.cashShiftId = caja)`), más todos los abonos anulados en esta caja aunque su pedido
    se haya pagado en ella. Cada uno lleva pedido, cliente, medio, monto, `balanceAfter` (el saldo que quedó) y, si se
    anuló, quién, cuándo y el motivo;
  - el invariante `ingreso = Σ collectedInShift (ventas no anuladas) + Σ abonos vigentes`, verificado en pruebas, también
    con una venta anulada en el turno.
- **Estabilidad.** La clasificación se calcula, pero no puede cambiar tras el cierre, por tres razones:
  - un pedido queda pagado en la caja abierta del cobro o de la emisión, nunca en una caja cerrada, así que la condición
    «pagado en esta caja» de una caja cerrada ya no cambia;
  - un abono de una caja cerrada no se anula;
  - un pedido gestionado no se cancela.

  Así, el reporte del 10/12 muestra lo mismo después de saldar el pedido el 20/12 [P40]. Un abono y el saldo (o la
  emisión) en la misma caja van solo a «Cobrado en este turno» [P44]. Es la corrección de la consulta anterior por
  `balanceAfter > 0`, que listaba ese abono dos veces.
- **Utilidad:** sin cambio. Se calcula sobre `cashShift.orders`, y `settleOrder` deja la venta en la caja que la salda.
- **Fecha de venta:** `saleDateFilter(range)` pasa a `OR: [{ paidAt: range }, { paidAt: null, …regla actual }]` y
  `SALE_DATE_SQL` a `COALESCE(o."paidAt", <expresión actual>)`.
  - Un pedido `PARTIAL` sigue fuera, porque no está `PAID` ni `COMPLETED`.
  - Filtrar por el día de un abono no lista la venta [P39].
  - El aviso de pedidos sin cobrar del cierre no cambia.
  - La «Fecha de venta» visible se muestra solo en pedidos con `externalRef` y `paidAt`.

### 5.12 `authenticateIntegration`

- **Dueño:** `src/integration/auth.ts`. Lee `readIntegrationEnv(process.env)` en cada petición. 1) sin token o sin
  empresa → `503 INTEGRACION_NO_CONFIGURADA`; 2) sin `Bearer` → `401 NO_AUTENTICADO`; 3) compara `sha256` de ambos con
  `timingSafeEqual` → si difiere, `401`; 4) devuelve `IntegrationContext = { companyId; name: string | null }`.
  `assertBodyCompany` responde `403 EMPRESA_NO_PERMITIDA` si `body.companyId` viene y difiere.
  `isIntegrationCompany(companyId)` compara con `INTEGRATION_COMPANY_ID` para el menú.

### 5.13 `syncModifier`

- **Dueño:** `src/integration/use-cases/sync-modifier.ts`; plan puro en `src/modifier/use-cases/plan-modifier-sync.ts`.
- **Flujo:** transacción; bloquea el modificador por (`companyId`, `externalRef`); verifica productos (`404`);
  `planModifierSync(current, desired)` da las operaciones mínimas; plan vacío no escribe (misma respuesta, sin tocar
  `updatedAt`); aplica; responde `201` o `200` sin la implícita. Fallas `400 SOLICITUD_INVALIDA`,
  `400 COSTO_Y_OPCIONES`, `404 NO_ENCONTRADO` (`api-integraciones.md §5.1`).
- **Reglas que no aplica:** `planModifierSync` no exige las reglas propias del catálogo del ERP: al menos dos opciones
  activas [P3], mínimo ≤ opciones activas [P4] ni máximo ≤ opciones. El contrato acepta `opciones` con un elemento y no
  tiene código de error para ellas. Esas reglas viven solo en `planModifierEdit`. Del mismo modo, el tope de 10 por
  opción es de la venta con sesión (`priceCatalogLine`, `ModifierSelectionSchema`); las líneas de la API usan los límites
  de `api-integraciones.md`.
- **Referencias repetidas:** una `referenciaExterna` repetida en `opciones[]` la rechaza el esquema con
  `400 SOLICITUD_INVALIDA` y su campo en `detalle`, sin tocar la base. Los `productoIds` repetidos no los prohíbe el
  contrato: se deduplican conservando el primer orden antes de verificar y asignar.
- **Unicidad:** solo un `P2002` del modelo `Modifier` sobre (`companyId`, `externalRef`) (carrera de dos altas) se
  reintenta una vez; cualquier otro `P2002` responde `500 ERROR_INTERNO` y se registra.
- **Escritura en lotes** (hasta 500 `productoIds` y 50 opciones): productos con un `count` sobre `id IN … AND companyId`;
  opciones nuevas con un `createMany`; cambios de opciones agrupados en un `UPDATE … FROM (VALUES …)`; asignaciones con
  un `createMany` y un `deleteMany`, y un `UPDATE` agrupado de `sortOrder` donde cambió. Un número fijo de enunciados,
  con `timeout: 15000`.
- **Dependencias:** el caso de uso recibe `{ runInTransaction, repo }`; la ruta inyecta un `runInTransaction` sobre
  `basePrisma().$transaction` y el repositorio recibe `tx`. Igual en §5.14.

### 5.14 `createIntegrationOrder` y `replaceIntegrationOrderLines`

- **Dueño:** `src/integration/use-cases/create-order.ts` y `replace-order-lines.ts`; persistencia en
  `src/order/provided-order-repository.ts`.
- **Crear:** existe por referencia → `200` con `reutilizado: true`; uno nuevo → `201` con `reutilizado: false`. Valida
  productos, cliente y vendedor (`404`; el cliente se referencia, nunca se crea), cantidad (`422 CANTIDAD_INVALIDA`; Zod
  acepta cualquier número para que llegue aquí), `precioUnitario < 0` (`422 PRECIO_INVALIDO`; Zod acepta el signo para que llegue aquí),
  selecciones y total
  (`422 TOTAL_NO_COINCIDE`); una transacción crea pedido (`RETAIL`, `PENDING`, `PENDING`, `externalRef`, sin caja),
  líneas `PROVIDED` y copias. Solo un `P2002` del modelo `Order` sobre (`companyId`, `externalRef`) (dos `POST`
  simultáneos) relee fuera de la transacción fallida y responde `200 reutilizado`; cualquier otro `P2002` responde
  `500 ERROR_INTERNO` y se registra. Un pedido de total 0.00 queda «Por emitir comprobante» por derivación.
- **Referencias repetidas:** una `lineas[].referenciaExterna` repetida la rechaza el esquema con `400 SOLICITUD_INVALIDA`
  (`detalle` con `lineas[i].referenciaExterna`), antes de tocar la base, tanto al crear como al reemplazar. La revisión no
  traduce ningún `P2002`.
- **Orden de la respuesta:** el presentador devuelve `lineas[]` en el orden del cuerpo recibido (por índice de la
  petición), no en el de la relectura.
- **Reemplazar:** transacción con `FOR UPDATE` del pedido por (`companyId`, `externalRef`); `decideRevision`, en este
  orden: misma `revisionReferencia` y mismo `revisionNumero` → `replay` (`200` con el estado actual y `reutilizado: true`,
  aunque el pedido ya tenga comprobante); misma `revisionReferencia` con otro número, o mismo número con otra referencia →
  `409 REVISION_EN_CONFLICTO`; número menor al aplicado → `409 REVISION_OBSOLETA`; con documento →
  `409 PEDIDO_CON_COMPROBANTE`; si no, `apply` (`reutilizado: false`). Mismas validaciones; empareja por `externalRef`;
  recalcula totales y compara con `total`; guarda siempre `total`, `clientRevisionRef`, `clientRevision` y
  `revisedAt = now()` en la fila `Order` (aunque el total no cambie; no se optimiza a una escritura vacía, por la misma
  razón que en §5.10).
  `paymentStatus` no cambia: el estado visible se deriva (§6.6). El presentador pone `reutilizado: true` solo en un
  reintento y la respuesta lleva `revisionAplicada` (`api-integraciones.md §5.3`).
- **Escritura en lotes** (máximo del contrato: 100 líneas × 20 modificadores = 2,100 filas). Lecturas: productos con un
  `id IN`, modificadores gestionados por referencias sin repetir, y en la revisión las líneas actuales con sus copias en
  una sola consulta. Escrituras con ids generados en la aplicación: un `createMany` de `OrderItem`, un `createMany` de
  todas las `OrderItemModifier`; en la revisión, además, un `deleteMany` de las líneas ausentes, un `deleteMany` de las
  copias de las líneas que cambian y un `UPDATE … FROM (VALUES …)` de las líneas emparejadas. La transacción usa
  `timeout: 15000` y `maxWait: 5000`, y una prueba de T3 comprueba que crear y revisar al máximo terminan dentro.

### 5.15 Bloqueo de lo gestionado y anulación

- Escrituras de sesión del catálogo: relee en la transacción y, si `isManagedExternally`, devuelve
  `{ success: false, type: "ManagedExternally", message: managedMessage(name) }`; el repositorio filtra además
  `externalRef: null`, y la escritura del modificador es un `updateMany` con `{ id, companyId, externalRef: null }`: si
  no actualiza exactamente una fila responde `ManagedExternally`, así que ni una carrera toca lo gestionado.
- Asignación desde la ficha: `setProductModifiers` conserva las asignaciones gestionadas y solo escribe las del ERP.
- Pedidos gestionados: ninguna acción de sesión edita líneas de un pedido sin sesión (las rondas exigen `TableSession`).
  `cancelOrder` rechaza un pedido con `externalRef`: «Este pedido lo administra Tienda Web y no se puede anular desde el
  ERP» (sin nombre: «una integración externa»), `type: "ManagedExternally"`.

### 5.16 `buildDocumentLines` y texto del ítem

- `DocumentLine` gana `description: string | null` y `modifiers: DocumentLineModifier[]`.
- `documentItemText(line)` (puro): `nombre · descripción · Modificador: opción · Modificador ×2`; FactPro lo trunca a
  `DOCUMENT_ITEM_TEXT_MAX` con «…». Ticket, precuenta, PDF y detalle usan el texto completo con sublíneas «·»; la nota
  nunca sale.
- `buildDocumentLines` aplica antes `groupDisplayLines` (§5.6): dos rondas con la misma «Limonada» al mismo precio dan
  un ítem de cantidad 2; a precios distintos, dos ítems. El comprobante, el ticket, la térmica y el PDF salen de esas
  líneas, así que coinciden.
- Reimprimir un documento emitido antes de esta función agrupa sus ítems en el PDF y el ticket: los totales coinciden y
  el XML ya enviado conserva sus ítems. El fundador lo confirma en el PR final.

### 5.17 Catálogo y ficha de producto

- `saveModifier(input)` (`src/modifier/actions.ts`, `products:update`), con `ModifierFormSchema` (`id?`,
  `expectedUpdatedAt?` obligatorio al editar, nombre, tipo, opciones, mínimo, máximo, `active`). Reglas del producto:
  nombre único entre los activos del ERP, opción repetida, mínimo ≤ máximo ≤ opciones activas, mínimo ≤ opciones activas
  al desactivar una. Una transacción: bloquea, rechaza gestionado, compara `updatedAt` con `expectedUpdatedAt` → si
  difiere, `ModifierChanged` («Este modificador cambió mientras lo editabas. Recarga para ver la versión actual y vuelve a
  aplicar tus cambios») sin guardar; aplica `planModifierEdit` (desactiva, no borra) y toca siempre
  `Modifier.updatedAt`. Repetir el mismo guardado deja el mismo estado. El nombre único entre los activos del ERP [P5] lo
  garantiza además un índice único parcial en base (§7.1): si dos guardados simultáneos crean el mismo nombre, el segundo
  recibe `P2002` y responde el mismo mensaje de nombre repetido.
- Guardar producto (`POST /api/products` y `PUT /api/products/[id]`): el cuerpo gana `modifierIds`; una
  `basePrisma().$transaction(async (tx) => …)` guarda el producto y llama a `setProductModifiers(tx, …)`. Cumple la regla de
  §11 así:
  - **Editar:** `updateProductWithin(tx, product)` es el callback actual de `update`, cuyos llamados
    (`assertActiveKitchen`, `updateSingleProduct`, `updatePackageProduct`, `updateServiceProduct`, `updateDishProduct`) ya
    reciben `db`. La transacción conserva `Serializable`, como hoy.
  - **Crear:** `createSingleProduct`, `createServiceProduct`, `createPackageProduct` y `createDishProduct` ganan
    `db: Prisma.TransactionClient` y dejan de usar `prisma()`; `createDishProduct` deja de abrir su propia transacción
    cuando recibe `db`. `createProductWithin(tx, product)` llama a `assertActiveKitchen(tx, …)` y a la variante. La
    transacción es `Serializable` para platos (como hoy) y `ReadCommitted` para el resto (hoy no tienen transacción). Las
    fotos y categorías se guardan después del commit, como hoy, con su mensaje actual si fallan.
  - `create` y `update` actuales envuelven esas funciones en su propia transacción, así que los demás llamadores (ruta sin
    modificadores, semillas) no cambian. Una prueba fuerza una falla de `setProductModifiers` y comprueba que no queda el
    producto, sus ítems de paquete ni ninguna asignación.
  - Nunca `withinTransaction`. `setProductModifiers` rechaza si un modificador nuevo en la lista está inactivo o gestionado:
  `{ type: "ModifierUnavailable", modifierIds, message: «Este modificador ya no se puede asignar» }`, sin guardar nada.
  También rechaza un modificador del ERP cuyo nombre coincide, sin distinguir mayúsculas, con el de otro asignado al
  producto (gestionado incluido): `{ type: "DuplicateModifierName", modifierIds, message: «Este producto ya tiene un
  modificador llamado «Salsas». Cambia el nombre de uno de los dos» }`. El buscador de la ficha hace la misma comprobación
  antes de agregar. Nombre único entre los activos del ERP y cantidad máxima de 10 por opción, como en el producto.
- Decisiones de la implementación de la ficha (T11):
  - **Posición de la sección:** en los cajones de producto y de paquete «Imágenes» es la primera sección, así que
    «Modificadores» va al final, después de «Precios»; en el cajón de servicio va antes de «Imágenes».
  - **Sin confirmación de descarte en el cajón de producto:** el supuesto de reutilizar «la confirmación de descarte que
    el panel ya tiene» era erróneo. El panel del catálogo sí pregunta «¿Descartar los cambios?», pero el cajón del
    producto no tiene esa confirmación y no se añadió.
  - **Nombre repetido solo con un modificador nuevo:** `setProductModifiers` rechaza el nombre repetido únicamente si
    interviene un modificador recién agregado; si no, un producto con una colisión previa (por ejemplo, de una
    sincronización de la integración) nunca podría guardarse. La interfaz marca ambas filas.
  - **Deuda de orden de venta:** las asignaciones del ERP toman `sortOrder` = máximo gestionado + 1 + posición; una
    sincronización posterior con un `sortOrder` mayor puede intercalarse con ellas en el orden de venta.
  - **Error de unicidad:** el mensaje de nombre repetido solo sale cuando el `P2002` viene del índice
    `Modifier_companyId_lower_name_active_erp_key`; cualquier otra violación única se registra y responde el error
    genérico. Las funciones `createProductWithin` y `updateProductWithin` descartan `modifierIds` antes de escribir el
    producto.
- `negativePriceRisk(price, modifiers)` (puro): suma por modificador los costos negativos elegibles con cantidad 1 (los
  más negativos hasta `maxSelect`; los «Siempre incluido» siempre); `true` si `price + Σ < 0`. Solo avisa.

### 5.18 Lectores de pagos y pagos anulados

Un abono anulado queda en la tabla `Payment` para siempre, también después de saldar el pedido. Regla: toda suma, todo
medio de pago impreso o exportado y todo desglose usa solo pagos vigentes; los anulados se muestran únicamente en el
bloque «Pagos» del detalle y en el reporte del turno, marcados.

| Lector | Cambio | Tarea |
| --- | --- | --- |
| Lectura del pedido (`src/order/db_repository.ts`, mapeo de `payments`) | `Order.payments` = solo vigentes; los anulados van aparte en `Order.voidedPayments`. Detalle, ticket, térmica (`receipt-builder.ts`), PDF (`voucher.tsx`) y precuenta quedan bien sin tocarlos | T0 |
| Documento (`src/document/db_repository.ts` L402/L429) | `payments: { where: currentPaymentWhere }`. Alimenta la columna de medio del reporte de ventas y la hoja SIRE | T0 |
| Efectivo esperado del dashboard (`findCashSummary`) | `where: { cashShiftId: { in }, method: "CASH", voidedAt: null, OR: [{ order: { ...buildCompletedOrderWhere(query), externalRef: null } }, { order: { externalRef: { not: null }, status: { not: "CANCELLED" } } }] }`: lo mismo que cuenta la caja, así que la diferencia coincide con el cierre. Sin la integración, idéntico a hoy | T7 |
| Desglose por medio (`findPaymentBreakdown`) y medios de la lista de ventas del dashboard | Añaden `voidedAt: null`. Siguen siendo ventas (pedidos completados en el rango): un abono sin saldar no es venta | T7 |
| Totales y reporte del turno | §5.11 | T7 |
| Saldos, Pedidos por cobrar, cobro y anulación | `currentPaymentWhere` | T6, T13 |
| `payments.length` en mesas, borrador y rondas | Sin cambio (pedidos con sesión, nunca con abonos anulados) | — |

## 6. Dominio y tipos

**Propiedad de los tipos compartidos:** T0 crea y es dueño de `src/modifier/types.ts`, `src/order/types.ts`,
`src/lib/types.ts`, `src/order/current-payments.ts` y `src/order/collectible.ts`, con exactamente lo de esta sección. T1
los importa y no los crea ni los edita. Los tipos que usa una sola pieza de T1 viven en su archivo (`ModifierSyncPlan`
en `plan-modifier-sync.ts`, `CatalogLineRejection` en `price-catalog-line.ts`, `SaleLine` y `MergeResult` en
`merge-sale-line.ts`), y los de la API en `src/integration/types.ts`, que es de T1.

### 6.1 `src/modifier/types.ts` (T0)

```ts
export type ModifierSelectionInput = Readonly<{ modifierId: string; optionId?: string; quantity: number }>;
export type ModifierOptionView = Readonly<{ id: string; name: string; cost: Prisma.Decimal; implicit: boolean;
  active: boolean; sortOrder: number; externalRef: string | null }>;
export type SaleModifier = Readonly<{ id: string; productId: string; name: string; minSelect: number;
  maxSelect: number | null; active: boolean; sortOrder: number; externalRef: string | null;
  options: ReadonlyArray<ModifierOptionView> }>;
export type ManagedModifier = Omit<SaleModifier, "productId" | "externalRef"> &
  Readonly<{ externalRef: string; productIds: string[] }>;
export type CatalogModifier = Omit<SaleModifier, "productId"> & Readonly<{ productCount: number; updatedAt: Date }>;
```

### 6.2 `src/order/types.ts` (T0)

```ts
export type PriceSource = "catalog" | "provided";
export type OrderItemModifierSnapshot = Readonly<{
  modifierId: string | null; optionId: string | null; modifierName: string; optionName: string | null;
  quantity: number; cost: number; modifierExternalRef: string | null; optionExternalRef: string | null; sortOrder: number;
}>;
// OrderItem gana: basePrice: number | null; priceSource: PriceSource; modifiersKey: string;
//                 modifiers: OrderItemModifierSnapshot[]; description: string | null; externalRef: string | null
// Order gana:     externalRef: string | null; clientRevision: number | null; revisedAt: Date | null; paidAt: Date | null;
//                 voidedPayments: Payment[]   (Order.payments queda solo con los vigentes, §5.18)
export type PaymentStatus = "pending" | "partial" | "paid";
// PaymentGeneralData gana: collectionId?: string | null; balanceAfter?: number | null; collectedById?: string | null;
//                          voidedAt?: Date | null; voidedById?: string | null; voidedByName?: string | null; voidReason?: string | null
```

`PaymentStatus` también se amplía en `src/document/types.ts`, `src/table/types.ts` y
`src/dashboard/use-cases/calculate-dashboard-summary.ts` (T0).

### 6.3 `src/lib/types.ts` (T0)

`ErrorResponse["type"]` gana `"ManagedExternally" | "LineRejected" | "ModifierChanged" | "ModifierUnavailable" | "DuplicateModifierName" | "PriceChanged"`,
y `ErrorResponse` gana los opcionales `lineIndex?: number`, `modifierIds?: string[]`,
`repriced?: { lineIndex: number; productPrice: number }[]`, `total?: number` y `previousTotal?: number`, que la UI usa
para decidir.

### 6.4 `src/integration/types.ts` y `schemas.ts` (T1)

```ts
export type IntegrationErrorCode = "SOLICITUD_INVALIDA" | "COSTO_Y_OPCIONES" | "NO_AUTENTICADO" | "EMPRESA_NO_PERMITIDA"
  | "NO_ENCONTRADO" | "REVISION_OBSOLETA" | "REVISION_EN_CONFLICTO" | "PEDIDO_CON_COMPROBANTE" | "MODIFICADOR_DESCONOCIDO"
  | "MODIFICADOR_INACTIVO" | "OPCION_DESCONOCIDA" | "OPCION_INACTIVA" | "OPCION_REQUERIDA" | "OPCION_NO_APLICA"
  | "TOTAL_NO_COINCIDE" | "PRECIO_INVALIDO" | "CANTIDAD_INVALIDA" | "ERROR_INTERNO" | "INTEGRACION_NO_CONFIGURADA";
export type IntegrationFailure = Readonly<{ success: false; message: string; code: IntegrationErrorCode;
  details?: ReadonlyArray<{ campo: string; valor?: unknown }> }>;
export type IntegrationResponse<T> = successResponse<T> | IntegrationFailure;
```

Límites en `src/integration/limits.ts`. Importes con el patrón del contrato `/^-?\d+\.\d{2}$/`; solo `costo` (de
modificador y de opción, columna `Decimal(10,2)`) añade el tope de 8 dígitos enteros, porque un valor mayor no cabe en la
columna y fallaría como `500`. `total` y `precioUnitario` no llevan tope (columnas `Decimal` sin precisión).
`precioUnitario` admite signo: el negativo lo rechaza el caso de uso con `422 PRECIO_INVALIDO`, como dice
`api-integraciones.md`, aunque el OpenAPI lo declare `ImporteNoNegativo`. Del mismo modo, `lineas[].cantidad` es
`z.number()` sin mínimo y el caso de uso responde `422 CANTIDAD_INVALIDA` a una cantidad ≤ 0 o decimal en un producto por
unidad, aunque el OpenAPI declare `exclusiveMinimum: 0`. Ambas se registran como discrepancias del OpenAPI a corregir en
el contrato, sin cambiar el comportamiento. Los objetos no usan `.strict()`: el OpenAPI no declara
`additionalProperties: false` y el contrato responde `400` solo a JSON mal formado, campos faltantes o formatos
inválidos, así que un campo desconocido se ignora. Un `superRefine` rechaza una `referenciaExterna` repetida en
`lineas[]` (crear y reemplazar) y en `opciones[]` (sincronizar) con `400 SOLICITUD_INVALIDA` y el campo repetido en
`detalle`, como piden `api-integraciones.md` §5.1 y §5.2. `companyId` se lee aparte para `assertBodyCompany`. Errores de Zod
traducidos a `detalle` con la notación del contrato.

### 6.5 Cobro y anulación (T6, T13)

```ts
// src/order/collection-schema.ts (T6)
export type CollectionFailure = Readonly<{ success: false; message: string; reason:
  | "not_collectible" | "total_changed" | "balance_changed" | "already_paid" | "overpaid" | "zero_balance"
  | "invalid_amount" | "receipt_required" | "zero_total_document" | "no_cash_shift" | "payment_invalid" | "stock" | "stock_unverifiable"
  | "document_failed";
  total?: number; balance?: number; documentId?: string;          // number solo al presentar; el cálculo es Decimal
  productName?: string; available?: number; required?: number }>;
export type CollectionResponse = successResponse<CollectionResult> | CollectionFailure;

// src/order/payment-void-schema.ts (T13)
export type PaymentVoidFailure = Readonly<{ success: false; message: string;
  reason: "reason_too_short" | "shift_closed" | "order_paid" | "already_voided" | "not_found" | "unauthorized" }>;
export type PaymentVoidResponse = successResponse<PaymentVoidResult> | PaymentVoidFailure;
```

Existen porque la pantalla decide por `reason` y arma sus mensajes y acciones (**Usar el saldo**, enlace al comprobante,
Movimientos de stock) con los campos.

`src/order/current-payments.ts` (T0): `currentPaymentWhere: Prisma.PaymentWhereInput = { voidedAt: null }` e
`isCurrentPayment(p) = p.voidedAt == null`. Todo saldo, total de caja, resumen, reporte y lector de pagos de §5.18 los
usa.

### 6.6 Pedido por cobrar y su estado visible (T0)

`src/order/collectible.ts`:

```ts
export const collectibleOrderWhere = (companyId: string): Prisma.OrderWhereInput => ({
  companyId, externalRef: { not: null }, tableSession: null, documents: { none: {} },
  status: { notIn: ["CANCELLED", "COMPLETED"] },
});
export type CollectibleState = "pending" | "partial" | "overpaid" | "zero_balance" | "paid";
export function collectibleState(i: { total: Prisma.Decimal; paid: Prisma.Decimal; hasDocument: boolean }): CollectibleState;
// paid (con documento) | overpaid (paid > total) | zero_balance (paid = total, incluido 0 = 0) | partial (0 < paid < total) | pending (paid = 0 < total)
```

El nombre exacto de la relación con la sesión y los documentos se ajusta al esquema al implementar. `paymentStatus`
guarda `PENDING` / `PARTIAL` / `PAID`; «Pagado de más» y «Por emitir comprobante» se derivan de total y pagos vigentes,
porque una revisión o una anulación cambian la relación sin pasar por el cobro.

```text
creación total > 0 ─▶ pending ─abono─▶ partial ─pago que salda─▶ paid (+ Document, COMPLETED, paidAt)
creación total = 0 ─▶ zero_balance ─Emitir comprobante─▶ paid
partial ─revisión─▶ partial | overpaid | zero_balance        partial ─anular abono─▶ pending | partial | zero_balance
overpaid ─revisión / anular abono─▶ overpaid | zero_balance | partial      zero_balance ─revisión / anular─▶ partial | pending | overpaid
```

### 6.7 Autoridad por capa

| Capa | Tipos y autoridad |
| --- | --- |
| Cliente | `ModifierSelectionInput[]`, `modifiersKey` y `mergeSaleLine` para agrupar y avisar; `collectionId` por intento; nunca un importe que el servidor use como verdad |
| Acciones de sesión | Zod; precio `CATALOG` sobre datos releídos; versión del modificador (`expectedUpdatedAt`); total y saldo vistos en el cobro; permiso (`payments:update` para anular) |
| Route handlers de la API | Zod sin `.strict()`; empresa de la variable de entorno; precio `PROVIDED` tal cual |
| Repositorios | Filtran por `companyId`; `externalRef: null` en escrituras de sesión del catálogo; `currentPaymentWhere` en toda suma |

## 7. Persistencia

### 7.1 Esquema

Modelos y columnas de `modificadores.md §3`, más estos añadidos aditivos:

| Cambio | Razón |
| --- | --- |
| `enum OrderPaymentStatus { PENDING PARTIAL PAID }` | `modificadores.md §7.4` |
| `Order.revisedAt DateTime?` | «Actualizado por Tienda Web el …» en el detalle; `updatedAt` cambia también con cada cobro |
| `Order.paidAt DateTime?` | Fecha de venta: la del pago que salda o la de la emisión (que no tiene pago). Históricos con `null` conservan su regla |
| `Payment.collectionId String?` con índice único parcial (`orderId`, `collectionId`, `method`) `WHERE "collectionId" IS NOT NULL` | «Consultar estado del pago» y reintento sin duplicar, acotado al pedido; los pagos existentes (todos con `null`) no entran en el índice |
| `Payment.balanceAfter Decimal?` (sin precisión, como `Payment.amount` y `Order.total`) | Saldo que quedó tras el cobro, mostrado en «Abonos de pedidos por cobrar»; sin tope para que un total grande que la API acepta no desborde la columna |
| `Modifier`: índice único parcial (`companyId`, `lower(name)`) `WHERE "active" = true AND "externalRef" IS NULL` | Nombre único entre los activos del ERP [P5], también con guardados simultáneos. Tabla nueva y vacía: va en la migración aditiva |
| `Payment.voidedAt DateTime?`, `voidedById String?` (relación con `User`), `voidReason String? @db.VarChar(200)` | Anular abono: el abono no se borra y guarda quién, cuándo y por qué |
| `Payment`: `@@index([orderId])`, `@@index([cashShiftId])` | Pagos del pedido dentro del cobro y la anulación; pagos de la caja; subconsulta de `SALE_DATE_SQL`. Sin ellos, cada transacción `Serializable` registra la lectura de toda la tabla y choca con cualquier otro pago de cualquier empresa |
| `Document`: `@@index([orderId])`, `@@index([companyId, series, number])` | `documents: { none: {} }` del predicado; numeración dentro de la transacción |
| `Order`: `@@index([cashShiftId])` | `cashShift.orders` en cada render y en el reporte |
| `Order`: índice parcial (`companyId`, `createdAt`) `WHERE "externalRef" IS NOT NULL AND status NOT IN ('CANCELLED', 'COMPLETED')` | Pedidos por cobrar ordenados por antigüedad y `hasCollectibleOrders`; diminuto. `status` y `paymentStatus` no sirven como índice (poca selectividad), así que no se crea `(companyId, status, paymentStatus)` |
| Clave foránea `Payment.voidedById → User` con `onDelete: SetNull` | Creada `NOT VALID` y validada en otra migración (§7.2). Borrar un usuario no se bloquea; el abono sigue anulado y el bloque «Pagos» muestra «Anulado el … · Motivo: …» sin el nombre |
| Relaciones inversas (`Company`, `Product.modifiers`, `OrderItem.modifiers`, `User.voidedPayments`) | Requisito de Prisma |

SQL a mano (Prisma 5 no expresa índices parciales; precedente: `Zone_companyId_name_active_key`):
`CREATE UNIQUE INDEX "ModifierOption_one_active_implicit" ON "ModifierOption" ("modifierId") WHERE "implicit" = true AND "active" = true;`,
`Payment_orderId_collectionId_method_key`, `Order_companyId_createdAt_collectible_idx` y
`Modifier_companyId_lower_name_active_erp_key`. Los índices que Prisma sí
expresa se declaran en `schema.prisma` con el mismo nombre que crea el SQL concurrente, para que `migrate diff` no vea
diferencias.

### 7.2 Migraciones (todas de T0, ola 1)

Prisma envía cada `migration.sql` como un solo script, que PostgreSQL ejecuta en una transacción implícita: todo bloqueo
dura hasta el final del archivo. Por eso el trabajo se reparte en archivos cortos:

| Archivo | Contenido | Bloqueo |
| --- | --- | --- |
| `20261220120000_modifiers_and_integrations` | `SET LOCAL lock_timeout = '5s';` (vale solo dentro de la transacción implícita de este archivo y no pasa a los siguientes, que Prisma ejecuta en la misma conexión); `ALTER TYPE "OrderPaymentStatus" ADD VALUE 'PARTIAL'`; `PriceSource`; las cuatro tablas nuevas con sus índices (vacías) y el índice parcial de la implícita; columnas de `OrderItem` (`modifiersKey DEFAULT ''`, `priceSource DEFAULT 'CATALOG'`, el resto nulas), `Order` y `Payment` (todas nulas); `Payment.voidedById` con su clave foránea `NOT VALID`. Ningún índice sobre tablas existentes. Los `ALTER TABLE` de `Order`, `OrderItem` y `Payment`, y las claves foráneas de las tablas nuevas hacia tablas existentes (`OrderItemModifier → OrderItem`, `ProductModifier → Product`, y las de `Company`), van al final del archivo como `ALTER TABLE … ADD CONSTRAINT`, para que sus bloqueos (`ACCESS EXCLUSIVE` y `SHARE ROW EXCLUSIVE`) se tomen lo más tarde posible y duren lo menos posible | `ACCESS EXCLUSIVE` breve (solo metadatos; desde PostgreSQL 11 un `DEFAULT` constante no reescribe). Si no obtiene el bloqueo en 5 s, falla sin esperar detrás de un reporte largo y se reintenta el despliegue |
| `20261220120100_order_company_external_ref_key` | `CREATE UNIQUE INDEX CONCURRENTLY "Order_companyId_externalRef_key" ON "Order" ("companyId", "externalRef");` | Ninguno sobre escrituras |
| `20261220120200_order_item_order_external_ref_key` | `CREATE UNIQUE INDEX CONCURRENTLY … ON "OrderItem" ("orderId", "externalRef");` | Ídem |
| `20261220120300_payment_order_collection_key` | `CREATE UNIQUE INDEX CONCURRENTLY "Payment_orderId_collectionId_method_key" ON "Payment" ("orderId", "collectionId", "method") WHERE "collectionId" IS NOT NULL;` | Ídem |
| `20261220120400_payment_order_idx` | `CREATE INDEX CONCURRENTLY … ON "Payment" ("orderId");` | Ídem |
| `20261220120500_payment_cash_shift_idx` | `… ON "Payment" ("cashShiftId");` | Ídem |
| `20261220120600_document_order_idx` | `… ON "Document" ("orderId");` | Ídem |
| `20261220120700_document_company_series_number_idx` | `… ON "Document" ("companyId", "series", "number");` | Ídem |
| `20261220120800_order_cash_shift_idx` | `… ON "Order" ("cashShiftId");` | Ídem |
| `20261220120900_order_collectible_idx` | `CREATE INDEX CONCURRENTLY "Order_companyId_createdAt_collectible_idx" ON "Order" ("companyId", "createdAt") WHERE "externalRef" IS NOT NULL AND status NOT IN ('CANCELLED', 'COMPLETED');` | Ídem |
| `20261220121000_payment_voided_by_validate` | `ALTER TABLE "Payment" VALIDATE CONSTRAINT "Payment_voidedById_fkey";` | `SHARE UPDATE EXCLUSIVE` en `Payment`: no bloquea lecturas ni escrituras |

- Cada archivo con `CONCURRENTLY` tiene un solo enunciado, sin `SET` ni comentarios con `;`, y corre sin `lock_timeout`
  (el `SET LOCAL` del primer archivo ya terminó): un índice concurrente espera a las transacciones viejas, y con 5 s
  fallaría en servicio por un cobro o un reporte largo. `CONCURRENTLY` no puede ir
  dentro de una transacción, y Prisma ejecuta un archivo de un enunciado sin envolverlo en una. T0 lo comprueba con
  `prisma migrate deploy` sobre la base local antes de abrir el PR.
- Si un `CONCURRENTLY` falla, deja un índice `INVALID`: se borra con `DROP INDEX CONCURRENTLY`, se marca la migración con
  `prisma migrate resolve --rolled-back` y se vuelve a desplegar.
- Si la migración aditiva no obtiene un bloqueo en 5 s, se revierte entera (no deja nada aplicado), pero Prisma la
  registra como fallida y todo `migrate deploy` posterior (en `npm run build` y al arrancar Docker) se detiene con
  `P3009`. El procedimiento es el mismo: `prisma migrate resolve --rolled-back 20261220120000_modifiers_and_integrations`
  y volver a desplegar en un momento con menos carga. Ambos procedimientos van en el PR.
- Sin relleno de datos. `ADD VALUE` en una transacción exige PostgreSQL 12 o superior y que el valor no se use en el
  mismo script (no se usa); local es 16 y se verifica la versión de producción (§15).
- T0 mide la duración y los bloqueos de las once migraciones sobre una copia de la base con tamaño de producción, incluido
  el peor caso de espera de la aditiva con una transacción larga abierta sobre `Order`, y anota los tiempos en el PR.
- Las restricciones de unicidad del contrato no cambian; solo cuándo y cómo se construyen sus índices.

### 7.3 Repositorios

| Archivo | Funciones (todas filtran por `companyId`) | Dueño |
| --- | --- | --- |
| `src/modifier/db_repository.ts` | Lectura: `findSaleModifiers`, `findManagedModifiersByRefs`, `listCatalogModifiers`, `findCatalogModifier` | T0 |
| ídem | Escritura de API: `findManagedModifierForUpdate`, `applyModifierSyncPlan` | T2 |
| ídem | Escritura de sesión: `saveCatalogModifier`, `setProductModifiers` | T11 |
| `src/order/provided-order-repository.ts` | `findProvidedOrder`, `lockProvidedOrder`, `createProvidedOrder`, `replaceProvidedLines`, `setClientRevision` | T3 |
| `src/order/collection-repository.ts` | `listCollectibleOrders(companyId, { search, state, page })` (20 por página, los más antiguos primero, con `summary: { balanceDue, balanceDueCount, unsettledAbonos, overpaid, overpaidCount }` según §2 y `loadedAt`), `findCollectibleOrder`, `hasCollectibleOrders`, `lockWorkingCashShift`, `collectOrderPayment`, `findCollectionResult` | T6 |
| `src/order/settle-order-repository.ts` | `settleOrder` | T6 |
| `src/order/payment-void-repository.ts` | `voidOrderPayment`, `findPaymentVoidStatus` | T13 |
| `src/order/db_repository.ts` | `transformOrdersData` (que usan la caja en cada render y el detalle) gana los campos nuevos y separa en memoria `payments` vigentes y `voidedPayments` sobre los pagos que ya lee (incluida su consulta de pagos de L409), sin consultas nuevas. `find` (detalle, L324) llama a `transformOrdersData` y después, solo él, añade `modifiers` con un `orderItemModifier.findMany({ where: { orderItemId: { in } } })` y los nombres de quién cobró y quién anuló con un solo `user.findMany`. Lo mismo `findReceiptPrintOrder` para las copias | T0 |
| `src/document/db_repository.ts` | `payments: { where: currentPaymentWhere }` en la lectura del documento (§5.18) | T0 |
| `src/order/db_repository.ts` | `addOrderItem` y `create` con campos `CATALOG` y copias | T5 (ola 2; T0 lo deja en la ola 1) |
| `src/cash-shift/db_repository.ts` | Totales en dos mitades (§5.11) y `listShiftReportData` | T7 |
| `src/dashboard/db_repository.ts` | `findCashSummary`, `findPaymentBreakdown`, lista de ventas (§5.18) y `SALE_DATE_SQL` | T7 |
| `src/product/db_repository.ts` | `createProductWithin(tx, …)` y `updateProductWithin(tx, …)` (§5.17) | T11 |

`hasCollectibleOrders` usa el mismo predicado literal que la lista (un `SELECT 1 … LIMIT 1` en `$queryRaw`), así lo sirve
el índice parcial también con planes genéricos.

**Forma de `listCollectibleOrders`.** Una consulta SQL (`$queryRaw` con parámetros) sobre los pedidos de la empresa que
cumplen `collectibleOrderWhere`. El predicado del índice parcial va escrito como literales en el texto SQL
(`"externalRef" IS NOT NULL AND status NOT IN ('CANCELLED', 'COMPLETED')`), nunca como parámetros, para que el planificador
use el índice también con planes genéricos; solo `companyId`, búsqueda, estado y desplazamiento son parámetros. La
consulta va unida a `SUM(amount)` de sus pagos con `"voidedAt" IS NULL` agrupada por
pedido (`Payment(orderId)`). Deriva el estado en SQL, aplica búsqueda (referencia, cliente) y filtro de estado, ordena
por `"createdAt", id` con `LIMIT 20 OFFSET …`, y devuelve solo referencia, nombre del cliente, nombre del vendedor,
total, pagado y creación; el resumen sale de agregados sobre el mismo conjunto (sin paginar) en la misma consulta o en una
segunda con la misma base. Sin líneas ni modificadores: solo el detalle y la pantalla de cobro cargan líneas.
`summarizeCollectibleOrders` (pura) fija la regla y la prueba; la consulta la replica y una prueba de integración compara
ambas.

## 8. Bordes de aplicación

### 8.1 Acciones y rutas de sesión

| Acción | Guarda | Entrada (Zod) | Revalida | Tarea |
| --- | --- | --- | --- | --- |
| `create` (POS) | `orders:create` | líneas con `modifiers` y `expectedProductPrice` | `/api/orders` | T5 |
| `submitOrderRound` / `sendTableDraft` / `saveTableDraft` | como hoy | ítems con `modifiers: z.array(ModifierSelectionSchema).max(20).default([])` | como hoy | T4 |
| `listSaleModifiers` | `products:read` | — | — | T10 |
| `saveModifier`, `listCatalog` | `products:update` | `ModifierFormSchema` | `/[subdomain]/dashboard/settings/modifiers` | T11 |
| `POST /api/products`, `PUT /api/products/[id]` | como hoy | cuerpo con `modifierIds` | como hoy | T11 |
| `loadCollectibleOrders`, `loadCollectibleOrder`, `confirmOrderCollection`, `verifyOrderCollection` | `payments:create` | §5.8 | `/[subdomain]/dashboard/pending_orders`, `/[subdomain]/dashboard`, `/[subdomain]/dashboard/cash_shifts` | T6 |
| `voidOrderPaymentAction`, `loadPaymentVoidStatus` | `payments:update` | §5.10 | ídem y el detalle del pedido | T13 |
| `cancelOrder` | como hoy | como hoy | como hoy | T6 |

`ModifierSelectionSchema = z.object({ modifierId: z.string().uuid(), optionId: z.string().uuid().optional(), quantity: z.number().int().min(1).max(10) })`.

### 8.2 Route handlers de la API

| Ruta | Archivo | Tarea |
| --- | --- | --- |
| `PUT /api/integrations/v1/modifiers/{referenciaExterna}` | `src/app/api/integrations/v1/modifiers/[externalRef]/route.ts` | T2 |
| `POST /api/integrations/v1/orders` | `src/app/api/integrations/v1/orders/route.ts` | T3 |
| `PUT /api/integrations/v1/orders/{referenciaExterna}/lines` | `src/app/api/integrations/v1/orders/[externalRef]/lines/route.ts` | T3 |

Cada handler pasa por `handleIntegrationRequest` (`src/integration/http.ts`): autenticación (503/401), JSON (400),
`assertBodyCompany` (403), parámetro de ruta (400), Zod (400), caso de uso, traducción con `HTTP_STATUS_BY_CODE`, y toda
excepción no prevista a `500 ERROR_INTERNO`. `runtime = "nodejs"`, `dynamic = "force-dynamic"`. Verificar que
`src/proxy.ts` no aplique subdominio ni sesión a `/api/integrations`.

### 8.3 Acceso a las rutas nuevas por rol (T14)

`src/proxy.ts` decide antes de renderizar con la primera entrada de `routePermissions` que coincide; si el rol no tiene el
permiso, redirige a `getDefaultRouteForRole`. T14 mueve esa tabla y la búsqueda a `src/authorization/route-permissions.ts`
(puro, exporta `getRoutePermission(pathname)`; `proxy.ts` lo importa) para poder probarla, y la deja así:

| Ruta | Permiso en el proxy | ADMIN | CASHIER | SELLER | WAITER | KITCHEN / BARTENDER | La página además |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/dashboard/settings/modifiers` (nueva, antes de `/dashboard/settings`) | `products:update` | Entra | Entra | Va a su inicio | Va a su inicio | Va a su inicio | Exige `products:update` (T11) |
| `/dashboard/settings` y el resto de Configuración | `company:read`, como hoy | Entra | Va a su inicio | Va a su inicio | Va a su inicio | Va a su inicio | Sin cambio |
| `/dashboard/pending_orders` y `/dashboard/pending_orders/<id>/collect` (nuevas) | `payments:create` | Entra | Entra | Entra | Va a Mesas | Va a Mesas | Exigen `payments:create`; sin él redirigen al inicio del rol (T9) |
| `/dashboard/orders/new` | `orders:create`, como hoy | Entra | Entra | Entra | Entra | Va a Mesas | Sin cambio |
| `/dashboard/orders/<id>` (detalle) | Ninguno: excepción para un único segmento distinto de `new` | Entra | Entra | Entra | Entra | Entra | El layout `orders/(index)/layout.tsx` sin `orders:read` solo renderiza `children`, sin leer la caja, sus pedidos ni sus documentos; la página sin `orders:read` muestra «No encontramos este pedido» con «Volver a Mesas» antes de leer el pedido (ambas guardas de T14); un pedido inexistente o de otra empresa, lo mismo con el destino del rol (T12) [P56] |
| `/dashboard/orders` (y cualquier otra subruta) | `orders:read`, como hoy | Entra | Entra | Entra | Entra | Va a Mesas | Sin cambio |

La excepción del detalle no abre datos porque llega con sus guardas en la misma tarea (T14, ola 3): el proxy deja pasar
la ruta, el layout del índice de pedidos no lee la caja sin `orders:read` y la página muestra «No encontramos este pedido»
→ Mesas sin leer nada. La excepción, las dos guardas y sus pruebas se integran juntas; nunca hay un estado de la rama en
el que cocina o barra vean el detalle o la lista del turno. T12 construye el detalle sobre esa página y no edita el
layout ni el proxy. `route-permissions.ts` lleva un comentario y una prueba de tabla: toda ruta nueva de un solo
segmento bajo `/dashboard/orders/` debe añadir su entrada antes de la excepción. El layout de Configuración no cambia
su título ni descripción para el cajero (es solo texto; queda así). El menú de
Configuración (`src/shared/settings-nav-items.tsx`) recibe los permisos del usuario desde `settings/layout.tsx` y muestra
cada entrada solo si el rol puede abrirla: «Perfil», «Empresa», «Features» y «Sellers» con `company:read`; «Mesas» e
«Impresión» como hoy (ADMIN); «Modificadores» con `products:update`. El enlace «Configuración» del menú de usuario
(`user-nav.tsx`) va a la primera entrada permitida que da `settingsEntryFor(role)` (ADMIN `/dashboard/settings`, CASHIER
`/dashboard/settings/modifiers`) y no se muestra si no hay ninguna. La entrada «Pedidos por cobrar» del menú lateral es
de T9 (§10).

## 9. Jobs, realtime e integraciones

### 9.1 Jobs

Sin jobs nuevos. El comprobante usa la outbox existente.

### 9.2 Realtime

Sin realtime, por decisión del producto. «Pedidos por cobrar» y el detalle no se actualizan solos: muestran «Actualizado a
las 10:40» con **Actualizar** y recargan al volver. Cobrar, emitir y anular releen y validan en el servidor (§5.8, §5.10),
así que una pantalla desactualizada nunca registra sobre un dato viejo.

### 9.3 Documentos, precuenta y comanda

| Destino | Cambio | Tarea |
| --- | --- | --- |
| FactPro (`lineToDocumentItem`) | `descripcion = documentItemText(line)` truncado a 500 | T8 |
| Ticket y térmica | Descripción y sublíneas «· Extra queso   + S/ 3.00», «· Punto de cocción: Jugoso» | T8 |
| PDF (`voucher.tsx`) | Ídem | T8 |
| Precuenta (`src/table/print-strategy.ts`) | Igual que el ticket | T8 |
| Comanda | Sublíneas «·» con cantidad visible si es mayor que 1, nota como «Obs:», sin costos ni descripción; snapshots viejos sin `modifiers` = lista vacía | T4 (dato), T8 (render) |
| Cliente del comprobante | `sendToTaxEntity`, `document/print-strategy.ts` y la ruta del PDF usan `Document.customer` si existe | T6 |

### 9.4 Ventanas de falla

| Ventana de falla | Qué pasa | Efecto para el usuario |
| --- | --- | --- |
| 5xx o corte después del commit de una ruta de la API | El cliente reintenta con la misma referencia | `200` con lo ya creado |
| Dos `POST` simultáneos con la misma referencia | `P2002` en el segundo, que relee | Ambos reciben el mismo pedido |
| Cobro o emisión sin respuesta | El cliente conserva `collectionId` y bloquea el pedido | **Consultar estado del pago**; un reenvío del cobro devuelve lo registrado; el de una emisión responde `already_paid` con el documento, que la pantalla muestra como «Comprobante emitido» |
| Conflicto de serialización con otro pago de la empresa | Hasta tres intentos con espera aleatoria; en cada uno, un `collectionId` registrado devuelve su resultado | Transparente; si se agotan, «No se pudo registrar el pago» sin nada registrado |
| Dos cajeros cobran el mismo saldo | Se serializan por el bloqueo del pedido | El segundo ve `already_paid` con enlace |
| Revisión y cobro a la vez | Se serializan por el bloqueo del pedido | `total_changed` (u `overpaid` si el total quedó bajo lo pagado) sin registrar nada, o `409 PEDIDO_CON_COMPROBANTE` a la API |
| Anulación y cobro a la vez | Se serializan por el bloqueo del pedido; la anulación siempre escribe la fila `Order`, así que el cobro que esperaba recibe `40001` y reintenta con su instantánea nueva | El cobro ve `balance_changed` (nunca salda sobre el saldo viejo) o la anulación `order_paid` |
| Cuerpo de la API con referencias repetidas | Zod lo rechaza antes de abrir la transacción | `400 SOLICITUD_INVALIDA` con el campo; nunca `200` ni `500` |
| Anulación sin respuesta | El cliente bloquea **Anular abono** de ese pago | **Consultar estado**; repetir responde `already_voided` |
| Falla el comprobante o falta stock al saldar | Rollback completo | Formulario intacto con el motivo |
| Falla el enqueue del comprobante | La outbox ya tiene la fila | Envío diferido, como hoy |
| Falla la impresora tras saldar o emitir | El pago y el comprobante siguen confirmados | **Imprimir Comprobante** reintenta |
| Guardar un modificador sin respuesta | El cliente reenvía el mismo contenido | Mismo estado; si otro lo cambió, `ModifierChanged` |

## 10. Interfaz

Textos, estados y columnas: los del producto. Se sigue `DESIGN.md` y `docs/design/product-drawer.md`; se reutiliza
`src/shared/components/ui`.

| Archivo | Cambio | Tarea |
| --- | --- | --- |
| `src/modifier/components/sale-line-modifiers.tsx` (+ story) | Sublíneas «·» de una línea (costo solo `CATALOG` ≠ 0, «Obs:» donde corresponde). Presentacional | T5 (crea); T9, T10 y T12 lo usan sin editarlo |
| `src/modifier/components/modifier-selector.tsx` (+ story) | Radios (con «Ninguna» si es opcional de elección única), casillas con contador hasta 10, «Siempre incluido» marcado y deshabilitado, nota, cantidad (kilos y «+ S/ 4.00 / kg» en productos por peso), pie fijo, aviso de notas unidas entre líneas no enviadas, **Agregar N · S/ X** / **Agregar · S/ X** / **Actualizar línea**; estados «Cargando opciones…» y «No se pudieron cargar las opciones de …» con **Reintentar** y **Cancelar** (nunca agrega sin los obligatorios) | T10 |
| `src/new-order/components/cart/cart-item.tsx`, `products-view/*` | Agregar sin selector si `needsSelector` es falso; **Editar opciones**; línea marcada tras `LineRejected`; «Precio actualizado» y aviso tras `PriceChanged` conservando el pago escrito | T10 |
| `src/table/components/table-order-view.tsx`, `table-actions-menu.tsx` | Ídem en borrador, rondas enviadas y carrito de acciones | T10 |
| `src/table/components/table-payment-view.tsx` | Cuenta de la mesa con sublíneas; extracción de los campos de medio de pago a `src/order/components/payment-method-fields.tsx` | T9 |
| `src/order/components/pending-orders/*` | Lista: resumen en tres líneas (§2), columnas con «Sin vendedor asignado», saldo «S/ 0.00» en «Por emitir comprobante» y «—» en «Pagado de más», sin insignia en las filas, referencia como enlace, filtro, estados, «No cobrar · avisa al administrador», «Actualizado a las …» con **Actualizar**. Pantalla de cobro según la tabla del producto: flecha según origen, aviso de abonos de cajas cerradas, línea «Es un abono…» / «Salda el pedido…» anunciada a lectores de pantalla, **Usar el saldo** (también cuando el abono escrito supera el saldo nuevo), «Abono registrado», «Pago confirmado»; modo emisión en un paso en el celular, «Comprobante emitido», boleta y factura deshabilitadas con total 0.00; bloqueo con **Consultar estado del pago** / **Consultar estado del comprobante**; mensaje de stock según modo y `stock:create` | T9 |
| `src/app/[subdomain]/dashboard/(dashboard)/pending_orders/page.tsx`, `pending_orders/[orderId]/collect/page.tsx` | Páginas delgadas | T9 |
| `src/constants/data.ts`, `src/shared/components/layout/sidebar.tsx`, `mobile-sidebar.tsx`, `src/app/[subdomain]/dashboard/(dashboard)/layout.tsx` | Entrada «Pedidos por cobrar» después de «Ventas» con `visibleWhen: "collectibleOrders"`; el layout calcula `isIntegrationCompany(companyId) \|\| hasCollectibleOrders(companyId)` | T9 |
| `src/order/components/order-data.tsx`, `order-item.tsx`, `cancel-order-button.tsx`, `order-payments.tsx` (nuevo), `payment-void-dialog.tsx` (nuevo), `src/order/use-cases/order-detail-exit.ts` (nuevo), `src/app/[subdomain]/dashboard/orders/(index)/[id]/page.tsx` (T14 la guarda, T12 el detalle) | Detalle para todos los pedidos: «Pedido web-1001» o «Pedido del …», estado, insignia, «Actualizado por Tienda Web el …», «Creado» y «Fecha de venta» (solo con `externalRef` y `paidAt`); bloque «Pagos» solo con `payments:read`, con abonos anulados atenuados; acción según el estado y aviso completo de pagado de más; **Anular abono** con diálogo (texto propio en pagado de más) y consulta; abono de caja cerrada con «Caja cerrada: no se puede anular» y **¿El monto está mal?**; sin anular ni editar si es gestionado; salida con `resolveOrderDetailExit`; sobre la guarda `orders:read` de T14 (layout y página), un pedido inexistente o de otra empresa muestra «No encontramos este pedido» con el destino del rol | T12 |
| `src/sale_report/components/table/columns.tsx` | Sin **Anular venta** para pedidos gestionados; fecha de venta | T12 |
| `src/cash-shift/cash-shift-report-tailwind.tsx` | «Ingreso», agregado «Cobrado en este turno · Abonos anteriores» en las ventas que corresponde, sección «Abonos de pedidos por cobrar» con anulados marcados; enlaces al detalle con `from=cash_shift` | T7 |
| `src/modifier/components/modifier-catalog.tsx`, `modifier-panel.tsx` (+ stories) | Catálogo y panel, modo lectura para gestionados, conflicto concurrente con **Recargar** | T11 |
| `src/product/components/form/product-modifiers-field.tsx` y las tres variantes del formulario | Sección «Modificadores», gestionadas primero y bloqueadas, «Inactivo», fila marcada por `ModifierUnavailable` o `DuplicateModifierName`, buscador que marca un nombre repetido, aviso de precio negativo | T11 |
| `src/app/[subdomain]/dashboard/(dashboard)/settings/modifiers/page.tsx` | Página del catálogo | T11 |
| `src/authorization/route-permissions.ts` (nuevo), `src/proxy.ts`, `src/shared/settings-nav-items.tsx`, `src/shared/components/layout/user-nav.tsx`, `src/app/[subdomain]/dashboard/(dashboard)/settings/layout.tsx`, `src/app/[subdomain]/dashboard/orders/(index)/layout.tsx`, `src/app/[subdomain]/dashboard/orders/(index)/[id]/page.tsx` (solo la guarda `orders:read`) | Acceso por rol (§8.3): entradas del proxy, excepción del detalle con las guardas del layout del índice de pedidos y de la página, menú de Configuración filtrado por permiso y enlace «Configuración» | T14 |

## 11. Transacciones y concurrencia

**Regla.** Una transacción interactiva explícita (`basePrisma().$transaction(async (tx) => …, { isolationLevel, timeout, maxWait })`)
solo envuelve código cuyas lecturas y escrituras reciben ese `tx`. `basePrisma()` (T0, `src/lib/prisma.ts`) devuelve el
cliente raíz y nunca el que `withinTransaction` pone en su lugar mientras corre una venta del POS; así un camino nuevo no
falla por llamar `$transaction` sobre un cliente de transacción. Si algún repositorio llamado dentro usa `prisma()`,
escribiría fuera de la transacción y rompería su atomicidad: o ese repositorio gana un parámetro `tx` (y la tarea dueña
de su archivo lo lista), o el camino no se pasa a transacción explícita. El código existente que hoy depende de
`withinTransaction` (el `create` del POS) se queda como está; refactorizarlo queda fuera. Ningún camino nuevo usa
`withinTransaction`, que cambia el cliente de todo el proceso.

**Comprobación de cada escritura nueva:**

| Camino | Qué llama dentro | ¿Todo recibe `tx`? |
| --- | --- | --- |
| `syncModifier` (T2) | Escrituras de API de `src/modifier/db_repository.ts` (nuevas) y el `count` de productos | Sí, código nuevo con `tx` |
| `saveModifier` (T11) | `saveCatalogModifier` (nuevo) | Sí |
| Editar producto con asignaciones (T11) | `updateProductWithin` (callback actual de `update`: `assertActiveKitchen`, `update*Product`, ya con `db`) y `setProductModifiers(tx)` | Sí, sin cambiar las funciones de hoy |
| Crear producto con asignaciones (T11) | `assertActiveKitchen` (ya con `db`), `createSingleProduct`, `createServiceProduct`, `createPackageProduct`, `createDishProduct` (ganan `db`, dejan `prisma()`), `setProductModifiers(tx)`; fotos y categorías después del commit, como hoy | Sí, tras el cambio listado en T11 |
| `createIntegrationOrder` y `replaceIntegrationOrderLines` (T3) | `provided-order-repository.ts` (nuevo); productos, cliente y vendedor se leen con `tx`; no crea clientes | Sí |
| `collectOrderPayment` (T6) | `lockWorkingCashShift(tx)`, pagos con `tx`, `settleOrder(tx)`: lectura de productos en lote, `generateOrderStocksTransfers` con la búsqueda en memoria, `tx.product.updateMany`, `tx.stockTransfer.create`, `tx.customer.create`, `buildAndPersistDocument` con `createDocument(doc, tx)` y `getLatestDocumentNumber(…, tx)`, `tx.documentTaxDispatch.create` | Sí, como hoy en `payTable` |
| `payTable` (T6, sobre `settleOrder`) | Lo mismo | Sí |
| `voidOrderPayment` (T13) | `payment-void-repository.ts` (nuevo); escribe siempre la fila `Order` | Sí |
| Ronda y borrador (T4) | Transacción actual de la ronda; `findSaleModifiers(productIds, tx)` | Sí |
| `create` del POS (T5) | Callback actual con cliente, stock, documento y outbox por `prisma()`; copias anidadas. `priceRetailOrder` corre antes, fuera del callback | Sigue en `withinTransaction`; las copias usan `prisma()`, que dentro del callback es el cliente de esa transacción |

Los caminos que mezclan repositorios de varias features (crear producto con asignaciones; saldar o emitir: stock,
documento, cliente del comprobante y outbox) tienen una prueba de atomicidad que fuerza una falla después del último
paso y comprueba que no queda nada escrito.

1. **Ronda y borrador.** Sin cambio de aislamiento; las lecturas de modificadores usan el `tx` de la ronda. Las copias de
   cada línea van anidadas en su `orderItem.create` como `modifiers: { createMany: { data } }`: un enunciado por línea,
   no uno por modificador.
2. **POS (`create`).** Sigue en su `withinTransaction` actual, sin cambio de forma ni de aislamiento. Sus repositorios
   (`resolveOrderCustomer` → `createNameOnlyCustomer`, `updateStock` → `findProduct` / `createStockTransfer` /
   `UpdateStockFromStockTransfer`, `buildAndPersistDocument` → `saveDocument` / `getLatestDocumentNumber`,
   `createPendingDocumentTaxDispatch`) usan `prisma()` y dependen de ese cambio de cliente. `priceRetailOrder` corre
   antes de abrirlo (solo lectura), para no alargar la ventana en la que todo el proceso ve el cliente de transacción; las
   copias anidadas de `addOrderItem` y `create` corren dentro del callback.
3. **`syncModifier`.** `ReadCommitted`; `FOR UPDATE` por (`companyId`, `externalRef`); escrituras en lotes (§5.13);
   `timeout: 15000`; la unicidad (`companyId`, `externalRef`) de `Modifier` cierra la carrera de alta: solo ese `P2002`
   reintenta una vez; cualquier otro (no debería ocurrir, porque Zod rechaza opciones repetidas) es `500`.
4. **`saveModifier`.** `ReadCommitted`; `FOR UPDATE`; versión por `updatedAt`.
5. **Guardar producto con asignaciones.** `$transaction` con `createProductWithin` / `updateProductWithin` y
   `setProductModifiers(tx, …)`; los modificadores se releen dentro. Aislamiento de hoy: `Serializable` al editar y al
   crear platos (`assertActiveKitchen` toma además `FOR UPDATE`); `ReadCommitted` al crear los demás tipos.
6. **`createIntegrationOrder`.** `ReadCommitted`; escrituras en lotes (§5.14); `timeout: 15000`, `maxWait: 5000`;
   solo el `P2002` de `Order` (`companyId`, `externalRef`) → relectura fuera de la transacción fallida y
   `200 reutilizado`; cualquier otro `P2002` es `500`. `isUniqueViolation(error, model, fields)` en `src/integration/http.ts`
   compara `meta.modelName` y `meta.target`.
7. **`replaceIntegrationOrderLines`.** `ReadCommitted` con `FOR UPDATE` del pedido; lecturas y escrituras en lotes; mismo
   `timeout`. El bloqueo dura un número fijo de enunciados, así que un cobro del mismo pedido espera poco.
8. **`collectOrderPayment`.** `Serializable`, `timeout: 15000`, como `payTable`. Se mantiene `Serializable` porque
   `settleOrder` numera el documento con el mayor número de la serie, sin unicidad en base: con `ReadCommitted`, un cobro
   y un `payTable` simultáneos de la misma empresa tomarían el mismo número. Para que no choque con pagos ajenos:
   - lee por índices (`Payment(orderId)`, `Document(orderId)`, `Document(companyId, series, number)`), así PostgreSQL
     registra rangos de índice y no tablas enteras;
   - lee lo mínimo (§5.8: cabecera, `amount`/`method`/`voidedAt`, caja con `id` y `status`; líneas solo al saldar o
     emitir);
   - orden de bloqueo pedido → caja, igual que `payTable` (sesión → pedido → caja), sin ciclos;
   - hasta tres intentos ante un conflicto de serialización o un `P2002` del índice de `collectionId`, con espera
     aleatoria de 50–150 ms × intento; en cada intento, un `collectionId` registrado devuelve su resultado. El conflicto
     se reconoce con el detector que ya existe, `isSerializationConflict` de `src/delivery/db_repository.ts` (`P2034`, o
     `P2010` con `meta.code === "40001"`, que es como Prisma 5 informa el `40001` de un `SELECT … FOR UPDATE` crudo);
     T0 lo mueve sin cambios a `src/lib/prisma-errors.ts`, lo exporta y `delivery` lo importa. Nunca se compara
     `error.code === "40001"`.
   - Límite conocido, previo a este diseño: el `create` del POS numera documentos con el aislamiento por defecto, así
     que un cobro y una venta del POS de la misma serie aún pueden tomar el mismo número. `Serializable` solo protege
     frente a otros escritores `Serializable` (`payTable` y el cobro). No se corrige aquí (§17).
9. **`voidOrderPayment`.** `ReadCommitted`, `FOR UPDATE` pedido → pago → caja y lectura del estado de la caja después
   del bloqueo; cerrar la caja actualiza su fila, que el `FOR UPDATE` espera. No numera documentos.
   - **Regla para todo escritor de los pagos de un pedido que no corre en `Serializable`:** escribe siempre la fila
     `Order` en su transacción, aunque ningún valor cambie. Hoy son la anulación (`paymentStatus`, `updatedAt`) y la
     revisión de la API (`total`, `clientRevision`, `revisedAt`). Razón: el cobro `Serializable` toma su instantánea al
     empezar su `SELECT … FOR UPDATE`, antes de esperar el bloqueo; PostgreSQL solo lo hace fallar con `40001` si la fila
     bloqueada fue modificada por una transacción confirmada después de esa instantánea. Sin la escritura, el cobro
     obtendría el bloqueo sin error y calcularía el saldo con el abono anulado como vigente. Con ella, reintenta y
     responde `balance_changed` (o `total_changed` / `overpaid` tras una revisión).
   - En el sentido contrario (cobro primero), la anulación `ReadCommitted` espera el bloqueo, relee la fila y los pagos con
     una instantánea nueva por enunciado y responde `order_paid` si el cobro saldó.
   - Una prueba determinista lo fija, en `tests/integration/order-collection-void-concurrency.test.ts` (T12, ola 4, que
     depende de T6 y T13): la anulación abre su transacción con un `runInTransaction` de la prueba que espera una barrera
     antes de confirmar; el cobro empieza y queda esperando el bloqueo; la prueba libera la barrera; el cobro debe
     responder `balance_changed` y no registrar nada. La misma prueba cubre el sentido contrario (`order_paid`). T13 prueba
     por su cuenta que la anulación escribe siempre la fila `Order`.
10. **Duplicados.** Reintento automático (API, mismo `collectionId`) → lo existente. Persona que repite con otro
    intento → rechazo que nombra el cambio.

## 12. Organización del código

```text
src/modifier/
  types.ts (T0)  modifiers-key.ts  schema.ts  db_repository.ts  actions.ts (catálogo)  sale-actions.ts (venta)
  use-cases/ price-catalog-line.ts  resolve-provided-selections.ts  plan-modifier-sync.ts  plan-modifier-edit.ts
             managed.ts  merge-sale-line.ts  negative-price-risk.ts
  components/ modifier-selector.tsx  sale-line-modifiers.tsx  use-sale-modifiers.ts  modifier-catalog.tsx  modifier-panel.tsx
src/integration/
  types.ts  limits.ts  env.ts  auth.ts  http.ts  schemas.ts  presenters.ts
  use-cases/ sync-modifier.ts  create-order.ts  replace-order-lines.ts  decide-revision.ts  total-matches.ts
src/app/api/integrations/v1/  modifiers/[externalRef]/route.ts  orders/route.ts  orders/[externalRef]/lines/route.ts
src/order/
  current-payments.ts (T0)  collectible.ts (T0)  provided-order-repository.ts  collection-repository.ts
  collection-schema.ts  collection-actions.ts  settle-order-repository.ts
  payment-void-schema.ts  payment-void-repository.ts  payment-void-actions.ts
  use-cases/ decide-collection.ts  decide-payment-void.ts  build-payments.ts  price-retail-order.ts
  use-cases/ summarize-collectible-orders.ts  order-detail-exit.ts  group-display-lines.ts (T1)
  components/ pending-orders/*  payment-method-fields.tsx  order-payments.tsx  payment-void-dialog.tsx
src/cash-shift/use-cases/build-shift-report.ts
```

## 13. Observabilidad

| Evento | Nivel | Dónde | Campos |
| --- | --- | --- | --- |
| `integration_not_configured` | error | `auth.ts` | `["route", "missing"]` |
| `integration_auth_rejected` | warn | `auth.ts` | `["route", "reason"]` |
| `integration_company_rejected` | warn | `http.ts` | `["route", "companyId"]` |
| `integration_request_rejected` | info | `http.ts` | `["route", "status", "code", "detailCount", "durationMs"]` |
| `integration_request_failed` | error | `http.ts` | `["route", "error", "durationMs"]` |
| `integration_modifier_synced` | info | ruta | `["companyId", "modifierId", "externalRef", "created", "changed", "optionCount", "productCount", "durationMs"]` |
| `integration_order_created` | info | ruta | `["companyId", "orderId", "externalRef", "lineCount", "reused", "durationMs"]` |
| `integration_order_lines_replaced` | info | ruta | `["companyId", "orderId", "externalRef", "revision", "outcome", "lineCount", "durationMs"]` |
| `order_payment_collected` | info | `collection-actions.ts` | `["companyId", "orderId", "userId", "cashShiftId", "collectionId", "kind", "amount", "balanceAfter", "documentId"]` |
| `order_payment_rejected` | info | `collection-actions.ts` | `["companyId", "orderId", "userId", "reason"]` |
| `order_payment_failed` | error | `collection-actions.ts` (una vez, en el borde) | `["companyId", "orderId", "collectionId", "attempts", "stage", "code", "durationMs"]`; `stage` = `lock` \| `decide` \| `payments` \| `settle` \| `document` |
| `order_payment_verified` | info | `verifyOrderCollection` | `["companyId", "orderId", "collectionId", "registered"]` |
| `order_payment_voided` | info | `payment-void-actions.ts` | `["companyId", "orderId", "paymentId", "userId", "cashShiftId", "amount"]` |
| `order_payment_void_rejected` | info | ídem | `["companyId", "paymentId", "userId", "reason"]` |
| `catalog_line_rejected` | info | rondas y POS | `["companyId", "orderId", "roundId", "productId", "lineIndex", "reason"]` (`orderId` y `roundId` cuando existen) |
| `retail_price_changed` | info | `create` del POS | `["companyId", "userId", "lineCount", "total", "previousTotal"]` (aún no hay pedido) |
| `modifier_saved` / `modifier_save_conflict` | info | `src/modifier/actions.ts` | `["companyId", "userId", "modifierId", "created"]` |
| `product_modifiers_rejected` | info | rutas de producto | `["companyId", "userId", "productId", "modifierIds"]` |
| `managed_edit_rejected` | warn | catálogo, rutas de producto, `cancelOrder` | `["companyId", "userId", "entity", "entityId"]` |

Nunca se registran el token, `Authorization`, cuerpos de petición, `descripcion`, `notas`, `voidReason`, nombres ni
documentos de clientes.

## 14. Pruebas

Títulos de `modificadores.md §10` reutilizados textualmente (★). Criterios del producto entre corchetes. Suite con
`TZ=UTC`.

### 14.1 Unitarias

`src/modifier/__TEST__/modifiers-key.test.ts`
- ★ `fusiona el mismo producto con los mismos modificadores en distinto orden` [P14]
- `devuelve una huella vacía sin modificadores`

`src/modifier/__TEST__/price-catalog-line.test.ts`
- ★ `suma el costo de lo elegido al precio unitario en CATALOG, con costo cero y con costo negativo` [P13]
- ★ `rechaza un precio unitario negativo por costos negativos` [P12]
- ★ `un modificador sin opciones se elige sin opción y uno con opciones la exige`
- ★ `rechaza modificadores no asignados, inactivos o fuera de minSelect/maxSelect en CATALOG` [P11]
- `rechaza una opción desactivada con «La opción «Ají» ya no está disponible. Edita la línea»` [P18]
- `un modificador Siempre incluido es obligatorio y suma su costo` [P16]
- `una elección única opcional sin opción marcada se acepta` [P17]

`src/modifier/__TEST__/merge-sale-line.test.ts`
- `actualizar una línea que queda igual a otra las suma en una`
- `un plato nunca se fusiona aunque coincidan los modificadores` [P14]
- `al sumar líneas con notas distintas une las notas con « · » y avisa` [P15]
- `una nota unida de más de 200 caracteres no se suma`
- `al sumar desde la grilla la nota existente no cambia`

`src/modifier/__TEST__/negative-price-risk.test.ts`
- `avisa cuando los costos negativos elegibles dejan el precio bajo cero` [P12]
- `no avisa cuando el costo negativo no alcanza el precio`

`src/modifier/__TEST__/resolve-provided-selections.test.ts`
- ★ `la misma referenciaExterna de opción puede existir en dos modificadores y cada línea resuelve la de su modificador`
- ★ `un modificador u opción inactivo en una línea nueva responde MODIFICADOR_INACTIVO / OPCION_INACTIVA, y se acepta en una línea que ya lo tenía`
- `informa juntas todas las referencias con problema con su campo`

`src/modifier/__TEST__/plan-modifier-sync.test.ts` (reglas del contrato)
- ★ `sincronizar dos veces el mismo modificador no duplica ni cambia nada`
- ★ `una opción ausente del cuerpo se desactiva y no se borra`
- `pasar de costo único a opciones desactiva la implícita y crea las opciones` [P6]
- `acepta opciones con un solo elemento y no aplica las reglas del catálogo del ERP`

`src/modifier/__TEST__/plan-modifier-edit.test.ts` (reglas del catálogo del ERP)
- `exige al menos dos opciones activas en un modificador con opciones` [P3]
- `rechaza desactivar una opción que deja el mínimo por encima de las activas` [P4]
- `rechaza un mínimo mayor que el máximo o un máximo mayor que las opciones activas`

`src/modifier/__TEST__/managed.test.ts`
- `una fila con externalRef está gestionada y una sin él no`
- `el mensaje omite el paréntesis sin INTEGRATION_NAME` [P7]

`src/integration/__TEST__/auth.test.ts`
- ★ `un token ausente o distinto responde 401`
- ★ `sin INTEGRATION_API_TOKEN o sin INTEGRATION_COMPANY_ID las rutas responden 503 y no ejecutan nada`
- ★ `el token se compara en tiempo constante, también con tokens de distinto largo`
- ★ `un companyId distinto de INTEGRATION_COMPANY_ID responde 403 y no escribe en ninguna empresa`

`src/integration/__TEST__/schemas.test.ts`
- ★ `rechaza un modificador con costo y opciones a la vez`
- ★ `los límites de largo y de cantidad de la API responden 400 SOLICITUD_INVALIDA`
- `un campo desconocido en el cuerpo se ignora y no responde 400`
- `una referenciaExterna de línea repetida responde 400 SOLICITUD_INVALIDA con el campo`
- `una referenciaExterna de opción repetida responde 400 SOLICITUD_INVALIDA con el campo`
- `acepta un total y un precioUnitario de más de 8 dígitos enteros y limita el costo a la columna`
- `un precioUnitario negativo pasa el esquema para que el caso de uso responda PRECIO_INVALIDO`
- `una cantidad de línea cero o negativa pasa el esquema para que el caso de uso responda CANTIDAD_INVALIDA`

`src/integration/__TEST__/decide-revision.test.ts`
- ★ `una revisión con otra revisionReferencia y el mismo revisionNumero responde REVISION_EN_CONFLICTO y no cambia nada`
- `la misma revisionReferencia con otro revisionNumero responde REVISION_EN_CONFLICTO`
- `un número menor al aplicado es obsoleto y la misma referencia y número es un reintento`
- `un reintento de la revisión aplicada responde 200 aunque el pedido ya tenga comprobante`
- `una revisión nueva sobre un pedido con comprobante responde PEDIDO_CON_COMPROBANTE`

`src/integration/__TEST__/total-matches.test.ts`
- `compara el total con la suma exacta de cantidad por precio, con cantidades decimales`

`src/order/__TEST__/collectible.test.ts`
- `deriva pendiente, parcial, pagado de más, por emitir y pagado de total y pagos vigentes` [P45, P46, P47, P48]
- `un pedido de total cero sin pagos está por emitir comprobante` [P48]

`src/order/__TEST__/decide-collection.test.ts`
- ★ `no permite cobrar más que el saldo ni cobrar dos veces el mismo saldo` [P29]
- `un importe menor al saldo es un abono y uno igual salda` [P28]
- `exige comprobante solo en el pago que salda o en la emisión`
- `con saldo cero solo permite emitir el comprobante sin pago` [P47]
- `un pedido de total cero solo admite nota de venta` [P48]
- `rechaza cobrar un pedido pagado de más` [P45]
- `una pantalla abierta antes de una revisión que deja el total bajo lo pagado recibe pagado de más y no total cambiado` [P45]
- `con el total cambiado responde total cambiado con el total y el saldo nuevos` [P32]
- `con el mismo total y otro saldo por un abono de otro cajero responde saldo cambiado` [P32]
- `con el mismo total y otro saldo por una anulación responde saldo cambiado`
- `al emitir con un total que subió responde total cambiado con el saldo nuevo` [P47]
- `un cobro con saldo cero responde ya no tiene saldo antes que total cambiado`
- `un pedido pagado responde ya pagado antes que cualquier otra comprobación` [P33]
- `con abonos de 100.10 y 200.20 sobre 978.00 un pago de 677.70 salda el pedido`
- `rechaza cobrar un pedido que no está por cobrar` [P23]

`src/order/__TEST__/decide-payment-void.test.ts`
- `anula un abono vigente de un pedido no pagado con la caja abierta` [P49]
- `no anula con la caja del abono cerrada` [P51]
- `no anula un abono de un pedido pagado ni uno ya anulado`
- `rechaza un motivo de menos de 10 caracteres` [P52]

`src/order/__TEST__/group-display-lines.test.ts`
- `agrupa líneas iguales de rondas distintas en una con la cantidad y los importes sumados`
- `líneas iguales a precios distintos quedan separadas`
- `no agrupa platos, líneas PROVIDED ni líneas con referencia externa`
- `la línea agrupada lleva la nota de la línea enviada primero`
- `no agrupa líneas del mismo precio final con distinto precio base o costo de modificador`
- `descarta las líneas con cantidad cero tras una cancelación`

`src/order/__TEST__/build-payments.test.ts`
- `el vuelto se calcula sobre el monto del abono` [P28]
- `el combinado debe sumar el monto a cobrar`

`src/order/__TEST__/price-retail-order.test.ts`
- ★ `ignora el precio enviado por una sesión de usuario`
- `una línea rechazada devuelve su índice y no crea la venta` [P12]
- `un costo cambiado devuelve PriceChanged con el precio nuevo de la línea y el total nuevo` [P19]

`src/order/__TEST__/rounds/send-round.test.ts` (se amplía)
- ★ `no fusiona el mismo producto con modificadores distintos, en carrito, mesa y rondas` [P14]
- ★ `la nota libre se conserva en la línea junto a los modificadores y no cambia el precio ni la huella` [P13]
- `una opción desactivada rechaza la ronda con el índice de la línea y no envía nada` [P18]
- `al agrupar líneas iguales en la ronda une sus notas con « · »` [P15]

`src/cash-shift/__TEST__/build-shift-report.test.ts`
- ★ `un abono entra en el cierre de caja del turno en que se cobró` [P39]
- `la venta saldada lista lo cobrado en el turno y los abonos anteriores` [P40]
- `el ingreso es igual a lo cobrado en ventas más los abonos vigentes` [P40]
- `un abono anulado no suma y sigue listado como anulado` [P49]
- `la emisión sin pago lista la venta con cobrado en este turno cero` [P47]
- `un abono y el saldo o la emisión en el mismo turno van solo en Ventas, una vez` [P44]
- `una venta anulada queda fuera del ingreso y de los dos lados de la comprobación` [P42]
- `sin pedidos de la integración los totales son los de la regla actual` [P42]
- `una venta saldada en el turno suma lo cobrado en él a amountInCashRegister, no su total`
- `la clasificación de un turno cerrado no cambia cuando el pedido se salda después` [P40]
- `un abono anulado se lista aunque su pedido se haya pagado en el mismo turno`
- `los pagos de un pedido cancelado no cuentan`

`src/order/__TEST__/sales-order-status-filter.test.ts` (se amplía)
- `un pedido con abonos en dos días cuenta una sola vez con la fecha del pago que salda` [P40]
- `un pedido con abonos sin saldar no cuenta como venta` [P39]
- `un pedido histórico sin paidAt conserva su fecha de venta`
- `filtrar por el día de un abono no lista la venta saldada después` [P39]

`src/authorization/__TEST__/route-permissions.test.ts`
- `un cajero puede abrir Configuración · Modificadores y no el resto de Configuración` [P1]
- `cocina y barra llegan al detalle de un pedido y no a la lista ni a Nueva venta` [P56]
- `una ruta nueva de un solo segmento bajo orders necesita su entrada antes de la excepción`
- `Pedidos por cobrar exige payments:create: entran administrador, cajero y vendedor; mozo, cocina y barra no` [P23, P24]
- `las rutas existentes conservan su permiso`

`src/order/__TEST__/orders-index-layout-access.test.tsx` (T14; prueba unitaria, `// @vitest-environment jsdom`). Llama
directamente a las funciones asíncronas del layout `orders/(index)/layout.tsx` y de la página `[id]/page.tsx` (React
Testing Library no renderiza componentes de servidor asíncronos), simula `getSession` con sesiones KITCHEN, BARTENDER
(sin `orders:read`) y CASHIER (con él), simula `findWorkingCashShift`, `getMany` de documentos y `find` del pedido, y
comprueba si fueron llamados:
- `el layout del índice de pedidos no lee la caja ni muestra la lista para cocina y barra`
- `el detalle de pedido muestra No encontramos este pedido con Volver a Mesas a cocina y barra sin leer el pedido` [P56]
- `un cajero sigue viendo la lista de ventas del turno junto al detalle`

`src/order/__TEST__/order-detail-exit.test.ts`
- `vuelve al origen: Pedidos por cobrar, Caja chica o Ventas` [P43]
- `sin origen, cada rol va a una pantalla que puede abrir` [P43]
- `cocina y barra reciben no encontrado con Volver a Mesas` [P56]
- `sin restaurante ni destino del rol, Ir al inicio`

`src/order/__TEST__/summarize-collectible-orders.test.ts`
- `el resumen separa saldo por cobrar, abonos sin saldar y pagado de más` [P54]
- `suma importes con decimales sin error de redondeo`
- `un saldo negativo nunca baja el saldo por cobrar` [P54]

`src/document/__TEST__/document-lines.test.ts`
- `el texto del ítem une producto, descripción y modificadores` [P20, P21]
- `dos rondas con la misma línea al mismo precio dan un solo ítem del comprobante`
- `trunca el texto del ítem del comprobante a 500 caracteres y el ticket conserva el texto completo` [P22]
- `muestra el costo del modificador solo en CATALOG y distinto de cero` [P20]

`src/printing/__TEST__/create-kitchen-ticket-content.test.ts`
- `la comanda muestra los modificadores bajo el plato sin importes y la nota después como Obs` [P13]
- `un snapshot sin modificadores se imprime como antes`

`src/table/__TEST__/pre-bill-modifiers.test.ts`
- `la precuenta muestra descripción y sublíneas igual que el ticket`

`src/order/__TEST__/cancel-order-action.test.ts` (se amplía)
- `rechaza anular un pedido gestionado por la integración` [P38]

`src/modifier/__TEST__/actions.test.ts`
- ★ `un modificador gestionado por un cliente no se edita desde acciones de sesión` [P8]
- `guardar con una versión vieja responde ModifierChanged`
- `rechaza un segundo modificador activo con el mismo nombre` [P5]
- `rechaza asignar a un producto un modificador con el nombre de otro ya asignado, gestionado incluido`

Componentes (`// @vitest-environment jsdom`):
- `src/modifier/__TEST__/sale-line-modifiers.test.tsx`: `muestra las sublíneas en el orden de la ficha y el costo solo en CATALOG` [P13, P16]
- `src/modifier/__TEST__/modifier-selector.test.tsx`: `el selector exige el modificador obligatorio`, `una elección única opcional ofrece Ninguna` [P17], `avisa antes de sumar a una línea con otra nota` [P15], `Editar opciones abre el selector con lo elegido y Actualizar línea la reemplaza`, `en un producto por peso pide kilos y muestra el costo por kg`, `si las opciones no cargan ofrece Reintentar y no agrega`
- `src/new-order/__TEST__/cart-price-changed.test.tsx`: `marca Precio actualizado y conserva el medio de pago` [P19]
- `src/modifier/__TEST__/modifier-catalog.test.tsx`: `lista costo único y opciones con su resumen de elección` [P1, P2], `un modificador gestionado se abre en modo lectura con su insignia` [P7]
- `src/product/__TEST__/product-modifiers-field.test.tsx`: `las asignaciones gestionadas van primero, con candado y sin quitar` [P10], `ordena las asignaciones del ERP con flechas` [P9], `muestra Inactivo en una asignación desactivada` [P11], `muestra el aviso de precio negativo sin bloquear` [P12]
- `src/order/__TEST__/pending-orders.test.tsx`: `muestra total, pagado, saldo, estado y Sin vendedor asignado, sin insignia en la fila` [P24], `en un abono el pie muestra el monto y el saldo después, nunca el total` [P27], `el monto se precarga con el saldo y valida el máximo` [P29], `el comprobante se contrae en un abono y conserva lo escrito` [P30], `ofrece Usar el saldo cuando el total cambió` [P32], `un cobro sin respuesta bloquea Cobrar hasta consultar` [P34], `un rechazo de comprobante conserva el formulario` [P35], `sin caja abierta deshabilita el cobro` [P36], `falta de stock muestra disponible y necesario y la salida según el rol` [P37], `oculta Cobrar en un pedido pagado de más` [P45], `el modo emisión de un pedido de total cero deshabilita boleta y factura` [P48], `tras un abono no ofrece imprimir` [P28], `el resumen muestra tres líneas y la columna Saldo con S/ 0.00 y —` [P54], `un pedido con abonos de cajas cerradas muestra el aviso y deja cobrar` [P55], `falta de stock al emitir termina con vuelve a emitir el comprobante` [P53]
- `src/order/__TEST__/order-detail.test.tsx`: `un pedido sin comprobante se titula con su referencia` [P26], `un mozo no ve pagos, saldo ni Cobrar` [P24], `el detalle de un pedido gestionado no ofrece editar ni anular` [P38], `el bloque Pagos muestra el abono anulado con quién, cuándo y el motivo` [P49], `un vendedor no ve Anular abono` [P50], `un abono de caja cerrada muestra Caja cerrada y el aviso, sin Anular abono` [P51], `un cocinero ve No encontramos este pedido con Volver a Mesas` [P56], `desde Caja chica la flecha vuelve a Caja chica` [P43]
- `src/shared/__TEST__/settings-nav-items.test.tsx`: `el cajero ve solo Modificadores y el administrador ve todas las entradas`, `el enlace Configuración lleva al cajero a Modificadores y no aparece para un vendedor`
- `src/shared/__TEST__/sidebar-collectible-orders.test.tsx`: `la entrada Pedidos por cobrar solo aparece en la empresa de la integración o con pedidos por cobrar` [P23]

### 14.2 Integración (`tests/integration/`, Postgres real)

`modifier-catalog.test.ts`
- ★ `pasar un modificador de sin opciones a con opciones no altera pedidos ya vendidos` [P6]
- ★ `conserva el nombre y el costo de lo elegido aunque el catálogo cambie` [P6]
- `el índice parcial impide dos opciones implícitas activas en un modificador`
- `guardar un producto con un modificador que pasó a inactivo o gestionado no guarda nada`
- `guardar un producto con dos modificadores del mismo nombre no guarda nada`
- `el orden de las asignaciones se conserva al reabrir la ficha` [P9]
- `desactivar y reactivar un modificador conserva sus asignaciones` [P11]
- `asignar a un producto un modificador de otra empresa no guarda nada`
- `una falla al asignar modificadores al crear un producto no deja el producto, sus ítems de paquete ni asignaciones`
- `una falla al asignar modificadores al editar un producto deja el producto como estaba`
- `dos guardados simultáneos con el mismo nombre de modificador dejan uno solo y el otro recibe nombre repetido` [P5]
- `listSaleModifiers envía cada modificador una sola vez aunque esté asignado a varios productos`

`order-read-payments.test.ts`
- `la lectura del pedido lleva solo pagos vigentes y los anulados van aparte con quién y por qué`
- `la lectura del documento solo lleva pagos vigentes, así que el reporte de ventas y la hoja SIRE no muestran un abono anulado`

`integration-api-modifiers.test.ts`
- ★ `sincronizar dos veces el mismo modificador no duplica ni cambia nada`
- ★ `la API no actualiza modificadores ni pedidos creados en el ERP (sin externalRef)`
- ★ `sin companyId en el cuerpo, todo se crea en INTEGRATION_COMPANY_ID`
- `dos sincronizaciones simultáneas de la misma referencia dejan un solo modificador`
- `una sincronización con 500 productos y 50 opciones termina dentro del tiempo de la transacción`
- `la API acepta un modificador con una sola opción`
- `una referenciaExterna de opción repetida responde 400 y no escribe nada`
- `productoIds repetidos se asignan una vez y no responden 404`
- `un P2002 distinto del alta simultánea responde 500 sin reintentar`

`integration-api-orders.test.ts`
- ★ `respeta precioUnitario y no suma costos en PROVIDED` [P21]
- ★ `rechaza PROVIDED sin el token de la integración`
- ★ `referenciar un producto solo por id: un producto de otra empresa responde 404`
- ★ `crear dos veces el mismo pedido devuelve el original; revisión vieja responde 409`
- ★ `rechaza una cantidad decimal en un producto por unidad y acepta decimales en uno por peso`
- ★ `una actualización de líneas con total que no cuadra no cambia nada`
- ★ `una línea ausente de la revisión se elimina del pedido`
- ★ `una revisión con abonos cambia el saldo; con comprobante responde PEDIDO_CON_COMPROBANTE`
- `una revisión que deja el total bajo lo pagado se acepta y el pedido queda pagado de más` [P45]
- `una revisión posterior que sube el total vuelve a pago parcial` [P46]
- `una revisión guarda revisedAt`
- `crear un pedido de 100 líneas con 20 modificadores cada una termina dentro del tiempo de la transacción`
- `revisar un pedido de 100 líneas con 20 modificadores cada una termina dentro del tiempo de la transacción`
- `un cuerpo con un campo desconocido se acepta`
- `crear con una referenciaExterna de línea repetida responde 400 y no crea el pedido`
- `revisar con una referenciaExterna de línea repetida responde 400 y no cambia nada`
- `solo un alta simultánea con la misma referencia de pedido responde 200 reutilizado; otro P2002 responde 500`
- `la respuesta devuelve las líneas en el orden del cuerpo`
- `un precioUnitario negativo responde 422 PRECIO_INVALIDO`
- `una cantidad de línea cero responde 422 CANTIDAD_INVALIDA`
- `crear responde 201 con reutilizado false y repetir responde 200 con reutilizado true`

`order-collection.test.ts`
- ★ `un pedido creado por la API se cobra en caja y emite comprobante igual que uno del POS`
- ★ `un abono deja el pedido en pago parcial y no emite comprobante` [P28]
- ★ `el pago que salda emite el comprobante en la misma transacción` [P31]
- ★ `el cobro conserva el vendedor y el cliente del pedido` [P31]
- `los datos del comprobante quedan en el documento y no cambian el cliente del pedido` [P31]
- `un pedido histórico completado sin pagos no está por cobrar y cobrarlo se rechaza` [P23]
- `un pedido de otra empresa responde como inexistente` [P25]
- `dos cobros simultáneos del mismo saldo registran uno solo y el segundo ve ya pagado` [P33]
- `reenviar un cobro con el mismo collectionId devuelve el registrado sin otro pago` [P34]
- `un cobro con el total cambiado por una revisión no registra nada` [P32]
- `una factura que no se puede generar no registra el pago` [P35]
- `falta de stock al saldar no registra el pago; tras un ingreso se completa y descuenta` [P37]
- `emitir comprobante con saldo cero deja el pedido pagado sin pago nuevo, en la caja abierta y con su fecha` [P47]
- `un pedido de total cero se cierra solo con nota de venta` [P48]
- `falta de stock al emitir no emite nada ni descuenta` [P53]
- `reenviar una emisión ya registrada responde ya pagado con el comprobante y no emite otro` [P34]
- `una falla después del stock, el documento y la outbox al saldar no deja pago, movimiento de stock, cliente, documento ni fila de outbox` [P35]
- `saldar y emitir un pedido de 100 líneas termina dentro del tiempo de la transacción`
- `falta de stock en un componente de un paquete informa el componente, su disponible y la cantidad necesaria`
- `un reenvío simultáneo con el mismo collectionId registra un solo pago`
- `un abono sobre un pedido con total de 9 dígitos enteros guarda su saldo`
- `el cobro de una mesa sin stock conserva su mensaje actual`
- `un collectionId usado en otro pedido no devuelve el resultado de ese pedido`
- `verificar el cobro de un pedido de otra empresa responde como inexistente` [P25]
- `una revisión y un cobro simultáneos: el cajero recibe total cambiado y no se registra nada` [P32]
- `la lista paginada de pedidos por cobrar y su resumen coinciden con summarizeCollectibleOrders` [P54]

`order-payment-void.test.ts`
- `anular un abono lo saca del saldo y del turno, conserva quién, cuándo y el motivo` [P49]
- `un vendedor no puede anular un abono` [P50]
- `no se anula un abono cuya caja se cerró` [P51]
- `una anulación que no cambia paymentStatus igual escribe la fila del pedido`
- `consultar el estado de la anulación de un pago de otra empresa responde no encontrado`

`order-collection-void-concurrency.test.ts` (T12; necesita el cobro de T6 y la anulación de T13)
- `una anulación que confirma mientras un cobro espera el bloqueo del pedido hace que el cobro responda saldo cambiado y no registre nada` (determinista, con barrera)
- `un cobro que confirma antes hace que la anulación responda pedido pagado`

`cash-shift-partial-payments.test.ts`
- ★ `un abono entra en el cierre de caja del turno en que se cobró` [P39]
- `el reporte del turno lista el abono en Abonos de pedidos por cobrar con el saldo que quedó` [P39]
- `el turno del saldo lista la venta con cobrado en este turno y abonos anteriores` [P40]
- `la venta saldada aparece en reportes y dashboard una sola vez con la fecha del pago que salda` [P40]
- `el aviso de pedidos sin cobrar del cierre no lista pedidos sin sesión` [P41]
- `un turno cerrado con pagos históricos conserva sus totales`
- `una venta anulada y un abono en el mismo turno: el ingreso es el del abono` [P42]
- `abono y emisión en el mismo turno cuentan una sola vez en Ventas` [P44]
- `el reporte del turno cerrado no cambia al saldar el pedido en otro turno` [P40]
- `un turno histórico con pagos de un pedido en otra caja conserva amountInCashRegister y sus totales` [P42]
- `el efectivo esperado del dashboard cuenta los abonos en efectivo y excluye los anulados, igual que el cierre`
- `el desglose por medio y la lista de ventas del dashboard no muestran abonos anulados`
- `una caja sin pagos de pedidos ajenos no hace consultas nuevas al calcular sus totales`

`send-order-round.test.ts` (se amplía)
- ★ `cancelar parte de una línea con modificadores recalcula con el precio final`
- `la ronda guarda las copias de modificadores y la comanda las lleva` [P13]
- `una línea igual en una ronda posterior crea su propio OrderItem con su precio y la cuenta la muestra sumada`
- `una ronda con un modificador de otra empresa se rechaza`

`managed-order-guards.test.ts`
- `una ronda no puede agregar líneas a un pedido gestionado sin sesión` [P38]
- `anular un pedido gestionado pagado responde el mensaje de la integración y no cambia nada` [P38]

Regresión: `delivery-payment.test.ts`, `delivery-in-tables.test.ts`, `take-away-customer-name.test.ts` y
`cash-shift-unpaid-warning.test.ts` siguen verdes sin cambios.

Unitaria ampliada de `price-retail-order.test.ts`: `una línea con un modificador de otra empresa se rechaza`.

Regresión del POS (se amplía la suite existente de `create`): `una venta del POS con modificadores que falla al generar el
comprobante no deja pedido, stock, cliente ni documento`, que confirma que el `withinTransaction` de hoy sigue envolviendo
todo.

### 14.3 Verificaciones manuales pendientes

- Migraciones sobre una copia de tamaño de producción: duración de cada archivo, sin esperas de escrituras durante los
  índices concurrentes (T0, anotado en el PR).
- Impresora térmica real: sublíneas en ticket, precuenta y comanda a 58 y 80 mm.
- Sandbox de FactPro: ítem de 500 caracteres; registrar el límite real.
- Despliegue sin variables de la integración: 503 en las tres rutas y sin entrada de menú en otras empresas.
- Tableta en servicio: selector en mesas con una mano.

## 15. Límites y verificaciones durante la implementación

- Fuera de alcance: devolución de abonos o de lo pagado de más; anular pedidos de la integración; rutas de lectura de
  la API; copiar el nombre del producto; stock por opción; asignar desde el catálogo; pantalla de cocina con ítems;
  recibo del abono.
- El total de la API se compara sin redondear.
- Verificar `src/proxy.ts`, los nombres de relaciones de `collectibleOrderWhere`, la versión de PostgreSQL de
  producción (12 o superior, por `ADD VALUE` en transacción) y que `prisma migrate deploy` ejecuta los archivos de un solo
  `CREATE INDEX CONCURRENTLY` sin transacción.
- Discrepancia del contrato a corregir en el OpenAPI (no cambia el comportamiento): `precioUnitario` negativo es
  `422 PRECIO_INVALIDO` según `api-integraciones.md`, y el OpenAPI lo declara `ImporteNoNegativo`.
- Suite con `TZ=UTC`. Hay dos errores de `tsc` previos en `src/cash-shift/__TEST__/db_repository.test.ts`; T7 los
  corrige solo si toca ese archivo.

## 16. Plan de implementación

### Orden y paralelismo

- **Ola 1 (modelo):** T0 y T1 en paralelo. Solo T0 crea migraciones (las once de §7.2, todas en esta ola) y los
  archivos de tipos compartidos; T1 importa esos tipos tal como §6 los especifica y se integra después de T0.
- **Ola 2 (API e identidad de línea):** T2, T3, T4 y T5 en paralelo.
- **Ola 3 (cobro, caja y acceso):** T6, T7, T13 y T14 en paralelo, sin archivos compartidos. Ninguna crea migración.
  T13 no necesita a T6: sus pruebas son solo de la anulación. Las pruebas que cruzan cobro y anulación son de T12, en la
  ola 4. T14 integra la excepción del proxy junto con sus guardas del layout y de la página.
- **Ola 4 (documentos y UI):** T8, T9, T10, T11 y T12 en paralelo.

Dentro de cada ola los archivos de cada tarea son disjuntos. Dueños añadidos en las revisiones:
`src/document/db_repository.ts` y `src/lib/prisma.ts` (T0), `src/order/use-cases/group-display-lines.ts` (T1), lectores
del dashboard (T7, que ya tenía el archivo), `src/product/db_repository.ts` (T11) y, en T14 (ola 3, antes de las páginas
de la ola 4), `src/proxy.ts`, `src/authorization/route-permissions.ts`, `src/shared/settings-nav-items.tsx`,
`src/shared/components/layout/user-nav.tsx`, `settings/layout.tsx` y `orders/(index)/layout.tsx`, y la guarda mínima de
`orders/(index)/[id]/page.tsx` (que T12 amplía en la ola 4). T9, T11 y T12 no editan el proxy ni esos layouts.
`src/lib/prisma-errors.ts` y la importación en `src/delivery/db_repository.ts` son de T0.

Respuestas del founder, definición de producto cerrada (`f76e71bb`) y revisiones de arquitectura r1 a r4 incorporadas. No
quedan preguntas con lugar reservado.

### T0. Esquema, migración, tipos compartidos y lectura

**Alcance:** §7.1–§7.2 (incluidas columnas de anulación, `paidAt`, `revisedAt`, índices concurrentes y validación de la
clave foránea); tipos de §6.1–§6.3, `current-payments.ts` y `collectible.ts`; ampliación de `PaymentStatus`;
`payments:update` para ADMIN y CASHIER; mapeos de lectura del pedido con pagos vigentes y `voidedPayments`; lectura del
documento con pagos vigentes (§5.18); lecturas del catálogo.
**Fuera de alcance:** escrituras, rutas, UI.
**Criterios de aceptación:**
1. Tras la migración, los `OrderItem` existentes quedan con `modifiersKey = ""`, `priceSource = CATALOG` y se leen con
   `modifiers: []`.
2. Dos opciones implícitas activas fallan por el índice parcial; dos pagos del mismo pedido con el mismo `collectionId` y
   medio fallan por la unicidad parcial; el mismo `collectionId` en otro pedido no falla.
3. `collectibleState` y `collectibleOrderWhere` cumplen sus pruebas; un pedido histórico completado no cumple el
   predicado.
4. `npm run build:dev` compila; `prisma migrate deploy` aplica las once migraciones sobre la base local y
   `prisma migrate diff` entre el esquema y la base no muestra diferencias salvo los índices parciales escritos a mano.
5. Sobre una copia de tamaño de producción, la migración aditiva toma sus bloqueos por menos de un segundo y los índices
   se construyen sin bloquear escrituras; con una transacción abierta sobre `Order`, la aditiva falla a los 5 s y no deja
   nada aplicado (y el procedimiento `P3009` la recupera); los tiempos se anotan en el PR.
6. La lectura del pedido y la del documento no llevan pagos anulados; el detalle los recibe en `voidedPayments`.
   `transformOrdersData` no hace consultas nuevas; modificadores y nombres se leen solo en `find` y
   `findReceiptPrintOrder`.
7. El primer archivo usa `SET LOCAL lock_timeout` y los índices concurrentes corren sin `lock_timeout`; `balanceAfter` es
   `Decimal` sin precisión; dos modificadores activos del ERP con el mismo nombre (sin distinguir mayúsculas) fallan por
   el índice parcial; las claves foráneas de las tablas nuevas hacia `OrderItem` y `Product` van en el bloque final;
   `Payment.voidedById` usa `onDelete: SetNull`.
8. `basePrisma()` devuelve el cliente raíz aunque un `withinTransaction` esté en curso; `isSerializationConflict` vive
   en `src/lib/prisma-errors.ts` sin cambios y `delivery` lo importa (sus suites siguen verdes).
**Pruebas:** `collectible.test.ts`, `el índice parcial impide dos opciones implícitas activas en un modificador`,
`order-read-payments.test.ts`.
**Archivos:** `prisma/schema.prisma`, las once carpetas de `prisma/migrations/2026122012*` de §7.2,
`src/modifier/types.ts`, `src/order/types.ts`, `src/lib/types.ts`, `src/order/current-payments.ts`,
`src/order/collectible.ts`, `src/order/db_repository.ts` (lectura), `src/document/types.ts`, `src/table/types.ts` (solo
`paymentStatus`), `src/dashboard/use-cases/calculate-dashboard-summary.ts` (tipo), `src/authorization/permissions.ts`,
`src/modifier/db_repository.ts` (lecturas), `src/document/db_repository.ts` (pagos vigentes), `src/lib/prisma.ts`
(`basePrisma`), `src/lib/prisma-errors.ts` (nuevo), `src/delivery/db_repository.ts` (solo la importación),
`tests/integration/modifier-catalog.test.ts` (crea), `tests/integration/order-read-payments.test.ts`.
**Depende de:** nada.

### T1. Reglas puras de modificadores y contrato de la integración

**Alcance:** `src/modifier/modifiers-key.ts`, `use-cases/price-catalog-line.ts`, `resolve-provided-selections.ts`,
`plan-modifier-sync.ts`, `plan-modifier-edit.ts`, `managed.ts`, `merge-sale-line.ts`, `negative-price-risk.ts`;
`src/order/use-cases/group-display-lines.ts`;
`src/integration/{types,limits,env,auth,http,schemas,presenters}.ts` (con `isIntegrationCompany`),
`use-cases/decide-revision.ts`, `total-matches.ts`; `.env.example`.
**Fuera de alcance:** repositorios, rutas y los archivos de T0.
**Criterios de aceptación:**
1. `modifiersKey([{optionId:"b",quantity:1},{optionId:"a",quantity:2}]) === "a:2|b:1"`.
2. «Hamburguesa clásica» 25.00 con «Bien cocido» 0.00, «Extra queso» 3.00 y «Ají» 1.50 da 29.50.
3. Sin `INTEGRATION_COMPANY_ID`, `authenticateIntegration` devuelve `INTEGRACION_NO_CONFIGURADA`.
4. `mergeSaleLine` une «bien helada» y «sin hielo» en «bien helada · sin hielo» con aviso; una nota unida de 201
   caracteres no fusiona.
5. `planModifierSync` acepta un modificador con una sola opción; `planModifierEdit` lo rechaza [P3].
6. Los esquemas ignoran un campo desconocido, aceptan un `total` de 9 dígitos enteros y dejan pasar un `precioUnitario`
   negativo.
7. `groupDisplayLines` suma dos «Limonada» de rondas distintas a S/ 5.00 en una línea de cantidad 2 y deja aparte una a
   S/ 5.50, y una de igual precio final con otro precio base o costo; descarta las líneas con cantidad 0.
8. Una cantidad de línea 0 pasa el esquema (el 422 lo da el caso de uso).
9. Una `referenciaExterna` repetida en `lineas[]` o en `opciones[]` falla en el esquema con `SOLICITUD_INVALIDA` y el
   campo (`lineas[1].referenciaExterna`, `opciones[2].referenciaExterna`) en `detalle`; `isUniqueViolation` reconoce solo
   el modelo y los campos pedidos.
**Pruebas:** §14.1 de `src/modifier` (salvo `actions` y componentes), de `src/integration` y
`group-display-lines.test.ts`.
**Archivos:** los del alcance y sus `__TEST__/`; `.env.example`.
**Depende de:** nada para empezar; se integra después de T0 (importa sus tipos).

### T2. API: sincronizar modificadores

**Alcance:** §5.13 (con escrituras en lotes y transacción inyectada), escrituras de API en
`src/modifier/db_repository.ts`, ruta y logs.
**Criterios de aceptación:**
1. `PUT …/modifiers/mod-prueba-1` con `costo: "3.00"` responde `201`; repetido, `200` igual y sin cambiar `updatedAt`.
2. Cambiarlo a `opciones` desactiva la implícita; un pedido viejo conserva su copia.
3. Un `productoIds` de otra empresa responde `404` y no escribe.
4. Una sincronización con 500 productos y 50 opciones usa un número fijo de enunciados y termina dentro de su
   `timeout`.
5. Una opción con `referenciaExterna` repetida responde `400` sin escribir; `productoIds` repetidos se asignan una vez;
   solo el `P2002` del alta simultánea se reintenta.
**Pruebas:** `integration-api-modifiers.test.ts`.
**Archivos:** `src/integration/use-cases/sync-modifier.ts`, la ruta, `src/modifier/db_repository.ts` (escritura de API),
la prueba.
**Depende de:** T0, T1.

### T3. API: crear pedido y reemplazar líneas

**Alcance:** §5.14 (con lecturas y escrituras en lotes, `timeout` explícito y transacción inyectada; orden de
`decideRevision`), `provided-order-repository.ts`, las dos rutas.
**Criterios de aceptación:**
1. Dos líneas del mismo producto con opciones distintas quedan como dos `OrderItem` `PROVIDED` con sus copias.
2. El mismo `POST` repetido responde `200 reutilizado`.
3. Revisión 2 actualiza el total y guarda `revisedAt`; repetida, `200`; revisión 1 después, `409 REVISION_OBSOLETA`.
4. Total que no cuadra: `422` y nada cambia.
5. Con S/ 400.00 pagados, una revisión a S/ 350.00 se acepta [P45]; otra a S/ 500.00 deja saldo 100.00 [P46].
6. Crear y revisar un pedido de 100 líneas × 20 modificadores terminan dentro del `timeout` de 15 s (en local, muy por
   debajo).
7. Un campo desconocido se ignora; un `precioUnitario` negativo responde `422 PRECIO_INVALIDO` y una cantidad 0,
   `422 CANTIDAD_INVALIDA`. Crear responde `201` con `reutilizado: false`; la revisión responde con `revisionAplicada`.
8. El reintento de la revisión aplicada responde `200` con `reutilizado: true` aunque el pedido tenga comprobante.
9. Una `referenciaExterna` de línea repetida responde `400 SOLICITUD_INVALIDA` al crear y al revisar, sin tocar la base;
   solo el `P2002` de (`companyId`, `externalRef`) de `Order` se traduce a `200 reutilizado`; las líneas de la respuesta
   salen en el orden del cuerpo; la revisión aplicada escribe siempre la fila `Order`.
**Pruebas:** `integration-api-orders.test.ts`.
**Archivos:** `src/integration/use-cases/create-order.ts`, `replace-order-lines.ts`,
`src/order/provided-order-repository.ts`, las dos rutas, la prueba.
**Depende de:** T0, T1.

### T4. Identidad de línea y precio `CATALOG` en mesas y rondas

**Alcance:** §5.6 para rondas y borrador; esquemas con `modifiers`; `persist` con `OrderItem` `CATALOG`, copias y snapshot
de comanda con `items[].modifiers` (solo el tipo en `create-kitchen-ticket-content.tsx`); fusión con `mergeSaleLine` y
unión de notas en cliente y servidor dentro de una ronda y en el borrador, con `modifiers: []` hasta que llegue el
selector; copias anidadas con `createMany` por línea; `LineRejected`.
**Fuera de alcance:** sumar líneas de rondas distintas en la base (la suma es de presentación, §5.6).
**Criterios de aceptación:**
1. Dos «Hamburguesa clásica» con modificadores distintos son dos líneas; dos «Limonada» con la misma elección en otro
   orden, una [P14].
2. Dos «Limonada» iguales con notas distintas quedan en una línea con «bien helada · sin hielo» [P15].
3. Un borrador viejo sin `modifiers` se abre y se envía.
4. Cancelar 1 de 2 de una línea a 29.50 deja `netTotal = 29.50`.
5. Con «Ají» desactivado, enviar la ronda responde `LineRejected` con el índice y el borrador sigue igual [P18].
6. Una ronda no se puede enviar a un pedido gestionado sin sesión [P38].
7. Una «Limonada» igual enviada en la ronda 2 crea su propio `OrderItem` y `OrderRoundItem` con el precio de ese momento;
   la línea de la ronda 1 no cambia y su comanda se reimprime igual.
8. Un modificador de otra empresa rechaza la ronda; guardar el borrador con una nota unida de 201 caracteres responde
   `LineRejected`.
**Pruebas:** `send-round.test.ts` y `send-order-round.test.ts` ampliados, `managed-order-guards.test.ts` (ronda).
**Archivos:** `src/order/rounds/use-cases/send-round.ts`, `src/order/rounds/types.ts`, `src/order/rounds/db_repository.ts`,
`src/table/schemas.ts`, `src/table/draft-repository.ts`, `src/table/types.ts` (borrador y ronda),
`src/table/db_repository.ts` (lectura del borrador), `src/table/components/table-order-view.tsx`,
`table-actions-menu.tsx`, `use-table-draft.ts`, `src/printing/create-kitchen-ticket-content.tsx` (tipo),
`tests/integration/managed-order-guards.test.ts` (crea).
**Depende de:** T0, T1.

### T5. Identidad de línea y precio `CATALOG` en el POS, y sublíneas

**Alcance:** §5.6 para el POS con `PriceChanged`; fusión con `mergeSaleLine` en `order-form-provider.tsx` y
consumidores; `addOrderItem` con campos `CATALOG` y copias anidadas; `sale-line-modifiers.tsx`.
**Fuera de alcance:** cambiar la transacción del `create` del POS: sigue en `withinTransaction` como hoy; `priceRetailOrder`
corre antes de abrirla (§11.2).
**Criterios de aceptación:**
1. Un `productPrice` alterado no cambia el precio guardado.
2. Con «Extra queso» subido a S/ 4.50 tras agregar la línea, `create` responde `PriceChanged` con la línea en 32.50 y el
   total 62.00, sin registrar nada [P19].
3. Un producto sin modificadores agregado dos veces sigue en una línea.
4. Un producto de S/ 5.00 con «Sin papas» −8.00 se rechaza y el carrito queda intacto [P12].
5. `sale-line-modifiers` muestra «+ S/ 3.00» en `CATALOG` y nada en `PROVIDED`.
6. Un modificador de otra empresa se rechaza como `LineRejected`.
7. Una venta con modificadores que falla al generar el comprobante no deja pedido, stock, cliente ni documento.
**Pruebas:** `price-retail-order.test.ts`, `sale-line-modifiers.test.tsx` y la regresión del POS de §14.2.
**Archivos:** `src/order/use-cases/price-retail-order.ts`, `src/order/actions.ts` (`create`), `src/order/db_repository.ts`
(`addOrderItem`, `create`), `src/new-order/order-form-provider.tsx`, `store.ts`,
`components/products-view/product-item.tsx`, `products-searcher.tsx`, `src/modifier/components/sale-line-modifiers.tsx`
(+ story), pruebas.
**Depende de:** T0, T1.

### T6. Cobro y emisión de pedidos por cobrar

**Alcance:** §5.8, §5.9 y §6.5: precedencia de `decideCollection`, `collectionId` acotado al pedido, `balanceAfter`,
`paidAt`; caja con `lockWorkingCashShift` y lecturas mínimas; `Serializable` con tres intentos y espera aleatoria;
«Consultar estado del pago»; lista en una consulta SQL con resumen y `hasCollectibleOrders`; `payTable` sobre las piezas
extraídas y `getTablePaymentData` con `modifiers`, `description` y líneas agrupadas con `groupDisplayLines`; cliente del documento en FactPro, impresión y PDF; rechazo de `cancelOrder` para gestionados.
**Fuera de alcance:** pantallas (T9, T12); caja (T7); anulación de abonos (T13).
**Criterios de aceptación:**
1. Un pedido de S/ 978.00 recibe S/ 400.00 en efectivo con S/ 500.00 recibidos: vuelto 100.00, `PARTIAL`,
   `balanceAfter = 578.00`, sin documento ni stock [P28].
2. El saldo de S/ 578.00 con boleta y Yape en otra caja lo deja `PAID`, `COMPLETED`, con `paidAt`, documento por 978.00 y
   outbox en la misma transacción; `sellerId` y `customerId` sin cambio [P31].
3. S/ 600.00 sobre S/ 578.00 se rechaza [P29]. Dos cobros simultáneos del saldo: un pago, un documento [P33].
4. Reenviar con el mismo `collectionId` devuelve lo registrado [P34].
5. Con pagado igual al total, `amount = 0` con comprobante emite el documento, deja `PAID` sin pago nuevo, con
   `cashShiftId` de la caja abierta y `paidAt`; sin caja, `no_cash_shift` [P47].
6. Un pedido de total 0.00 con boleta responde `zero_total_document`; con nota de venta se emite [P48].
7. Con el total cambiado, `total_changed` con total y saldo nuevos; con el mismo total y otro saldo, `balance_changed`
   [P32]; una pantalla vieja tras una revisión que deja el total bajo lo pagado recibe `overpaid` [P45]. Una factura que
   falla no registra nada [P35].
8. Falta de stock al saldar responde `stock` con 2 y 5 y no registra nada; tras un ajuste de 3, el cobro se completa
   [P37]. Al emitir, igual: no se emite nada [P53].
9. Un pedido histórico completado o de otra empresa responde `not_collectible` [P23, P25].
10. `cancelOrder` sobre un pedido con `externalRef` responde el mensaje de la integración [P38].
11. Las suites de mesas, delivery y para llevar siguen verdes.
12. `listCollectibleOrders` devuelve el resumen de §2: con un parcial (saldo 578.00, pagado 400.00), un por emitir (pagado
    400.00) y un pagado de más (50.00) da 578.00 · 1, 800.00 y 50.00 · 1 [P54], con una consulta SQL paginada que no
    carga líneas. `findCollectibleOrder` marca `hasClosedShiftAbonos` [P55].
13. Reenviar una emisión registrada responde `already_paid` con el documento y no emite otro; un `collectionId` de otro
    pedido nunca devuelve ese resultado; verificar un pedido de otra empresa responde como inexistente.
14. La cuenta de la mesa muestra en una línea la misma «Limonada» enviada en dos rondas al mismo precio.
15. Toda la aritmética del cobro es Decimal: abonos de 100.10 y 200.20 sobre 978.00 dejan saldo 677.70 y un pago de
    677.70 salda.
16. Una falla forzada después del stock, el documento y la outbox no deja nada escrito; saldar y emitir un pedido de
    100 líneas terminan dentro del `timeout` con una sola lectura de productos; la mesa sin stock conserva su mensaje
    actual.
17. La consulta de la lista y `hasCollectibleOrders` escriben el predicado del índice parcial como literales.
18. Un paquete sin stock en un componente informa el componente, su disponible y `transfer.value`; la búsqueda por
    `collectionId` se repite en cada intento y un `P2002` de su índice se trata como envío duplicado (`info`).
19. El cobro usa `basePrisma().$transaction` y reconoce el conflicto con `isSerializationConflict`
    (`P2034` o `P2010`/`40001`).
**Pruebas:** `decide-collection`, `build-payments`, `summarize-collectible-orders`, `cancel-order-action` ampliado,
`order-collection.test.ts`, `managed-order-guards.test.ts` (anulación).
**Archivos:** `src/order/collection-schema.ts`, `collection-repository.ts`, `collection-actions.ts`,
`src/order/use-cases/summarize-collectible-orders.ts`,
`settle-order-repository.ts`, `src/order/use-cases/decide-collection.ts`, `build-payments.ts`,
`src/table/payment-repository.ts`, `src/order/actions.ts` (`cancelOrder`), `src/document/use_cases/send-to-tax-entity.ts`,
`src/document/print-strategy.ts`, `src/app/api/orders/[id]/documents/route.ts`, pruebas.
**Depende de:** T0, T1 (T3 para la prueba de punta a punta; sin T3 la prueba crea el pedido con Prisma).

### T7. Caja, reportes y dashboard

**Alcance:** §5.11: totales en dos mitades (regla de hoy en memoria para pedidos sin `externalRef`; los demás en memoria
con una lectura de pedidos ajenos solo si los hay) sin cargar nada nuevo en el mapeo de cada render; `buildShiftReport` y `listShiftReportData` solo para la
página del reporte; «Ingreso», columnas «Cobrado en este turno» y «Abonos anteriores» en «Ventas», sección «Abonos de
pedidos por cobrar» con anulados; fecha de venta con `paidAt` en reportes y dashboard; lectores del dashboard de §5.18
(efectivo esperado, desglose por medio, medios de la lista de ventas).
**Fuera de alcance:** `getManyCashShifts` / `listCashShifts` (sin cambio, §5.11).
**Criterios de aceptación:**
1. Turno del 10/12: un abono de S/ 400.00 en efectivo suma 400.00 a «Pago en efectivo» y a «Ingreso», aparece en
   «Abonos de pedidos por cobrar» con «Saldo S/ 578.00» y no en «Ventas» [P39].
2. Turno del 20/12: el saldo de 578.00 por Yape suma a billetera y a «Ingreso»; «Ventas» lista «web-1001» por 978.00 con
   «Cobrado en este turno S/ 578.00 · Abonos anteriores S/ 400.00»; la venta aparece una vez en Ventas y Dashboard el
   20/12; en cada turno, «Ingreso» = cobrado en ventas + abonos vigentes [P40].
3. Un abono anulado no suma y sigue listado con «Anulado», quién, cuándo y motivo [P49].
4. Una emisión sin pago lista la venta con «Cobrado en este turno S/ 0.00» y su utilidad cuenta en ese turno [P47].
5. El aviso de cierre no lista el pedido parcial [P41]; un turno histórico conserva sus totales.
6. Una venta de S/ 80.00 anulada y un abono de S/ 400.00 en el mismo turno dan «Ingreso» 400.00, la venta con «Venta
   anulada» sin sumar y la comprobación 400.00 = 0.00 + 400.00; una empresa sin la integración ve los mismos totales que
   antes [P42].
7. Un abono por la mañana y la emisión por la tarde en el mismo turno: «Cobrado en este turno S/ 400.00 · Abonos
   anteriores S/ 0.00», el abono no aparece en «Abonos de pedidos por cobrar» e «Ingreso» lo suma una vez [P44].
8. El reporte del 10/12 reabierto después del saldo del 20/12 muestra el mismo «Ingreso» y la misma fila del abono; filtrar
   Ventas y Dashboard por el 10/12 no lista la venta [P39, P40].
9. Un turno histórico con pagos de un pedido en otra caja conserva `amountInCashRegister` y sus totales; el mapeo de cada
   render no hace ninguna consulta nueva en una caja sin pagos de pedidos ajenos (una sola, por id, cuando los hay) y no
   carga modificadores ni abonos [P42].
10. Con un abono de S/ 400.00 en efectivo vigente y uno de S/ 150.00 anulado, el efectivo esperado del dashboard suma
    400.00 y su diferencia coincide con la del cierre; el desglose por medio y la lista de ventas no muestran el anulado.
**Pruebas:** `build-shift-report`, `sales-order-status-filter` ampliado, `cash-shift-partial-payments.test.ts`.
**Archivos:** `src/cash-shift/use-cases/build-shift-report.ts`, `src/cash-shift/db_repository.ts`,
`src/cash-shift/cash-shift-report-tailwind.tsx`, `src/order/use-cases/sales-order-status-filter.ts`,
`src/dashboard/db_repository.ts`, pruebas.
**Depende de:** T0 (usa `paidAt` que escribe T6; sus pruebas lo fijan con Prisma).

### T13. Anular abono (servidor)

**Alcance:** §5.10: `voidOrderPayment` (`ReadCommitted` con `FOR UPDATE` pedido → pago → caja, escritura incondicional
de la fila `Order`, `runInTransaction` inyectado), `findPaymentVoidStatus`, acciones y logs.
**Fuera de alcance:** el diálogo (T12).
**Criterios de aceptación:**
1. Con la caja abierta, un cajero anula un abono de S/ 150.00 con «monto mal digitado»: el pago queda con `voidedAt`,
   `voidedById` y `voidReason`, el saldo vuelve a 728.00 y el pedido conserva o recalcula `paymentStatus` [P49].
2. Un vendedor recibe `unauthorized` [P50]; con la caja cerrada, `shift_closed` con el texto de «Caja cerrada» y el abono sigue vigente [P51].
3. Un motivo de 5 caracteres responde `reason_too_short` y el abono sigue vigente [P52].
4. Repetir la anulación responde `already_voided` y no toca otro abono; `findPaymentVoidStatus` informa la anulación.
5. Anular el único abono de un pedido «Pagado de más» lo deja en el estado que corresponde al total.
6. `findPaymentVoidStatus` de un pago de otra empresa responde `not_found`.
7. Una anulación que deja el pedido en `PARTIAL` (sin cambio de `paymentStatus`) igual escribe la fila `Order`
   (`updatedAt` cambia). La prueba cruzada con el cobro es de T12.
**Pruebas:** `decide-payment-void.test.ts`, `order-payment-void.test.ts`.
**Archivos:** `src/order/payment-void-schema.ts`, `payment-void-repository.ts`, `payment-void-actions.ts`,
`src/order/use-cases/decide-payment-void.ts`, pruebas.
**Depende de:** T0.

### T14. Acceso a las rutas nuevas por rol

**Alcance:** §8.3: extraer `routePermissions` y `getRoutePermission` a `src/authorization/route-permissions.ts` (puro) y
usarlo en `src/proxy.ts`; entradas de `/dashboard/settings/modifiers` (`products:update`, antes de `/dashboard/settings`)
y `/dashboard/pending_orders` (`payments:create`); excepción del detalle `/dashboard/orders/<id>`; menú de Configuración
filtrado por permiso con la entrada «Modificadores»; `settingsEntryFor(role)` y el enlace «Configuración» del menú de
usuario; y, en la misma tarea, las guardas que hacen segura la excepción: `orders/(index)/layout.tsx` sin `orders:read`
renderiza solo `children` y no llama a `findWorkingCashShift` ni a `getMany` de documentos; `orders/(index)/[id]/page.tsx`
sin `orders:read` muestra «No encontramos este pedido» con «Volver a Mesas» antes de leer el pedido.
**Fuera de alcance:** el resto de las páginas (T9, T11) y el detalle completo (T12); la entrada «Pedidos por cobrar» del
menú lateral (T9).
**Criterios de aceptación:**
1. Un cajero que abre `/dashboard/settings/modifiers` no es redirigido; uno que abre `/dashboard/settings` va a Nueva
   venta, como hoy [P1].
2. Un usuario de cocina o barra que abre `/dashboard/orders/<id>` (de un pedido existente o inventado) llega a la página
   y ve solo «No encontramos este pedido» con «Volver a Mesas»: ni la lista de ventas del turno ni ninguna lectura de la
   caja, sus pedidos o documentos; `/dashboard/orders/new` lo sigue enviando a Mesas. Un cajero sigue viendo la lista y
   el detalle [P56]. La prueba usa sesiones KITCHEN y BARTENDER (sin `orders:read`) y CASHIER (con él), así un cambio de
   permisos se nota también aquí.
3. `/dashboard/pending_orders` deja entrar a ADMIN, CASHIER y SELLER y envía a Mesas a WAITER, KITCHEN y BARTENDER
   [P23, P24].
4. Las rutas que ya existían conservan su permiso (prueba de tabla sobre todas las entradas).
5. El menú de Configuración del cajero muestra solo «Modificadores»; el del administrador, todas; el enlace
   «Configuración» lleva al cajero a Modificadores y no aparece para un vendedor.
6. Una ruta nueva de un solo segmento bajo `/dashboard/orders/` sin entrada propia hace fallar la prueba de tabla.
**Pruebas:** `route-permissions.test.ts`, `settings-nav-items.test.tsx`, `orders-index-layout-access.test.tsx`.
**Archivos:** `src/authorization/route-permissions.ts`, `src/proxy.ts`, `src/shared/settings-nav-items.tsx`,
`src/shared/components/layout/user-nav.tsx`, `src/app/[subdomain]/dashboard/(dashboard)/settings/layout.tsx`,
`src/app/[subdomain]/dashboard/orders/(index)/layout.tsx`, `src/app/[subdomain]/dashboard/orders/(index)/[id]/page.tsx`
(solo la guarda), pruebas.
**Depende de:** T0 (`payments:update` y tipos de permisos).

### T8. Documentos, precuenta, ticket, PDF y comanda

**Alcance:** §5.16 y §9.3 (salvo el cliente del documento, de T6), con `groupDisplayLines` en `buildDocumentLines` y en
la precuenta: un ítem por grupo.
**Criterios de aceptación:**
1. El ticket muestra «· Extra queso   + S/ 3.00» y «· Punto de cocción: Jugoso» sin importe; el comprobante tiene un solo
   ítem «Hamburguesa clásica · Punto de cocción: Jugoso · Extra queso» [P20].
2. Un pedido de la integración con descripción y dos modificadores da un ítem sin importes por modificador [P21].
3. Descripción de 200 caracteres y cinco modificadores: el ítem termina en «…» dentro de 500; el ticket muestra el texto
   completo [P22].
4. La comanda imprime «· Extra queso ×2» sin importes y la nota como «Obs:» [P13]; una comanda vieja se reimprime igual.
5. La precuenta muestra lo mismo que el ticket.
6. Dos rondas con la misma «Limonada» a S/ 5.00 dan un ítem de cantidad 2 en el comprobante, el ticket, el PDF y la
   precuenta; a S/ 5.00 y S/ 5.50, dos ítems. Cada comanda conserva su línea y su nota.
**Pruebas:** `document-lines`, `create-kitchen-ticket-content`, `pre-bill-modifiers`.
**Archivos:** `src/document/document-lines.ts`, `src/document/factpro/gateway.ts`, `src/printing/receipt-builder.ts`,
`src/printing/types.ts`, `src/printing/thermal-receipt-renderer.ts`, `src/order/components/voucher.tsx`,
`src/printing/create-kitchen-ticket-content.tsx`, `src/kitchen/print-strategy.ts`, `src/table/print-strategy.ts`, pruebas.
**Depende de:** T0, T1, T4.

### T9. Pedidos por cobrar, pantalla de cobro y menú

**Alcance:** lista con resumen, columnas, búsqueda, filtro, orden, paginación, estados y aviso de «Pagado de más»;
pantalla de cobro según la tabla del producto, reutilizando los campos de medio de pago extraídos a
`payment-method-fields.tsx`; modo emisión con boleta y factura deshabilitadas en total 0.00; **Usar el saldo**; «Abono
registrado», «Pago confirmado», «Comprobante emitido»; `collectionId` por intento y **Consultar estado del pago**;
mensaje de stock según el rol; cuenta de la mesa con sublíneas; entrada del menú con su condición; «Actualizado a las
…» con **Actualizar** y recarga al volver. Sin realtime: no se suscribe a ningún canal ni publica nada (§9.2).
**Fuera de alcance:** detalle del pedido (T12); la entrada del proxy (T14).
Las dos páginas exigen `payments:create` en el servidor además del proxy; sin él redirigen al inicio del rol.
**Criterios de aceptación:**
1. Una empresa que no es la de la integración y no tiene pedidos por cobrar no ve la entrada [P23].
2. La lista muestra «web-1001» con 978.00 / 0.00 / 978.00, «Pendiente», «Sin vendedor asignado», sin insignia en la fila, y «Saldo por cobrar
   S/ 978.00 · 1 pedido»; un mozo no ve la entrada [P24].
3. Un abono de 400.00 sobre 578.00 muestra «Saldo después del abono: S/ 178.00» y **Registrar abono · S/ 400.00** [P27];
   tras él, «Abono registrado» sin imprimir [P28].
4. «Comprobante» se contrae en un abono y conserva el RUC [P30]; con el total cambiado aparece **Usar el saldo S/ 621.00**
   y el monto escrito no cambia [P32].
5. Un cobro sin respuesta bloquea el pedido y **Consultar estado del pago** muestra el abono [P34]; un rechazo de factura
   conserva lo escrito [P35]; sin caja, el cobro está deshabilitado [P36]; falta de stock muestra el mensaje con
   Movimientos de stock o el texto para el vendedor [P37].
6. «Pagado de más: S/ 50.00» sin **Cobrar** y con el aviso [P45]; «Por emitir comprobante» ofrece **Emitir comprobante**
   [P47]; con total 0.00, boleta y factura deshabilitadas [P48]; falta de stock al emitir termina con «… vuelve a emitir
   el comprobante» [P53].
7. El resumen muestra «Saldo por cobrar S/ 578.00 · 1 pedido», «Abonos recibidos sin saldar S/ 800.00» y «Pagado de más
   S/ 50.00 · 1 pedido», y la columna «Saldo» S/ 578.00, S/ 0.00 y «—» [P54].
8. **Cobrar** en un pedido con un abono de una caja cerrada muestra «Este pedido tiene abonos de cajas ya cerradas.
   Confirma con el cliente lo pagado antes de cobrar» y deja cobrar [P55].
**Pruebas:** `pending-orders.test.tsx`, `sidebar-collectible-orders.test.tsx`.
**Archivos:** `src/order/components/pending-orders/*`, `src/order/components/payment-method-fields.tsx`,
`src/table/components/table-payment-view.tsx`, `src/app/[subdomain]/dashboard/(dashboard)/pending_orders/**`,
`src/app/[subdomain]/dashboard/(dashboard)/layout.tsx`, `src/constants/data.ts`,
`src/shared/components/layout/sidebar.tsx`, `mobile-sidebar.tsx`, pruebas y stories.
**Depende de:** T5 (sublíneas), T6, T14.

### T10. Selector y líneas con modificadores en POS, mesas y rondas

**Alcance:** `modifier-selector.tsx`, `use-sale-modifiers.ts`, `sale-actions.ts`; agregar directo los productos con solo
«Siempre incluido»; **Editar opciones** y **Actualizar línea**; aviso de notas unidas; marca de la línea rechazada;
«Precio actualizado» tras `PriceChanged`; sublíneas en carrito, borrador, rondas enviadas y carrito de acciones de mesa.
**Criterios de aceptación:**
1. Tocar «Hamburguesa clásica» abre el selector; **Agregar 2 · S/ 59.00** deja en el borrador 29.50, sublíneas y «Obs:
   sin cebolla» [P13].
2. «Jugoso» crea otra línea; la misma elección de «Limonada» en otro orden se suma [P14]; con notas distintas, el selector
   avisa antes de agregar [P15].
3. Un producto con solo «Cubiertos» se agrega con un toque [P16]; «Ninguna» quita la salsa [P17].
4. Tras `LineRejected`, la línea queda marcada y el resto intacto [P18, P12].
5. Tras `PriceChanged`, la línea muestra «Precio actualizado», el aviso da el total nuevo y anterior, y el medio de pago se
   conserva [P19].
6. En un producto por peso, 0.500 kg a S/ 40.00 con un extra de S/ 4.00 / kg agrega S/ 22.00. Si las opciones no cargan,
   el selector ofrece **Reintentar** y **Cancelar** y no agrega nada; la pantalla sigue agregando los productos sin
   modificadores con un aviso **Reintentar** (§5.7).
**Pruebas:** `modifier-selector.test.tsx`, `cart-price-changed.test.tsx`.
**Archivos:** `src/modifier/components/modifier-selector.tsx`, `use-sale-modifiers.ts`, `src/modifier/sale-actions.ts`,
`src/new-order/components/cart/cart-item.tsx`, `src/new-order/components/products-view/*`,
`src/new-order/order-form-provider.tsx`, `src/table/components/table-order-view.tsx`, `table-actions-menu.tsx`, pruebas y
stories.
**Depende de:** T4, T5.

### T11. Catálogo de modificadores y sección en la ficha de producto

**Alcance:** §5.17 y §5.15 (catálogo y asignación); `modifierIds` en las rutas de producto dentro de
`basePrisma().$transaction` con `createProductWithin` / `updateProductWithin` y `setProductModifiers(tx, …)`, sin
`withinTransaction`; panel con conflicto concurrente y modo lectura; sección de la ficha.
**Criterios de aceptación:**
1. «Extra queso» se lista con «+ S/ 3.00», «Opcional», «En 0 productos»; «Salsas» con «2 opciones: S/ 1.00 a S/ 1.50» y
   «Opcional · hasta 2» [P1, P2].
2. Una sola opción: «Agrega al menos dos opciones» [P3]; desactivar «Ají» con mínimo 2 no guarda [P4]; nombre repetido
   entre activos se rechaza [P5].
3. Cambiar a «Con opciones» no altera ventas pasadas [P6].
4. Gestionado: insignia y solo lectura [P7]; editarlo por la acción se rechaza [P8].
5. El orden de asignaciones se conserva al reabrir [P9]; la gestionada va primero y bloqueada [P10]; «Inactivo» en la
   ficha y reactivación sin reasignar [P11].
6. El aviso de precio negativo no bloquea el guardado [P12].
7. Una versión vieja responde «Este modificador cambió mientras lo editabas…»; un modificador que pasó a inactivo o
   gestionado no se guarda y marca la fila.
8. Agregar «Salsas» del ERP a un producto que ya tiene «Salsas» de la integración se marca en el buscador y, por la ruta,
   responde `DuplicateModifierName` sin guardar nada.
9. Una falla de `setProductModifiers` al crear no deja el producto, sus ítems de paquete ni asignaciones; al editar, deja
   el producto como estaba; un modificador de otra empresa no se asigna; los llamadores actuales de `create` y `update`
   de producto siguen verdes y conservan su aislamiento (`Serializable` al editar y en platos).
10. Dos guardados simultáneos que crean el mismo nombre dejan uno y el otro recibe el mensaje de nombre repetido [P5].
11. Un cajero abre «Configuración · Modificadores» desde el menú de usuario, ve el catálogo y guarda [P1].
**Pruebas:** `actions.test.ts`, `modifier-catalog.test.tsx`, `product-modifiers-field.test.tsx`,
`modifier-catalog.test.ts` (asignación).
**Archivos:** `src/modifier/actions.ts`, `schema.ts`, `db_repository.ts` (escrituras de sesión),
`src/modifier/components/modifier-catalog.tsx`, `modifier-panel.tsx`,
`src/product/components/form/product-modifiers-field.tsx` y las tres variantes, `src/product/api_repository.ts`,
`src/product/db_repository.ts` (`createProductWithin`, `updateProductWithin` y `db` en `createSingleProduct`,
`createServiceProduct`, `createPackageProduct`, `createDishProduct`),
`src/app/api/products/route.ts`, `src/app/api/products/[id]/route.ts`,
`src/app/[subdomain]/dashboard/(dashboard)/settings/modifiers/page.tsx` (exige `products:update`), pruebas y stories.
No edita `settings/layout.tsx`, `settings-nav-items.tsx` ni `src/proxy.ts` (T14).
**Depende de:** T0, T1, T14 (y después de T2 por `src/modifier/db_repository.ts`).

### T12. Detalle del pedido, Anular abono (UI) y anulación en Ventas

**Alcance:** cabecera «Pedido web-1001» (o «Pedido del …»), sin «documento no encontrado»; estado, insignia,
«Actualizado por Tienda Web el …», «Creado» y «Fecha de venta»; líneas agrupadas con `groupDisplayLines`, con
descripción y sublíneas; pagos de `payments` (vigentes) y `voidedPayments` (anulados, atenuados); bloque «Pagos» con
`payments:read` en lugar de la tabla actual; acción según el estado; **Anular abono** con diálogo y consulta tras falta
de respuesta, visible con `payments:update`, pedido no pagado y caja abierta; sin anular ni editar en gestionados, también
en Ventas; volver con `from`; «No encontramos este pedido».
**Criterios de aceptación:**
1. «web-1001» con un abono muestra «Pedido web-1001», el bloque «Pagos» con quién cobró, Total 978.00, Pagado 400.00,
   Saldo 578.00, y la flecha vuelve a «Pedidos por cobrar» [P26].
2. Un mozo no ve pagos, saldo ni **Cobrar** [P24]; un pedido de otra empresa muestra «No encontramos este pedido» [P25].
3. Un pedido gestionado no ofrece edición ni **Anular venta**, en el detalle ni en Ventas [P38].
4. **Anular abono** con motivo válido deja el abono «Anulado por …» con fecha y motivo, atenuado, y «Abono anulado ·
   Saldo S/ 728.00» [P49]; un vendedor no ve el botón [P50]; un motivo corto muestra el error en el diálogo [P52].
5. Una venta de ayer con «Extra queso» 3.00 sigue mostrándolo tras cambiar el catálogo [P6].
6. Un cajero que abre una venta desde el reporte de su turno vuelve a Caja chica; un vendedor con enlace directo a un pedido
   pagado ve «Volver a Caja chica»; un mozo con un pedido inexistente ve «Volver a Mesas» [P43].
7. Un abono de una caja cerrada muestra «Caja cerrada: no se puede anular» y **¿El monto está mal?** con su aviso, sin
   **Anular abono** [P51].
8. Un usuario de cocina que abre el enlace de un pedido existente ve «No encontramos este pedido» con «Volver a Mesas»
   [P56]; el detalle conserva la guarda de T14 delante de toda lectura.
9. La misma «Limonada» de dos rondas al mismo precio se ve en una línea con la nota de la primera.
10. Pedido de S/ 978.00 con abonos de 250.00 y 150.00: si la anulación del de 150.00 confirma mientras un cobro de 578.00
    espera el bloqueo, el cobro responde `balance_changed` con saldo 728.00 y no registra nada; si el cobro confirma
    primero, la anulación responde `order_paid` (prueba determinista con barrera).
**Pruebas:** `order-detail.test.tsx`, `order-detail-exit.test.ts`, `order-collection-void-concurrency.test.ts`.
**Archivos:** `src/order/use-cases/order-detail-exit.ts`, `src/order/components/order-data.tsx`, `order-item.tsx`,
`cancel-order-button.tsx`, `order-payments.tsx`,
`payment-void-dialog.tsx`, `src/app/[subdomain]/dashboard/orders/(index)/[id]/page.tsx` (sobre la guarda de T14),
`src/sale_report/components/table/columns.tsx`, `tests/integration/order-collection-void-concurrency.test.ts`, pruebas.
No edita `orders/(index)/layout.tsx` ni `src/proxy.ts`.
**Depende de:** T0, T1, T5, T6 y T13 (la prueba cruzada usa el cobro y la anulación reales), T14 (proxy y guardas).

### Trazabilidad con los criterios del producto

Numeración de la definición cerrada (`f76e71bb`).

| P | Caso de uso | Prueba | Tarea |
| --- | --- | --- | --- |
| 1, 2 | `saveModifier`, `listCatalog`, acceso del cajero (§8.3) | `lista costo único y opciones con su resumen de elección`; `un cajero puede abrir Configuración · Modificadores…` | T11, T14 |
| 3 | `planModifierEdit` | `exige al menos dos opciones activas en un modificador con opciones` | T1, T11 |
| 4 | `planModifierEdit` | `rechaza desactivar una opción que deja el mínimo por encima de las activas` | T1, T11 |
| 5 | `saveModifier`, índice único parcial | `rechaza un segundo modificador activo con el mismo nombre`; `dos guardados simultáneos con el mismo nombre…` | T0, T11 |
| 6 | Copia `OrderItemModifier` | ★ `pasar un modificador de sin opciones a con opciones no altera pedidos ya vendidos` | T0, T11, T12 |
| 7 | `managedMessage`, catálogo | `un modificador gestionado se abre en modo lectura con su insignia` | T1, T11 |
| 8 | §5.15 | ★ `un modificador gestionado por un cliente no se edita desde acciones de sesión` | T11 |
| 9 | `setProductModifiers` | `el orden de las asignaciones se conserva al reabrir la ficha` | T11 |
| 10 | `setProductModifiers` | `las asignaciones gestionadas van primero, con candado y sin quitar` | T11 |
| 11 | `listSaleModifiers`, `priceCatalogLine` | `desactivar y reactivar un modificador conserva sus asignaciones` | T10, T11 |
| 12 | `negativePriceRisk`, `priceCatalogLine` | `muestra el aviso de precio negativo sin bloquear`; ★ `rechaza un precio unitario negativo por costos negativos` | T1, T5, T10, T11 |
| 13 | `priceCatalogLine`, comanda | ★ `suma el costo de lo elegido…`; `la comanda muestra los modificadores bajo el plato…` | T4, T8, T10 |
| 14 | `modifiersKey`, `mergeSaleLine` | ★ `no fusiona el mismo producto con modificadores distintos…`; ★ `fusiona… en distinto orden` | T1, T4, T5, T10 |
| 15 | `mergeSaleLine` | `al sumar líneas con notas distintas une las notas con « · » y avisa` | T1, T4, T10 |
| 16 | `listSaleModifiers` (`needsSelector`) | `un modificador Siempre incluido es obligatorio y suma su costo` | T1, T10 |
| 17 | Selector | `una elección única opcional ofrece Ninguna` | T10 |
| 18 | `sendRound` (`LineRejected`) | `una opción desactivada rechaza la ronda con el índice de la línea y no envía nada` | T4, T10 |
| 19 | `priceRetailOrder` (`PriceChanged`) | `un costo cambiado devuelve PriceChanged…`; `marca Precio actualizado y conserva el medio de pago` | T5, T10 |
| 20 | `documentItemText`, ticket | `muestra el costo del modificador solo en CATALOG y distinto de cero` | T8 |
| 21 | `documentItemText` | ★ `respeta precioUnitario y no suma costos en PROVIDED`; `el texto del ítem une producto, descripción y modificadores` | T3, T8 |
| 22 | `documentItemText` | `trunca el texto del ítem del comprobante a 500 caracteres…` | T8 |
| 23 | `collectibleOrderWhere`, menú | `un pedido histórico completado sin pagos no está por cobrar…`; `la entrada Pedidos por cobrar solo aparece…` | T0, T6, T9 |
| 24 | `listCollectibleOrders`, `payments:read` | `muestra total, pagado, saldo, estado y Sin vendedor asignado, sin insignia en la fila`; `un mozo no ve pagos, saldo ni Cobrar` | T6, T9, T12 |
| 25 | `collectibleOrderWhere` | `un pedido de otra empresa responde como inexistente` | T6, T12 |
| 26 | Detalle, `resolveOrderDetailExit` | `un pedido sin comprobante se titula con su referencia`; `vuelve al origen…` | T12 |
| 27 | Pantalla de cobro | `en un abono el pie muestra el monto y el saldo después, nunca el total` | T9 |
| 28 | `collectOrderPayment` (abono) | ★ `un abono deja el pedido en pago parcial y no emite comprobante` | T6, T9 |
| 29 | `decideCollection` | ★ `no permite cobrar más que el saldo ni cobrar dos veces el mismo saldo` | T6, T9 |
| 30 | Pantalla de cobro | `el comprobante se contrae en un abono y conserva lo escrito` | T9 |
| 31 | `settleOrder` | ★ `el cobro conserva el vendedor y el cliente del pedido` | T6 |
| 32 | `decideCollection` (precedencia: `total_changed`, `balance_changed`) | `con el total cambiado responde total cambiado…`; `con el mismo total y otro saldo por un abono de otro cajero responde saldo cambiado`; `una revisión y un cobro simultáneos…`; `ofrece Usar el saldo cuando el total cambió` | T6, T9 |
| 33 | Bloqueo del pedido | `dos cobros simultáneos del mismo saldo registran uno solo…` | T6 |
| 34 | `verifyOrderCollection` | `reenviar un cobro con el mismo collectionId…`; `reenviar una emisión ya registrada…`; `un cobro sin respuesta bloquea Cobrar hasta consultar` | T6, T9 |
| 35 | `settleOrder` (rollback) | `una factura que no se puede generar no registra el pago` | T6, T9 |
| 36 | `collectOrderPayment` (`no_cash_shift`; la decisión pura no conoce la caja) | `un vendedor no cobra en efectivo y sin caja abierta no cobra`; `emitir comprobante con saldo cero deja el pedido pagado sin pago nuevo, en la caja abierta y con su fecha` (rechazo sin caja); `sin caja abierta deshabilita el cobro` | T6, T9 |
| 37 | `settleOrder` (`stock`) | `falta de stock al saldar no registra el pago; tras un ingreso se completa y descuenta` | T6, T9 |
| 38 | §5.15, `cancelOrder` | `rechaza anular un pedido gestionado…`; `el detalle de un pedido gestionado no ofrece editar ni anular` | T4, T6, T12 |
| 39 | `buildShiftReport`, `saleDateFilter` | ★ `un abono entra en el cierre de caja del turno en que se cobró`; `filtrar por el día de un abono no lista la venta saldada después` | T7 |
| 40 | `buildShiftReport`, `paidAt` | `el turno del saldo lista la venta con cobrado en este turno y abonos anteriores`; `el reporte del turno cerrado no cambia al saldar el pedido en otro turno` | T6, T7 |
| 41 | Aviso de cierre sin cambio | `el aviso de pedidos sin cobrar del cierre no lista pedidos sin sesión` | T7 |
| 42 | `countedShiftPaymentWhere` en dos mitades, `buildShiftReport` | `una venta anulada y un abono en el mismo turno: el ingreso es el del abono`; `sin pedidos de la integración los totales son los de la regla actual`; `un turno histórico con pagos de un pedido en otra caja conserva amountInCashRegister…` | T7 |
| 43 | `resolveOrderDetailExit` | `vuelve al origen…`; `sin origen, cada rol va a una pantalla que puede abrir`; `desde Caja chica la flecha vuelve a Caja chica` | T7 (enlace), T12 |
| 44 | `buildShiftReport` (clasificación) | `abono y emisión en el mismo turno cuentan una sola vez en Ventas` | T7 |
| 45 | `replaceIntegrationOrderLines`, `collectibleState`, precedencia de `decideCollection` | `una revisión que deja el total bajo lo pagado se acepta…`; `una pantalla abierta antes de una revisión… recibe pagado de más…`; `oculta Cobrar en un pedido pagado de más` | T3, T6, T9 |
| 46 | ídem | `una revisión posterior que sube el total vuelve a pago parcial` | T3 |
| 47 | `collectOrderPayment` (emit), `buildShiftReport` | `emitir comprobante con saldo cero deja el pedido pagado sin pago nuevo…`; `la emisión sin pago lista la venta con cobrado en este turno cero` | T6, T7, T9 |
| 48 | `decideCollection` (`zero_total_document`) | `un pedido de total cero se cierra solo con nota de venta` | T6, T9 |
| 49 | `voidOrderPayment`, `buildShiftReport`, lectores (§5.18) | `anular un abono lo saca del saldo y del turno…`; `un abono anulado no suma y sigue listado como anulado`; `la lectura del documento solo lleva pagos vigentes…`; `el efectivo esperado del dashboard… excluye los anulados…` | T13, T7, T12, T0 |
| 50 | `payments:update` | `un vendedor no puede anular un abono`; `un vendedor no ve Anular abono` | T0, T13, T12 |
| 51 | `decidePaymentVoid` (`shift_closed`) | `no se anula un abono cuya caja se cerró`; `un abono de caja cerrada muestra Caja cerrada y el aviso, sin Anular abono` | T13, T12 |
| 52 | `VoidOrderPaymentSchema` | `rechaza un motivo de menos de 10 caracteres` | T13, T12 |
| 53 | `settleOrder` (`stock`, emisión) | `falta de stock al emitir no emite nada ni descuenta`; `falta de stock al emitir termina con vuelve a emitir el comprobante` | T6, T9 |
| 54 | `summarizeCollectibleOrders` | `el resumen separa saldo por cobrar, abonos sin saldar y pagado de más`; `el resumen muestra tres líneas y la columna Saldo con S/ 0.00 y —` | T6, T9 |
| 55 | `CollectibleOrderView.hasClosedShiftAbonos` | `un pedido con abonos de cajas cerradas muestra el aviso y deja cobrar` | T6, T9 |
| 56 | `resolveOrderDetailExit`, `orders:read`, excepción del detalle en el proxy con guardas del layout y la página | `cocina y barra reciben no encontrado con Volver a Mesas`; `un cocinero ve No encontramos este pedido con Volver a Mesas`; `cocina y barra llegan al detalle de un pedido…`; `el layout del índice de pedidos no lee la caja ni muestra la lista para cocina y barra`; `el detalle de pedido muestra No encontramos este pedido… sin leer el pedido` | T14, T12 |

Reglas del producto sin número de criterio, también cubiertas:

| Regla | Caso de uso y prueba | Tarea |
| --- | --- | --- |
| Edición concurrente del panel | `saveModifier`, `guardar con una versión vieja responde ModifierChanged` | T11 |
| Producto con asignación que pasó a inactiva o gestionada | `setProductModifiers` | T11 |
| Nombre repetido en un producto | `setProductModifiers`, `guardar un producto con dos modificadores del mismo nombre no guarda nada` | T11 |
| **Actualizar línea** | `mergeSaleLine` | T1, T10 |
| Líneas iguales entre rondas y su nota | `persist` (un `OrderItem` por ronda), `groupDisplayLines`; `una línea igual en una ronda posterior crea su propio OrderItem…`; `la línea agrupada lleva la nota de la línea enviada primero`; `dos rondas con la misma línea al mismo precio dan un solo ítem del comprobante` | T1, T4, T6, T8, T12 |
| Pagos anulados en dashboard, documento, reporte de ventas, SIRE, ticket y PDF | §5.18; `order-read-payments.test.ts`; `el desglose por medio y la lista de ventas del dashboard no muestran abonos anulados` | T0, T7 |
| Atomicidad de los caminos que mezclan repositorios | Regla de §11; `una falla después del stock, el documento y la outbox al saldar…`; `una falla al asignar modificadores al crear un producto…`; regresión del POS | T5, T6, T11 |
| Acceso por rol a Configuración · Modificadores, Pedidos por cobrar y el detalle | §8.3; `route-permissions.test.ts`, `settings-nav-items.test.tsx` | T14 |
| Anulación concurrente con un cobro | Regla de §11.9; `una anulación que no cambia paymentStatus igual escribe la fila del pedido` (T13); `una anulación que confirma mientras un cobro espera…` y `un cobro que confirma antes…` en `order-collection-void-concurrency.test.ts` (T12) | T13, T12 |
| Referencias repetidas en la API y `P2002` acotado | §5.13, §5.14; pruebas de `schemas.test.ts` e integración | T1, T2, T3 |
| Aritmética Decimal del cobro | `con abonos de 100.10 y 200.20 sobre 978.00 un pago de 677.70 salda el pedido` | T0, T6 |
| Reglas del catálogo del ERP fuera de la sincronización | `acepta opciones con un solo elemento y no aplica las reglas del catálogo del ERP` | T1, T2 |
| Precio del borrador con catálogo cambiado y nota larga al guardar | `updateTableDraft`; criterio 8 de T4 | T4 |
| Productos por peso y carga fallida del selector | — | T10 |
| Precuenta | — | T8 |
| Cuenta de la mesa | Dato y vista | T6 (dato), T9 (vista) |
| «Abono registrado», «Consultar estado del pago» y «Consultar estado del comprobante» | — | T6, T9 |
| «Consultar estado» de una anulación | — | T13, T12 |

### Verificación final

- Flujo completo con la integración configurada: sincronizar, crear, revisar, abonar, anular un abono, saldar con
  boleta, emitir un pedido de saldo cero y ver los comprobantes en el sandbox de FactPro.
- Ticket, precuenta y comanda en impresora real de 58 y 80 mm.
- Ronda con modificadores desde una tableta en servicio.
- Despliegue sin variables de integración: 503 y sin entrada de menú.
- Suite completa con `TZ=UTC`, `npm run lint` y `npm run build:dev`.

## 17. Pendientes y preguntas

No quedan preguntas abiertas. Las decisiones del founder están marcadas como tales en §2. La del saldo cero la resolvió la
definición de producto (**Emitir comprobante** sin pago). Los criterios 1–56 de la definición cerrada están mapeados en la
tabla de trazabilidad.

La memoria del repositorio (`happy-memory`) no está inicializada, así que las decisiones y convenciones de este diseño no
se registraron en ella; quedan en este documento y en el pull request.

### Preguntas decididas por la revisión

Las tomó la revisión de arquitectura (revisor de diseño, revisor de rendimiento o coordinador) en lugar del founder. Se
listan para que el founder las confirme en el pull request.

| Pregunta | Decisión | Quién | Razón | Alternativas descartadas |
| --- | --- | --- | --- | --- |
| ¿Cómo se abren las transacciones nuevas y qué pasa con el `create` del POS? | Una transacción interactiva explícita (`basePrisma().$transaction`) solo envuelve código que recibe su `tx`; el `create` del POS sigue en `withinTransaction` como hoy y `priceRetailOrder` corre antes (§11) | Revisor de diseño (r2, r3) y coordinador (eligió la opción más conservadora) | El callback del POS escribe cliente, stock, documento y outbox por `prisma()`: con un `tx` explícito quedarían fuera de la transacción | Pasar el POS a `tx` explícito tocando solo dos archivos (rompía la atomicidad); refactorizar todos sus repositorios ahora (fuera de alcance) |
| ¿Cómo se aplica la migración sin bloquear producción? | Solo T0, en la ola 1: un archivo aditivo con `SET LOCAL lock_timeout = '5s'` y las claves foráneas al final, un archivo de un solo `CREATE INDEX CONCURRENTLY` por índice, y la validación de la clave foránea aparte; medido en una copia de tamaño de producción (§7.2) | Revisor de rendimiento (r1–r3) | Prisma ejecuta cada archivo en una transacción implícita: construir índices junto al DDL bloquearía `Order`, `OrderItem` y `Payment` durante todo el despliegue | Una sola migración (bloqueo largo); `SET lock_timeout` de sesión (se filtraba a los índices concurrentes) |
| ¿Qué aislamiento usan el cobro y la anulación de abonos? | Cobro y emisión en `Serializable` como `payTable`, con índices, lecturas mínimas y tres intentos detectados con `isSerializationConflict`; anulación en `ReadCommitted` que escribe siempre la fila `Order` (§11.8, §11.9) | Revisores de rendimiento (r1) y diseño (r3, r4) | La numeración del documento depende de `Serializable`; sin la escritura incondicional del pedido, un cobro que esperaba el bloqueo saldaría sobre un saldo viejo | Todo en `ReadCommitted` (números de documento repetidos); anulación que escribe solo si cambia `paymentStatus` (saldo viejo) |
| ¿Quién puede anular un abono? | Nueva acción `payments:update` para ADMIN y CASHIER, única ampliación de permisos (§2) | Revisor de diseño (aceptada en r1) | El producto da la anulación a administrador y cajero, y ningún permiso actual la distingue de cobrar | Reusar `payments:create` (lo tendría el vendedor); `orders:update` (lo tienen roles que no deben anular) |
| ¿Cuánto mide el texto del ítem en FactPro? | 500 caracteres (`DOCUMENT_ITEM_TEXT_MAX`), cortado con «…» solo en FactPro; el ticket conserva el texto completo (§2, §5.16) | Revisor de diseño (aceptada en r1), sobre el criterio conservador del founder | Es el máximo de la descripción del ítem en UBL 2.1; valor inicial ajustable cuando FactPro confirme | Sin truncar (rechazo de FactPro); cortar también el ticket |
| ¿Qué fecha tiene la venta de un pedido cobrado en partes? | `Order.paidAt`, escrito por `settleOrder`; fecha de venta = `COALESCE(paidAt, regla actual)` (§5.11) | Revisor de diseño (aceptada en r1) | La venta cuenta al saldarse o emitirse; los históricos conservan su fecha | Primer pago (contaría el día del primer abono); fecha de creación |
| ¿Dónde va el cliente escrito en el comprobante? | En `Document.customerId`; `Order.customerId` no cambia; FactPro, impresión y PDF usan el del documento (§2) | Revisor de diseño (aceptada en r1) | El cobro no debe cambiar el cliente del pedido que envió la integración | Sobrescribir `Order.customerId` como hace `payTable` |
| ¿Pedidos por cobrar se actualiza solo? | No hay realtime: hora de carga, **Actualizar** y recarga al volver; cobrar y emitir releen en el servidor (§9.2) | Revisores de diseño y rendimiento (r1); la sobra del canal `orders` en T9 se quitó | Cada venta del POS recargaría la lista y su resumen en todos los clientes abiertos | Suscripción al canal `orders` |
| ¿Quién controla el acceso por rol a las rutas nuevas? | T14 (ola 3) es la única dueña de `src/proxy.ts`, `route-permissions.ts`, el menú de Configuración, el enlace del menú de usuario y las guardas `orders:read` del layout del índice de pedidos y de la página de detalle (§8.3) | Revisor de diseño (r3, r4) y coordinador (asignó las guardas a T14) | Sin entradas en el proxy el cajero no llega al catálogo y cocina nunca ve «No encontramos este pedido»; la excepción del detalle solo es segura si llega con sus guardas | Repartir el proxy entre T11 y T12 (colisión en la ola 4); la guarda del layout en T12 (dejaba una ventana entre olas) |
| ¿Cómo se suman líneas iguales de rondas distintas? | Cada ronda conserva su `OrderItem`; `groupDisplayLines` las agrupa al mostrar (§5.6) | Revisor de diseño (r1, r2) | `OrderRoundItem.orderItemId` es único, la cancelación y la reimpresión dependen de la línea de cada ronda | Escribir sobre el `OrderItem` anterior |
| ¿Dónde viven las pruebas cruzadas de cobro y anulación? | En T12 (ola 4), que depende de T6 y T13; T13 solo prueba la anulación | Revisor de diseño (r4) y coordinador | T13 corre en paralelo con T6 y no puede ejecutar el cobro real | Dejarlas en T13 (sin verificar) o con un cobro simulado |

### Pendientes con riesgo real

Se crean como tarea solo si el founder lo pide:

- La lista de cajas (`listCashShifts`) sigue sumando `Order.total` de los pedidos de cada caja: una caja con solo abonos
  muestra 0.00 ahí y su «Ingreso» real en el reporte.
- El descuento de stock de `settleOrder` sigue en línea, como en `payTable`; moverlo a las exportaciones de
  `stock-transfer` es un refactor aparte.
- Corregir en el OpenAPI el tipo de `precioUnitario` y el mínimo de `lineas[].cantidad` (deben llegar al caso de uso
  para responder `422 PRECIO_INVALIDO` y `422 CANTIDAD_INVALIDA`).
- El `create` del POS sigue en `withinTransaction`, que cambia el cliente de todo el proceso mientras corre, y numera
  documentos sin `Serializable`, así que puede repetir un número frente a un cobro de la misma serie. Ambos son previos;
  corregirlos exige pasar `tx` a los repositorios de cliente, stock, documento y outbox.
- Mientras corre una venta del POS, `withinTransaction` cambia `prisma()` para todo el proceso: una lectura fuera de
  transacción de otra petición en esa ventana puede usar el cliente de la venta. Los caminos nuevos abren sus
  transacciones con `basePrisma()` y `priceRetailOrder` corre antes del callback, pero el riesgo de las lecturas sigue
  hasta refactorizar el POS.
- La clave foránea `Payment.voidedById` no tiene índice: borrar un usuario revisa `Payment` entero. Los borrados de
  usuarios son raros.
- El límite real de FactPro para el texto del ítem está sin confirmar (500 es el valor inicial); se verifica en el
  sandbox (§14.3).
