# Modificadores de producto y API de integraciones

Borrador para revisión del founder. No hay código ni migraciones. Cubre dos usos con un solo modelo:
restaurante (el ERP suma el ajuste de cada opción) y clientes de API externos que fijan el precio
unitario (el ERP lo respeta). Todo lleva `companyId`.

## Contexto y principio

La app de confección de La Doce (repo aparte) comparte la base con el ERP y es el primer cliente
externo. **El ERP no sabe nada de ella**: para el ERP es un cliente de API más, identificado por un
token de servicio. Todo lo que este documento define (modelo, rutas, mensajes, UI) es genérico y lo
podría usar cualquier otra integración. Por eso se usan modificadores y no un tipo de pedido propio.

Un pedido creado por un cliente externo es una venta normal y **sigue el flujo que el ERP ya tiene**:
el cajero lo cobra en la caja abierta del día, desde el ERP, y el comprobante se emite con el flujo
normal. Lo que el cliente de API escribe se reduce a tres cosas: sincronizar modificadores, crear el
pedido con sus líneas y opciones, y reemplazar las líneas cuando hay una revisión nueva. Los pagos no
entran por la API: el cliente solo los lee, por sus propios medios de solo lectura (en el caso de la
app de confección, vistas `conf.v_*`).

Fuentes leídas: `docs/product-mvp-restaurante.md`, `docs/tech-validation-restaurante.md`,
`prisma/schema.prisma`, el código citado en cada sección y los documentos del lado de la app de
confección (`frontera-erp.md`, `precios-y-tallas.md`, `contrato-y-versionado.md`).

## 1. Resumen de la recomendación

| Tema | Recomendación | Razón en una línea |
| --- | --- | --- |
| Estructura | **Grupos reutilizables** asignados a productos (`ModifierGroup` + `ModifierOption` + `ProductModifierGroup`) | «Por producto» es el caso particular de un grupo asignado a un solo producto; lo contrario obliga a duplicar |
| Precio de la línea | `OrderItem.productPrice` sigue siendo el **precio unitario final** | Descuentos, rondas, cancelaciones y totales ya calculan con ese campo y no cambian |
| Copia en la venta | `OrderItemModifier` con nombre e importe congelados | Un cambio posterior en el catálogo no altera pedidos viejos |
| Identidad de la línea | `productId` + `modifiersKey` (huella de las opciones elegidas) | El mismo producto con otras opciones es otra línea |
| Origen de una fila | `managedByClientId` (cliente de API que la gestiona) + `externalRef` | El ERP no conoce a ningún cliente; solo sabe quién gestiona la fila |
| Edición de lo gestionado | **Bloquear en el servidor** a los usuarios; solo la edita su cliente de API | Evita sobrescrituras silenciosas |
| Rutas | API genérica `/api/integrations/v1` con tres escrituras, idempotentes por `referenciaExterna` | Un reintento nunca duplica |
| Cobro y comprobante | Flujo normal del ERP, no la API | Un pedido de API debe cobrarse y facturarse igual que uno del POS; el código de hoy no lo permite todavía (§7.4) |
| Unidad de la opción | Sin unidad: `quantity` entera, sin `unitType` | Las opciones no se pesan ni descuentan stock (§4) |

## 2. Por producto o grupos reutilizables

El founder cree que los modificadores deben ser por producto. Comparación:

| Criterio | Por producto | Grupos reutilizables |
| --- | --- | --- |
| Un cliente externo que vende todo con un solo producto | Equivalente | Equivalente: grupos «Talla» y «Adicionales» asignados a ese producto |
| Restaurante | «Punto de cocción» o «Extras» se vuelven a crear en cada plato (decenas de copias que se editan una a una) | Se crea una vez y se asigna a N platos; un cambio de precio se hace en un lugar |
| Sincronización de un cliente | Tendría que conocer cada producto y enviar una copia por producto | Se sincroniza el grupo una vez y se asigna a los productos que quiera |
| Modelo | Una tabla menos | Una tabla puente más (`ProductModifierGroup`), que los documentos del restaurante ya esbozan |
| Excepción de un plato | Natural | Se asignan solo los grupos que aplican; si una opción necesita otro precio, se crea otro grupo |

**Recomendación: grupos reutilizables.** Cubre el caso por producto sin pérdida y evita duplicación en
el restaurante. El costo es una tabla puente; la duplicación crece con el catálogo y la tabla no.
Alternativa rechazada: modificadores propios de cada producto (una fila por producto y opción).

Vocabulario: **grupo** = lo que los documentos del restaurante llaman `Modifier` («Talla», «Punto de
cocción»); **opción** = `ModifierOption` («Talla 10», «Término medio»).

## 3. Modelo de datos en `public`

Todo cambio es **aditivo**: tablas nuevas y columnas nuevas nulas o con valor por defecto. No se cambia
ninguna columna existente, para no romper a quien lee `public` por vistas.

### Cliente de API

```prisma
model ApiClient {
  id          String             @id @default(uuid())
  name        String                                 // se muestra en la UI: «Gestionado por <name>»
  tokenPrefix String
  tokenHash   String             @unique             // el token no se guarda, solo su hash
  scopes      String[]                               // modifiers:write, orders:write
  companies   ApiClientCompany[]
  active      Boolean            @default(true)
  createdAt   DateTime           @default(now())
  updatedAt   DateTime           @updatedAt
}

model ApiClientCompany {
  clientId  String
  companyId String
  client    ApiClient @relation(fields: [clientId], references: [id], onDelete: Cascade, onUpdate: Cascade)
  company   Company   @relation(fields: [companyId], references: [id], onDelete: Cascade, onUpdate: Cascade)

  @@id([clientId, companyId])
  @@index([companyId])
}
```

El patrón de credencial con prefijo y hash ya existe para los clientes de impresión
(`src/printing/clients/authenticate.ts`). Un cliente se desactiva (`active = false`), no se borra.

### Modificadores

```prisma
enum PriceSource {
  CATALOG   // el ERP calcula el precio desde el catálogo
  PROVIDED  // el cliente de API fijó el precio unitario
}

model ModifierGroup {
  id                String                 @id @default(uuid())
  companyId         String
  company           Company                @relation(fields: [companyId], references: [id], onDelete: Cascade, onUpdate: Cascade)
  name              String
  minSelect         Int                    @default(0)   // 0 = opcional, >= 1 = obligatorio
  maxSelect         Int?                                 // null = sin límite; 1 = elección única
  active            Boolean                @default(true)
  sortOrder         Int                    @default(0)
  managedByClientId String?                              // null = lo administra el ERP
  managedByClient   ApiClient?             @relation(fields: [managedByClientId], references: [id], onDelete: Restrict, onUpdate: Cascade)
  externalRef       String?                              // id del grupo en el cliente
  options           ModifierOption[]
  products          ProductModifierGroup[]
  createdAt         DateTime               @default(now())
  updatedAt         DateTime               @updatedAt

  @@unique([companyId, managedByClientId, externalRef])
  @@index([companyId, active])
}

model ModifierOption {
  id                String        @id @default(uuid())
  companyId         String
  groupId           String
  group             ModifierGroup @relation(fields: [groupId], references: [id], onDelete: Restrict, onUpdate: Cascade)
  name              String
  priceAdjustment   Decimal       @default(0) @db.Decimal(10, 2)   // puede ser negativo
  active            Boolean       @default(true)
  sortOrder         Int           @default(0)
  managedByClientId String?
  managedByClient   ApiClient?    @relation(fields: [managedByClientId], references: [id], onDelete: Restrict, onUpdate: Cascade)
  externalRef       String?
  createdAt         DateTime      @default(now())
  updatedAt         DateTime      @updatedAt

  @@unique([companyId, managedByClientId, externalRef])
  @@index([companyId, groupId, active])
}

model ProductModifierGroup {
  productId String
  groupId   String
  companyId String
  sortOrder Int           @default(0)
  product   Product       @relation(fields: [productId], references: [id], onDelete: Cascade, onUpdate: Cascade)
  group     ModifierGroup @relation(fields: [groupId], references: [id], onDelete: Cascade, onUpdate: Cascade)

  @@id([productId, groupId])
  @@index([groupId])
}

model OrderItemModifier {
  id                String    @id @default(uuid())
  companyId         String
  orderItemId       String
  orderItem         OrderItem @relation(fields: [orderItemId], references: [id], onDelete: Cascade, onUpdate: Cascade)
  groupId           String?                       // sin FK dura: el catálogo puede cambiar
  optionId          String?
  groupName         String                        // copia al momento de la venta
  optionName        String                        // copia al momento de la venta
  quantity          Int       @default(1)
  priceAdjustment   Decimal   @db.Decimal(10, 2)  // copia del importe por unidad de opción
  managedByClientId String?                       // copia del cliente de la opción
  externalRef       String?                       // copia de la referencia de la opción
  sortOrder         Int       @default(0)

  @@index([orderItemId])
  @@index([companyId, optionId])
}
```

### Columnas nuevas en modelos existentes

| Modelo | Columnas | Índice o unicidad |
| --- | --- | --- |
| `Product` | `modifierGroups ProductModifierGroup[]` | — |
| `OrderItem` | `modifiersKey String @default("")`, `basePrice Decimal?`, `priceSource PriceSource @default(CATALOG)`, `description String?`, `managedByClientId String?`, `externalRef String?`, `modifiers OrderItemModifier[]` | `@@unique([orderId, externalRef])` |
| `Order` | `managedByClientId String?`, `externalRef String?`, `clientRevisionRef String?`, `clientRevision Int?` | `@@unique([companyId, managedByClientId, externalRef])` |

Donde la tabla no tiene `companyId` (`OrderItem`) la unicidad es dentro de su pedido, que a
su vez es único por (`companyId`, cliente, `externalRef`); el resultado es el mismo alcance.

| Decisión | Razón |
| --- | --- |
| `managedByClientId` nulo = lo administra el ERP; sin enum de orígenes | El ERP no conoce a ningún cliente concreto: solo sabe qué cliente de API gestiona la fila |
| `externalRef` único por (`companyId`, cliente, `externalRef`) | Dos clientes pueden usar la misma referencia sin chocar; Postgres permite varias filas con `externalRef` nulo, así que lo creado en el ERP no choca |
| La referencia de la opción es única por cliente y empresa, no por grupo | Una línea del pedido referencia la opción sin tener que nombrar su grupo; el cliente envía referencias que no se repitan entre sus grupos |
| `minSelect`/`maxSelect` en lugar de `required` + `multiSelect` de los borradores del restaurante | Con dos enteros se expresan obligatorio, elección única, múltiple y «hasta 2» |
| `OrderItemModifier.groupId`/`optionId` sin clave foránea | La copia debe sobrevivir a cualquier cambio del catálogo, incluso a su borrado |
| `OrderItemModifier.quantity` | Dos bordados o doble queso son una opción con cantidad 2, no dos filas |
| `ModifierOption` y `ApiClient` con baja lógica (`active`), y `Restrict` en las claves | Se desactiva, no se borra |
| `ProductModifierGroup.companyId` redundante | Permite filtrar y validar la empresa sin unir tablas |
| `OrderItem.description` | Texto libre y congelado del cliente (p. ej. el tipo de prenda) que el comprobante muestra junto al producto (pregunta 3) |
| `clientRevisionRef`/`clientRevision` en `Order` | El cliente numera sus revisiones del pedido; el ERP solo las compara |

Índices: los de las tablas anteriores; todo acceso filtra por `companyId`. No se indexa `modifiersKey`:
la identidad se compara dentro de las líneas de un mismo pedido, que son pocas.

## 4. Cómo guarda cada línea los modificadores elegidos

Al vender, el servidor copia en `OrderItemModifier` (una fila por opción elegida): `groupName`,
`optionName`, `quantity`, `priceAdjustment` y las referencias. Nada del comprobante, del ticket ni de la
cocina lee el catálogo vivo para esto. Hoy el nombre del producto sí se lee vivo
(`src/order/db_repository.ts` arma `productName` desde `Product`); los modificadores no repiten ese
patrón. Corregirlo para el producto queda fuera de este contrato.

| Campo | `priceSource = CATALOG` (restaurante, POS, mesas) | `priceSource = PROVIDED` (cliente de API) |
| --- | --- | --- |
| `productPrice` | `basePrice` + Σ(`priceAdjustment` × `quantity`), calculado en el servidor | `precioUnitario` recibido, sin tocar |
| `basePrice` | Precio del producto al vender | `null` |
| `OrderItemModifier.priceAdjustment` | Importe que se sumó | Importe informativo enviado por el cliente; **no suma** |
| `netTotal`/`total` | `productPrice` × cantidad menos descuento, como hoy | `productPrice` × cantidad |

`productPrice` es el precio final porque `calculate-order-item-totals.ts`, la cancelación de ítems
(`src/order/rounds/db_repository.ts`, `netTotal = productPrice × cantidad restante`) y
`recalculate-order-totals.ts` ya multiplican ese campo; con él final, ninguno cambia. Alternativa
rechazada: `productPrice` base y total de ajustes aparte, que obliga a tocar cada cálculo.

### Unidad y otras convenciones del producto

| Convención del producto | Aplicación a modificadores | Razón |
| --- | --- | --- |
| `Product.unitType` (`UNIT` / `KG`); `OrderItem.unitType` se deriva del producto (`UNIT_TYPE_MAPPER`) | **La opción no tiene unidad.** Su `quantity` es un entero (veces que se elige) y `priceAdjustment` es el importe por vez | Las opciones no se pesan, no descuentan stock y no se venden sueltas; una opción por peso («queso, 50 g») se modela como una porción fija o como un producto |
| La unidad de la línea es la del producto | La API valida `cantidad` contra el producto: entera si es `UNIT`, decimal si es `KG` | Hoy `OrderItem.quantity` es decimal y la unidad sale del producto; los ejemplos de este documento usan productos por unidad |
| Unidad del comprobante electrónico (`NIU` en `document-lines.ts`) | Las opciones no generan línea tributaria propia, así que no necesitan unidad de medida SUNAT | Un ítem aparte descuadraría el comprobante (§8) |
| `companyId` en toda fila, `hidden` y baja lógica | `companyId` y `active` en grupo y opción (no `hidden`, que es del listado de productos del POS) | Se desactiva, no se borra |
| Importes decimales (`Decimal`, con `Decimal(10, 2)` donde ya hay precedente, como `Delivery.fee`) | `priceAdjustment` y copia con `Decimal(10, 2)` | Dos decimales, como el resto del dinero |
| `ProductType` (`SINGLE_PRODUCT`, `PACKAGE_PRODUCT`, `SERVICE_PRODUCT`, `DISH`) | Los grupos se pueden asignar a cualquier tipo; `DISH` sigue sin fusionar líneas | El restaurante usa `DISH`; un servicio no descuenta stock |

Si más adelante hace falta una opción con unidad propia (por ejemplo, una opción que consuma stock),
se evalúa como un producto agregado a la línea, no como una unidad en `ModifierOption`.

## 5. Identidad de la línea

Una línea es el par **producto + modificadores elegidos**.

`modifiersKey` = las opciones elegidas con su cantidad, ordenadas por `optionId`, como texto estable
(`optionId:cantidad|optionId:cantidad`); sin modificadores es `""`. Se calcula en un único helper en
`src/modifier/` que usan el cliente y el servidor.

Regla de fusión: se suma a una línea existente solo si `productId` y `modifiersKey` coinciden y, como
hoy, el tipo de producto lo permite. Los platos (`DISH`) ya nunca se fusionan (`isDishProduct` en
`table-actions-menu.tsx`, `DishProductType` en `order-form-provider.tsx` y `send-round.ts`); se
conserva.

### Lugares que hoy identifican por `productId` y hay que cambiar

| Lugar | Qué hace hoy | Cambio |
| --- | --- | --- |
| `src/new-order/order-form-provider.tsx` `addOrderItem` (L178) | `findIndex` por `productId` y **reemplaza** la línea | Buscar por `productId` + `modifiersKey` |
| Ídem `addProduct` (L204) | `find` por `productId`; si existe, `increaseQuantity` | Buscar por clave; si el producto tiene grupos, abrir el selector antes de agregar |
| Ídem `getOrderItemByProduct` (L471) | Devuelve la primera línea del producto | Devolver todas o sumar cantidades por producto para la insignia; el botón «+» actúa sobre una línea concreta |
| `src/new-order/store.ts` (L27, L32), `components/products-view/product-item.tsx` (L35), `products-searcher.tsx` (L342) | Consumen `getOrderItemByProduct` e `increaseQuantity(productId)` | Seguir el cambio de firma |
| `src/order/rounds/use-cases/send-round.ts` (L55–L84) | Valida productos y **suma** líneas del mismo `productId` | Agrupar por `productId` + `modifiersKey`; validar opciones y calcular precio en servidor |
| `src/order/rounds/types.ts` `RoundLineInput` y `src/table/schemas.ts` `AddRoundSchema` | Solo `productId`, `quantity`, `notes` | Añadir `modifiers: [{ optionId, quantity }]` |
| `src/order/rounds/db_repository.ts` `persist` (L475–L500) | Crea `OrderItem` y `OrderRoundItem` por línea | Crear también las filas `OrderItemModifier` y `modifiersKey` |
| `src/table/draft-repository.ts` (L161–L190) | Reconstruye el borrador desde `productId` y precio vivo | Incluir opciones en el borrador JSON y recalcular nombres e importes desde la base |
| `src/table/components/table-order-view.tsx` (L176–L180, L499) | Fusiona por `productId`; la insignia cuenta por producto | Fusionar por clave; la insignia suma todas las líneas del producto |
| `src/table/components/table-actions-menu.tsx` (L212–L215, L264) | Fusiona por `productId`; `getCartQuantity` por producto | Igual |
| `src/table/types.ts` (`RoundItem`, `TableOrderItem`, `TableDraftItem`) | Sin modificadores | Añadir la lista de opciones |
| `src/order/db_repository.ts` (`addOrderItem`, lectura L405–L490, `mapReceiptPrintOrderItem` L176) | Guarda y lee ítems sin hijos | Crear e incluir `modifiers` |
| `src/order/types.ts` `OrderItem` | Sin modificadores | Añadir `modifiers` y `modifiersKey` |

Revisados y **sin cambio**: `src/stock-transfer/*` (el stock es por producto; los modificadores no
descuentan stock en este alcance), `src/order/use-cases/update-stock.ts`, `src/dashboard/*` y
`top-products-chart.tsx` (agrupan por producto a propósito; ver riesgos), `src/product/*` y
`src/category/*` (`productId` como clave de catálogo, no de línea).

## 6. Regla de precio

El precio lo decide **quién llama y con qué credencial**, no un campo suelto:

| Origen de la venta | `priceSource` | Qué hace el ERP |
| --- | --- | --- |
| Usuario con sesión (POS, mesas, rondas) | `CATALOG` | Ignora cualquier importe del cliente. Lee `Product.price` y las opciones de la base, valida y suma `priceAdjustment × quantity` |
| Cliente de API con token de servicio y permiso `orders:write` | `PROVIDED` | Respeta `precioUnitario`. No suma ajustes ni recalcula nada |

| Regla | Razón |
| --- | --- |
| `PROVIDED` solo se acepta con token de servicio; ninguna acción de sesión acepta un precio | Un cajero no debe fijar precios; hoy mesas y rondas ya releen el precio de la base y se conserva |
| En `CATALOG` se valida que cada opción esté activa, pertenezca a un grupo asignado al producto y cumpla `minSelect`/`maxSelect` | La venta no debe llevar opciones que el producto no ofrece |
| En `PROVIDED` se valida que la opción exista en la empresa y sea del mismo cliente; no se validan asignación ni mínimos | Esas reglas son del cliente; el ERP no sabe cuál rompe un cambio |
| En `PROVIDED`, una opción inactiva se acepta solo si esa línea ya la tenía (misma `externalRef` de línea) | Una revisión que no toca esa línea no debe fallar porque la opción se desactivó después |
| En `PROVIDED`, `precioUnitario` es ≥ 0 con dos decimales y el `total` recibido iguala Σ(`cantidad` × `precioUnitario`) | El ERP no recalcula, pero detecta un total que no cuadra con sus líneas |
| El descuento por línea no se usa en pedidos `PROVIDED` (`discountAmount = 0`) | Todo ajuste comercial ya viene en el precio |
| La UI muestra el importe de las opciones solo si `priceSource = CATALOG` | En `PROVIDED` no suman al precio y mostrarlos confundiría |

## 7. API de integraciones

Rutas bajo `/api/integrations/v1/...` con `Authorization: Bearer <token>`. El token pertenece a un
`ApiClient`, que tiene empresas permitidas y permisos. Los nombres de ruta y campo son la propuesta
inicial; los fija el ERP. Los importes viajan como texto decimal con dos decimales.

| Permiso | Habilita |
| --- | --- |
| `modifiers:write` | Sincronizar modificadores (7.1) |
| `orders:write` | Crear pedido y reemplazar sus líneas (7.2, 7.3); `PROVIDED` |

Reglas comunes:

| Regla | Razón |
| --- | --- |
| Toda ruta exige el permiso, que `companyId` esté en las empresas del cliente y que el cliente esté activo | Aislamiento por empresa y por permiso |
| Solo se crean, leen y actualizan filas con el `managedByClientId` del propio token | Un cliente no toca lo de otro ni lo creado en el ERP |
| El producto se referencia por `id` o por `sku`; el SKU no es único en el esquema, así que un SKU repetido responde `422 SKU_AMBIGUO` | No se adivina entre productos |
| Un producto oculto del POS (`hidden`) se puede referenciar | `hidden` solo afecta al listado del POS |
| `cantidad` respeta la unidad del producto: entera si es `UNIT`, decimal si es `KG`; si no, `422 CANTIDAD_INVALIDA` | La unidad sale del producto, como hoy |
| La API solo escribe: modificadores, pedido y líneas. No hay rutas de pago ni de comprobante (§7.4) | El cobro y la facturación son del ERP |

Ejemplos: usan como cliente concreto una app de confección de prendas, cuyos importes los calcula ella.

Formato de error común:

```json
{ "error": { "codigo": "OPCION_DESCONOCIDA", "mensaje": "Texto para mostrar", "detalle": [{ "campo": "lineas[1].modificadores[0].opcionReferencia", "valor": "adic-77" }] } }
```

| HTTP | Cuándo | `codigo` de ejemplo |
| --- | --- | --- |
| 400 | JSON mal formado o campo faltante o con formato inválido | `SOLICITUD_INVALIDA` |
| 401 | Token ausente, inválido, revocado o de un cliente inactivo | `NO_AUTENTICADO` |
| 403 | Empresa fuera de las permitidas o permiso faltante | `EMPRESA_NO_PERMITIDA`, `PERMISO_INSUFICIENTE` |
| 404 | Pedido, cliente, vendedor o producto inexistente en esa empresa | `NO_ENCONTRADO` |
| 409 | Conflicto de estado | `REVISION_OBSOLETA`, `PEDIDO_CON_COMPROBANTE` |
| 422 | Regla de negocio incumplida | `OPCION_DESCONOCIDA`, `TOTAL_NO_COINCIDE`, `PRECIO_INVALIDO`, `SKU_AMBIGUO`, `CANTIDAD_INVALIDA` |
| 5xx | Fallo del ERP; el resultado es dudoso | `ERROR_INTERNO` |

Un 5xx o un corte de red deja el resultado como dudoso: el cliente repite con la **misma**
`referenciaExterna`, y es seguro porque todas las rutas son idempotentes.

### 7.1 Sincronizar un modificador (crear, actualizar, desactivar)

`PUT /api/integrations/v1/modifiers/{referenciaExterna}`: crea el grupo si la referencia no existe para
ese cliente y empresa, y lo reemplaza por el estado enviado si existe. El cuerpo es el **estado
completo**, así un reintento o dos sincronizaciones seguidas dan el mismo resultado.

Ejemplo: `PUT /api/integrations/v1/modifiers/grp-adicionales`

```json
{
  "companyId": "9f1c0c7e-0000-0000-0000-000000000001",
  "nombre": "Adicionales",
  "minimo": 0,
  "maximo": null,
  "activo": true,
  "orden": 2,
  "productos": [{ "id": "5b2e0c11-0000-0000-0000-00000000aaaa" }],
  "opciones": [
    { "referenciaExterna": "adic-12", "nombre": "Manga larga", "ajuste": "10.00", "activo": true, "orden": 1 },
    { "referenciaExterna": "adic-13", "nombre": "Bordado", "ajuste": "6.00", "activo": true, "orden": 2 },
    { "referenciaExterna": "adic-14", "nombre": "Cuello especial", "ajuste": "4.00", "activo": false, "orden": 3 }
  ]
}
```

Respuesta `201` si se creó, `200` si ya existía:

```json
{
  "id": "c7d4f0aa-0000-0000-0000-00000000bbbb",
  "referenciaExterna": "grp-adicionales",
  "creado": false,
  "activo": true,
  "opciones": [
    { "id": "d1", "referenciaExterna": "adic-12", "activo": true },
    { "id": "d2", "referenciaExterna": "adic-13", "activo": true },
    { "id": "d3", "referenciaExterna": "adic-14", "activo": false }
  ]
}
```

| Regla | Razón |
| --- | --- |
| `PUT` por referencia de grupo; `companyId` va en el cuerpo | La referencia es única por (empresa, cliente) |
| Opción ausente del cuerpo: se desactiva, no se borra | El cuerpo es el estado completo y el catálogo nunca pierde lo que una venta usó |
| `activo: false` en el grupo lo desactiva; no hay `DELETE` | Desactivar, no borrar |
| `productos` reemplaza las asignaciones **de ese grupo** | Las asignaciones de un grupo gestionado las manda su cliente |
| La misma petición dos veces responde `200` con el mismo contenido | Idempotencia por `referenciaExterna` |
| Una referencia de opción repetida en otro grupo del mismo cliente: `400` | La referencia de opción es única por cliente y empresa |
| Un producto de otra empresa o inexistente: `404` | Aislamiento por empresa |
| `ajuste` con más de dos decimales o no numérico: `400` | Evita redondeos silenciosos |

En pedidos `PROVIDED` el ajuste es informativo (§6); se sincroniza igual para que el detalle del
comprobante use el mismo nombre y porque el modelo es uno solo.

### 7.2 Crear un pedido

`POST /api/integrations/v1/orders`. Crea una venta normal (`orderType = RETAIL`, `status = PENDING`,
`paymentStatus = PENDING`) con `managedByClientId` del token y `priceSource = PROVIDED` en sus líneas.

```json
{
  "companyId": "9f1c0c7e-0000-0000-0000-000000000001",
  "referenciaExterna": "pedido-0042",
  "clienteId": "a3c1…",
  "vendedorId": "u-17",
  "total": "978.00",
  "lineas": [
    {
      "referenciaExterna": "det-1",
      "producto": { "id": "5b2e0c11-0000-0000-0000-00000000aaaa" },
      "descripcion": "Camiseta sublimado Dry",
      "cantidad": 6,
      "precioUnitario": "33.00",
      "modificadores": [
        { "opcionReferencia": "talla-10", "cantidad": 1 },
        { "opcionReferencia": "adic-12", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "det-2",
      "producto": { "id": "5b2e0c11-0000-0000-0000-00000000aaaa" },
      "descripcion": "Camiseta sublimado Dry",
      "cantidad": 16,
      "precioUnitario": "38.00",
      "modificadores": [
        { "opcionReferencia": "talla-m", "cantidad": 1 },
        { "opcionReferencia": "adic-12", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "det-3",
      "producto": { "id": "5b2e0c11-0000-0000-0000-00000000aaaa" },
      "descripcion": "Camiseta sublimado Dry",
      "cantidad": 4,
      "precioUnitario": "43.00",
      "modificadores": [
        { "opcionReferencia": "talla-xl", "cantidad": 1 },
        { "opcionReferencia": "adic-12", "cantidad": 1 }
      ]
    }
  ]
}
```

Comprobación del total: 6 × 33.00 + 16 × 38.00 + 4 × 43.00 = 198.00 + 608.00 + 172.00 = 978.00.

Respuesta `201` (se muestra una línea; las otras tienen el mismo formato):

```json
{
  "id": "e91b…",
  "referenciaExterna": "pedido-0042",
  "reutilizado": false,
  "total": "978.00",
  "estado": "PENDING",
  "estadoPago": "PENDING",
  "lineas": [
    {
      "id": "l-1",
      "referenciaExterna": "det-1",
      "cantidad": 6,
      "precioUnitario": "33.00",
      "subtotal": "198.00",
      "modificadores": [
        { "opcionReferencia": "talla-10", "grupo": "Talla", "nombre": "Talla 10", "cantidad": 1, "ajuste": "-5.00" },
        { "opcionReferencia": "adic-12", "grupo": "Adicionales", "nombre": "Manga larga", "cantidad": 1, "ajuste": "10.00" }
      ]
    }
  ]
}
```

| Regla | Razón |
| --- | --- |
| Idempotencia: si ya existe un pedido de ese cliente con esa `referenciaExterna`, responde `200` con `reutilizado: true` y el pedido actual, sin crear nada ni comparar el cuerpo | Un reintento devuelve lo ya creado; los cambios van por 7.3 |
| Cada línea guarda su `referenciaExterna` (única por pedido) | Permite que 7.3 actualice una línea concreta |
| Si alguna `opcionReferencia` no existe para ese cliente: `422 OPCION_DESCONOCIDA` con todas las faltantes; no se crea nada | El pedido nunca referencia una opción inexistente; el cliente sincroniza primero y reintenta |
| `total` distinto de Σ(`cantidad` × `precioUnitario`): `422 TOTAL_NO_COINCIDE` | Detecta un cálculo roto del cliente sin recalcularlo |
| Una sola transacción: pedido, líneas y copias de modificadores | Nunca queda un pedido a medias |
| El pedido nace sin caja, sin pagos, sin comprobante y sin movimientos de stock (`cashShiftId` nulo, que el esquema ya permite) | Todo eso lo produce el cobro en caja, con el flujo del ERP (§7.4) |
| Cliente y vendedor deben ser de la misma empresa: si no, `404` | Aislamiento por empresa |

### 7.3 Actualizar las líneas de un pedido (nueva revisión)

`PUT /api/integrations/v1/orders/{referenciaExterna}/lines`. Reemplaza las líneas y el total por las de
la revisión que envía el cliente. Solo opera sobre pedidos creados por el mismo cliente de API.

```json
{
  "companyId": "9f1c0c7e-0000-0000-0000-000000000001",
  "revisionReferencia": "rev-0042-2",
  "revisionNumero": 2,
  "total": "1021.00",
  "lineas": [
    { "referenciaExterna": "det-1", "producto": { "id": "5b2e0c11-0000-0000-0000-00000000aaaa" }, "descripcion": "Camiseta sublimado Dry", "cantidad": 6, "precioUnitario": "33.00",
      "modificadores": [{ "opcionReferencia": "talla-10", "cantidad": 1 }, { "opcionReferencia": "adic-12", "cantidad": 1 }] },
    { "referenciaExterna": "det-2", "producto": { "id": "5b2e0c11-0000-0000-0000-00000000aaaa" }, "descripcion": "Camiseta sublimado Dry", "cantidad": 16, "precioUnitario": "38.00",
      "modificadores": [{ "opcionReferencia": "talla-m", "cantidad": 1 }, { "opcionReferencia": "adic-12", "cantidad": 1 }] },
    { "referenciaExterna": "det-3", "producto": { "id": "5b2e0c11-0000-0000-0000-00000000aaaa" }, "descripcion": "Camiseta sublimado Dry", "cantidad": 5, "precioUnitario": "43.00",
      "modificadores": [{ "opcionReferencia": "talla-xl", "cantidad": 1 }, { "opcionReferencia": "adic-12", "cantidad": 1 }] }
  ]
}
```

Comprobación del total: 6 × 33.00 + 16 × 38.00 + 5 × 43.00 = 198.00 + 608.00 + 215.00 = 1021.00
(respecto de 7.2, la línea `det-3` pasó de 4 a 5 unidades).

Respuesta `200`: el pedido completo con el formato de 7.2 más `"revisionAplicada": 2`.

| Regla | Razón |
| --- | --- |
| Las líneas se emparejan por su `referenciaExterna`: se actualizan las que existen, se crean las nuevas y se eliminan las ausentes | El cuerpo es el estado completo de la revisión |
| Misma `revisionReferencia` y `revisionNumero` que la aplicada: `200` con el estado actual | Idempotencia por referencia de revisión |
| `revisionNumero` menor al aplicado: `409 REVISION_OBSOLETA` | Una petición vieja no debe pisar una revisión más nueva si llega tarde |
| Pedido con comprobante emitido: `409 PEDIDO_CON_COMPROBANTE` | Un comprobante emitido no se cambia por líneas; se resuelve con el flujo de anulación del ERP (pregunta 5) |
| Misma transacción, con el pedido bloqueado, que recalcula `Order.total` con `recalculateOrderTotals` y verifica que cuadre con el `total` enviado (`422 TOTAL_NO_COINCIDE` si no) | Es el único punto que recalcula totales |
| Solo pedidos creados por el mismo cliente de API; cualquier otro: `404` | Un cliente no toca lo creado por otro ni por el ERP |
| Con abonos ya cobrados la revisión se acepta y el saldo pasa a ser el nuevo total menos lo pagado; el cliente lee el estado de pago por sus vistas | El cobro es del ERP; si el total baja de lo pagado, el sobrante lo resuelve el flujo del ERP (pregunta 6) |

### 7.4 Cobro y comprobante: flujo normal del ERP, no la API

La API **no** registra pagos ni emite comprobantes, y no hay rutas para eso. El cajero cobra el pedido en
la caja abierta del día desde el ERP (adelanto, abonos y saldo como pagos parciales) y el comprobante se
emite con el flujo normal. El cliente de API solo lee los pagos y el estado de pago por sus medios de
solo lectura. Razón: un pedido creado por API debe poder cobrarse y facturarse **exactamente** como uno
creado en el POS, con un solo flujo que mantener.

Lo que el pedido de API tiene al nacer: `status = PENDING`, `paymentStatus = PENDING`, sin `cashShiftId`,
sin pagos, sin documentos, sin `TableSession` y sin movimientos de stock.

#### Verificado en el código: lo que impide cobrarlo y facturarlo hoy

| # | Hallazgo | Dónde | Efecto en un pedido creado por API |
| --- | --- | --- | --- |
| 1 | Cobrar un pedido **ya creado** solo existe como `payTable`, que exige una `TableSession` (mesa, para llevar o delivery). El POS retail crea y cobra en un solo paso | `src/table/payment-repository.ts`, `create` en `src/order/actions.ts` | **No se puede cobrar**: no tiene sesión y ninguna pantalla lo lista |
| 2 | El cobro es único y por el total: `validatePayments` exige que la suma sea igual al total, `payTable` rechaza si ya hay pagos o documentos («Esta cuenta ya no admite pagos») y la pantalla cobra «siempre la cuenta completa» | `src/order/use-cases/split-payments.ts`, `src/table/payment-repository.ts`, `docs/cobro-de-mesas.md` | **No existen adelanto, abonos ni saldo**: el flujo de hoy no cobra en partes |
| 3 | `OrderPaymentStatus` solo tiene `PENDING` y `PAID` | `prisma/schema.prisma` | No hay estado «parcial» |
| 4 | El comprobante se crea en la misma transacción que el pago y, si falla, el pago no se registra. No hay emisión sobre un pedido ya cobrado | `src/table/payment-repository.ts`, `buildAndPersistDocument` | Un abono no puede emitir comprobante; se emite con el pago que salda |
| 5 | Los totales del turno de caja solo suman pagos de pedidos `PAID` y no cancelados (`validOrderIds`) | `src/cash-shift/db_repository.ts` (`prismaCashShiftToCashShift`, `sumPaymentsAmount`) | Un abono sobre un pedido pendiente **no entra al cierre de caja** aunque el dinero esté en la caja |
| 6 | Una venta cuenta cuando está `PAID` (o `COMPLETED`) y su fecha es la del cobro | `src/order/use-cases/sales-order-status-filter.ts`, `src/dashboard/db_repository.ts` | Un pedido con abonos no aparece en ventas ni en el dashboard hasta saldarse |
| 7 | `payTable` sobrescribe `sellerId` con el cajero y `customerId` con el del comprobante | `src/table/payment-repository.ts` | Se pierde el vendedor y el cliente que envió el cliente de API, salvo que el cobro los prellene |
| 8 | `payTable` descuenta stock al cobrar; solo los productos `SINGLE_PRODUCT` y `PACKAGE_PRODUCT` son «stockeables» | `generate-order-stock-transfer.ts`, `isStockableProduct` | El producto vendido por la API debe ser de tipo servicio; si fuera un producto simple con stock, el cobro podría fallar con «Stock insuficiente» |
| 9 | Ninguna pantalla lista pedidos pendientes sin sesión: Mesas, Para llevar y Delivery listan sesiones, y `sales_reports` lista pagados y cancelados | `src/table/db_repository.ts`, `src/order/use-cases/sales-order-status-filter.ts` | El cajero no tiene dónde encontrar el pedido para cobrarlo |
| 10 | `Order.cashShiftId` es una sola caja; `Payment.cashShiftId` es por pago. `payTable` toma la caja abierta de la empresa (`sharedCashShift`) | `prisma/schema.prisma`, `src/table/payment-repository.ts` | Con abonos en días distintos, las cajas de cada pago no coinciden con la del pedido |

Que el pedido nazca sin caja **no** es un impedimento: `Order.cashShiftId` es opcional y el cobro la asigna.

#### Lo que hay que construir en el ERP (no en la API)

| Pieza | Qué hace |
| --- | --- |
| Cobro de un pedido existente sin sesión | Generaliza `payTable`: bloqueo de fila, total esperado, caja abierta, mismos medios de pago (efectivo, tarjeta, billetera, combinado) |
| Pagos parciales | Un pago de monto positivo y no mayor al saldo; saldo = total − Σ pagos; `validatePayments` deja de exigir la igualdad con el total en este flujo |
| Estado de pago parcial | Un valor nuevo (`PARTIAL`) en `OrderPaymentStatus`, o derivarlo de «pendiente con pagos». Recomiendo el valor nuevo; hay que revisar todo lo que compara `paymentStatus` (los archivos de la lista de riesgos) |
| Comprobante | Se emite con el pago que lleva el saldo a cero, en la misma transacción, como hoy; boleta o factura y cliente se eligen ahí |
| Caja y reportes | El cierre de caja suma los pagos de pedidos con abonos; las ventas siguen contándose al saldarse (pregunta 13) |
| Pantalla de pedidos por cobrar | Lista pedidos pendientes o parciales sin sesión, con su saldo; el cajero elige uno y cobra |
| Prellenado | El cobro conserva vendedor y cliente del pedido y solo los cambia si el cajero lo decide |

## 8. Cómo se ven en el comprobante y en la UI del ERP

### Comprobante, ticket y PDF

`src/document/document-lines.ts` es la proyección única para FactPro, PDF, ticket y térmica
(`src/printing/receipt-builder.ts`, `src/document/factpro/gateway.ts`). Se amplía `DocumentLine` con
`description` y `modifiers`, y todos los destinos leen de ahí.

| Destino | Cómo se ve |
| --- | --- |
| Línea del comprobante electrónico (FactPro) | Un solo ítem por línea: nombre del producto + `description` + opciones, con cantidad y precio unitario final. Ejemplo: «Servicio de confección · Camiseta sublimado Dry · Talla 10 · Manga larga» |
| Ticket y PDF | El mismo texto, con las opciones en sublíneas indentadas («+ Manga larga», «+ Bordado ×2») |
| Importe de la opción | Solo con `priceSource = CATALOG` y distinto de cero («+ Extra queso S/ 2.00») |
| Comanda de cocina | Opciones bajo el nombre del plato, tomadas de `OrderItemModifier` mediante `OrderRoundItem.orderItemId` (ya único); no hace falta otra copia |
| Totales | No cambian: salen del precio unitario final de cada línea |

Los modificadores no generan ítems tributarios propios: un ítem aparte con precio cero o parcial
descuadraría el comprobante.

### UI

| Pantalla | Cambio |
| --- | --- |
| Ficha de producto | Sección «Modificadores»: asignar y ordenar los grupos activos (según `docs/design/product-drawer.md` y `DESIGN.md`) |
| Catálogo de grupos (nueva, en configuración) | Crear y editar grupos y opciones del ERP; los gestionados por un cliente de API se listan con la insignia «Gestionado por <nombre del cliente>» |
| Selector al agregar un producto (POS, mesas, rondas) | Si el producto tiene grupos activos, un selector antes de agregar; sin grupos, el comportamiento actual |
| Carrito, borrador de mesa y detalle de pedido | Cada línea muestra sus opciones; el botón «+» actúa sobre esa línea |

### Bloquear la edición de lo gestionado por un cliente de API

**Recomendación: bloquearla en el servidor** (decidido por el founder). Razón: pedir que no se edite
deja una sobrescritura silenciosa en la siguiente sincronización; bloquear cuesta poco porque
`managedByClientId` ya marca la fila.

| Qué | Regla |
| --- | --- |
| Grupos y opciones con `managedByClientId` no nulo | Campos deshabilitados; las acciones de servidor rechazan con «Lo administra una integración externa (<nombre del cliente>)» |
| Asignar o quitar un grupo gestionado de un producto desde el ERP | Bloqueado: las asignaciones las manda el cliente |
| Dónde se aplica | En la acción de servidor y en el repositorio, no solo en el formulario; la UI solo lo refleja |
| Pedidos y líneas gestionados por un cliente | Los usuarios no editan sus productos ni precios; sí pueden cobrarlos con los flujos normales; la cancelación está en la pregunta 4 |
| Un producto que solo vende un cliente | El administrador puede ocultarlo del POS con `hidden`, que ya existe |

## 9. Impacto

### Migración

- Una migración Prisma aditiva: 6 tablas nuevas (`ApiClient`, `ApiClientCompany`, `ModifierGroup`,
  `ModifierOption`, `ProductModifierGroup`, `OrderItemModifier`), un enum `PriceSource` y columnas
  nuevas en `OrderItem` y `Order`. El estado de pago parcial (§7.4) añade un valor al enum
  `OrderPaymentStatus`.
- Sin reescritura de datos ni bloqueos largos: todas las columnas son nulas o con valor por defecto.
- Se informa en el PR, porque `npm run build` aplica migraciones (`AGENTS.md`).
- Quien lea `public` por vistas (por ejemplo la app de confección, con `conf.v_*`) no se ve afectado
  mientras no se cambien columnas existentes; conviene avisarle antes del despliegue.

### Datos existentes

| Dato | Efecto |
| --- | --- |
| `OrderItem` existentes | `modifiersKey = ""`, `priceSource = CATALOG`, sin filas de `OrderItemModifier`; se ven igual que hoy |
| Productos existentes | Sin grupos asignados; la venta no cambia hasta que se asigne uno |
| Borradores de mesa abiertos (`TableSession.draft`) | Elementos sin `modifiers` se leen como lista vacía |
| Comprobantes ya emitidos | No se tocan |

### Código afectado

Lo de §5, más:

- Nuevo módulo `src/modifier/` (esquemas Zod, repositorio, casos de uso de catálogo, helper de
  `modifiersKey`) y un módulo de clientes de API (autenticación por token, permisos y empresas).
- Rutas nuevas bajo `src/app/api/integrations/v1/`, cuyos casos de uso comparten validación con las
  acciones de sesión.
- Alta de clientes de API y emisión de su token (pregunta 9).
- Cobro de pedidos sin sesión, pagos parciales y pantalla de pedidos por cobrar (§7.4), con cambios en
  `src/table/payment-repository.ts`, `src/order/use-cases/split-payments.ts`,
  `src/cash-shift/db_repository.ts` y todo lo que compara `paymentStatus` (`src/order/db_repository.ts`,
  `src/order/rounds/db_repository.ts`, `src/table/db_repository.ts`, `src/delivery/db_repository.ts`,
  `src/dashboard/db_repository.ts`, `src/document/db_repository.ts`, `src/order/use-cases/sales-order-status-filter.ts`).
- `src/document/document-lines.ts`, `src/printing/receipt-builder.ts` y
  `src/document/factpro/gateway.ts` (§8).
- `src/order/actions.ts` (`create`): validar y calcular precio de opciones en servidor para `CATALOG`.

### Pruebas (títulos)

Dinero y autorización primero, en `src/modifier/__TEST__/` y `src/order/__TEST__/`:

- suma el ajuste de las opciones al precio unitario en `CATALOG`
- ignora el precio enviado por una sesión de usuario
- respeta `precioUnitario` y no suma ajustes en `PROVIDED`
- rechaza `PROVIDED` sin token de servicio
- rechaza opciones de grupos no asignados, inactivas o fuera de `minSelect`/`maxSelect` en `CATALOG`
- no fusiona el mismo producto con modificadores distintos, en carrito, mesa y rondas
- fusiona el mismo producto con las mismas opciones en distinto orden
- conserva el nombre y el importe de las opciones aunque el catálogo cambie
- cancelar parte de una línea con modificadores recalcula con el precio final
- sincronizar dos veces el mismo modificador no duplica ni cambia nada
- una opción ausente del cuerpo se desactiva y no se borra
- un token sin permiso o con una empresa no permitida responde 403
- un cliente no ve ni actualiza lo gestionado por otro cliente ni lo creado en el ERP
- dos clientes pueden usar la misma `referenciaExterna` sin chocar
- crear dos veces el mismo pedido devuelve el original; revisión vieja responde 409
- una actualización de líneas con total que no cuadra no cambia nada
- rechaza una cantidad decimal en un producto por unidad y acepta decimales en uno por peso
- un pedido creado por la API se cobra en caja y emite comprobante igual que uno del POS
- un abono deja el pedido en pago parcial y no emite comprobante
- el pago que salda emite el comprobante en la misma transacción
- un abono entra en el cierre de caja del turno en que se cobró
- no permite cobrar más que el saldo ni cobrar dos veces el mismo saldo
- el cobro conserva el vendedor y el cliente del pedido
- un grupo gestionado por un cliente no se edita desde acciones de sesión

### Riesgos

| Riesgo | Mitigación |
| --- | --- |
| Quedan lugares que fusionan por `productId` y suman líneas distintas | La lista de §5 sale de buscar `productId` y `quantity +`; la prueba de no fusión cubre carrito, mesa y rondas; revisar en el PR |
| `productPrice` pasa a significar «precio final con opciones» | Documentarlo en `docs/` al promover el borrador; es la razón de que los cálculos no cambien |
| El nombre del producto en comprobantes se lee vivo, no copiado | Fuera de este alcance; los modificadores sí se copian. Conviene abrirlo como tarea aparte |
| Reportes por producto (`src/dashboard`) pierden detalle si un cliente vende todo con un solo producto | Aceptable al inicio; si hace falta, reportar por `OrderItemModifier` o `description` |
| Sobrescritura por edición manual | Bloqueo en servidor (§8) |
| Un pedido llega antes que su modificador | `422 OPCION_DESCONOCIDA`; el cliente sincroniza primero |
| Límite de longitud de la descripción en FactPro | Verificar con el proveedor antes de cerrar el formato de §8 |
| El flujo de cobro de hoy no cobra en partes ni sin sesión | Es trabajo del ERP y hay que hacerlo antes de que un cliente de API venda de verdad (§7.4); sin él, los pedidos de API no se pueden cobrar |
| El abono no entra en el cierre de caja ni en reportes mientras el pedido no esté `PAID` | Cambio explícito en caja y reportes (§7.4, pregunta 13) |
| Pedidos de API pendientes durante semanas contaminan listados de pendientes | Pantalla propia de pedidos por cobrar; no reutilizar la sesión de Para llevar |
| Un token filtrado escribe en las empresas del cliente | Token con hash, empresas y permisos acotados, desactivación inmediata del cliente |
| `Order.companyId` es nulo en datos antiguos | Las rutas nuevas la exigen y filtran por ella; no se corrigen los datos antiguos aquí |

## 10. Preguntas abiertas para el founder

1. **SKU del producto.** El producto lo crea el administrador y el cliente lo referencia por `id` o por
   `sku`, pero el SKU no es único en el esquema. ¿La API acepta solo `id`, o se hace único el SKU por
   empresa para poder usarlo?
2. **Referencias de grupo y de opción.** El grupo y cada opción llevan su propia `referenciaExterna`
   (necesario para que cada opción sea idempotente por sí sola). El founder habló de una sola
   referencia, la del modificador. ¿Se acepta que el cliente envíe una por grupo y otra por opción?
3. **Descripción de la línea.** Una línea puede llevar un texto libre congelado (`description`, mi
   propuesta) para datos que no son opciones, como el tipo de prenda. ¿Se acepta, o esos datos deben ir
   como opciones de otro grupo? Sin una de las dos, el comprobante muestra solo el nombre del producto.
4. **Cancelar un pedido gestionado por un cliente.** ¿Un usuario del ERP puede cancelarlo con el flujo
   normal, o solo lo cancela su cliente de API? Y cuando se desactiva un cliente de API, ¿lo que gestiona
   queda bloqueado para siempre o el administrador puede «tomar control» (quitar `managedByClientId`)?
5. **Revisión sobre un pedido con abonos.** Si el cliente envía una revisión cuando ya hay abonos, ¿se
   acepta (propuesto) y cambia el saldo? Si ya hay comprobante, ¿se rechaza (propuesto), se anula y
   reemite, o se emite una nota? Y si una revisión quita una línea, ¿se borra del ERP (propuesto; el
   historial vive en el cliente) o se conserva marcada?
6. **Total menor a lo pagado.** Si una revisión deja el total por debajo de lo ya cobrado, ¿cómo lo
   resuelve el cajero: devolución, saldo a favor o nota?
7. **Alcance del restaurante.** ¿Este trabajo entrega también el selector de modificadores del
   restaurante (POS, mesas, comandas) o solo el modelo y la API, dejando esa UI para después? El modelo
   es el mismo; cambia cuánta UI entra primero. *Sigue esperando al founder.*
8. **Texto en el comprobante electrónico.** ¿Se acepta que las opciones vayan dentro de la descripción
   del ítem (sin ítems propios)? Hay que confirmar el límite de longitud de FactPro.
9. **Alta de clientes de API.** ¿Quién crea un cliente y su token: una pantalla de administración del
   ERP, o un procedimiento interno de Kogoz? ¿Un cliente puede pertenecer a varias empresas (mi
   propuesta) o se crea uno por empresa?
10. **Cobro en partes: ¿se construye?** El founder indicó cobrar con el flujo existente, pero hoy ese
    flujo no cobra en partes ni sin sesión (§7.4, hallazgos 1 a 3). ¿Se acepta construir el cobro
    parcial de pedidos sin sesión como parte de este trabajo (propuesto), o se hace antes como tarea
    propia? Sin él, un pedido creado por la API no se puede cobrar.
11. **Dónde cobra el cajero.** ¿Una pantalla nueva de «Pedidos por cobrar» (propuesto) o reutilizar la
    sección Para llevar de Mesas? Los pedidos de API pueden quedar pendientes semanas y Para llevar es
    para pedidos del día.
12. **Cuándo se emite el comprobante.** ¿Con el pago que salda el pedido (propuesto, como hoy) o con el
    primer abono? ¿El abono entrega algún recibo?
13. **Abonos en caja y en ventas.** El abono es dinero que entra a la caja ese día (propuesto: sumarlo
    al cierre de caja por fecha de pago), pero la venta se cuenta al saldarse. ¿Se acepta esa
    separación entre «cobrado en el turno» y «venta pagada»?
