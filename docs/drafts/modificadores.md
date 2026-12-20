# Modificadores de producto: contrato ERP ↔ confección

Borrador para revisión del founder. No hay código ni migraciones. Cubre dos casos con un solo modelo:
restaurante (el ERP suma el ajuste de cada opción) y confección (el precio unitario llega calculado y
el ERP lo respeta). Todo lleva `companyId`.

Fuentes leídas: `docs/product-mvp-restaurante.md`, `docs/tech-validation-restaurante.md`,
`prisma/schema.prisma`, el código citado en cada sección y, del lado de confección,
`frontera-erp.md`, `precios-y-tallas.md` y `contrato-y-versionado.md`.

## 1. Resumen de la recomendación

| Tema | Recomendación | Razón en una línea |
| --- | --- | --- |
| Estructura | **Grupos reutilizables** asignados a productos (`ModifierGroup` + `ModifierOption` + `ProductModifierGroup`) | «Por producto» es el caso particular de un grupo asignado a un solo producto; lo contrario obliga a duplicar |
| Precio de la línea | `OrderItem.productPrice` sigue siendo el **precio unitario final** | Descuentos, rondas, cancelaciones y totales ya calculan con ese campo y no cambian |
| Copia en la venta | Tabla `OrderItemModifier` con nombre e importe congelados | Un cambio posterior en el catálogo no altera pedidos viejos |
| Identidad de la línea | `productId` + `modifiersKey` (huella de las opciones elegidas) | El mismo producto con otras opciones es otra línea |
| Origen | `source`/`externalRef` nulos = nace en el ERP; `CONFECCION` + referencia = viene de confección | Permite upsert idempotente y bloquear la edición |
| Edición de lo de confección | **Bloquear en el ERP** (servidor, no solo UI) | Evita sobrescrituras silenciosas que nadie entiende |
| Rutas de servicio | `PUT` de modificador, `POST` de pedido, `PUT` de líneas, todos idempotentes por `referenciaExterna` | Un reintento nunca duplica |

## 2. Por producto o grupos reutilizables

El founder cree que los modificadores deben ser por producto. Comparación:

| Criterio | Por producto | Grupos reutilizables |
| --- | --- | --- |
| Confección | Un solo producto («Servicio de confección»): equivalente | Equivalente: un grupo «Talla» y uno «Adicionales» asignados a ese producto |
| Restaurante | «Punto de cocción» o «Extras» se vuelven a crear en cada plato (decenas de copias que se editan una a una) | Se crea una vez y se asigna a N platos; un cambio de precio se hace en un lugar |
| Sincronización de confección | Confección tendría que conocer el id de producto del ERP y enviar una copia por producto | Se sincroniza el grupo una vez y se asigna al producto de servicio |
| Modelo | Más simple (una tabla menos) | Una tabla puente más (`ProductModifierGroup`), que los documentos del restaurante ya esbozan |
| Excepción de un plato | Natural | Se resuelve asignando solo los grupos que aplican; si un plato necesita precio distinto para la misma opción, se crea otro grupo |

**Recomendación: grupos reutilizables.** Cubre el caso por producto sin pérdida y evita duplicación en el
restaurante. El costo es una tabla puente; no se justifica el modelo por producto porque la duplicación
crece con el catálogo y el costo de la tabla puente no. Alternativa rechazada: modificadores propios de
cada producto (una fila por producto y opción).

Vocabulario: en el ERP, **grupo** = lo que los documentos del restaurante llaman `Modifier`
(«Talla», «Punto de cocción»); **opción** = `ModifierOption` («Talla 10», «Término medio»). El «modificador»
de confección corresponde a un grupo con sus opciones (§8, pregunta 2).

## 3. Modelo de datos en `public`

Todo cambio es **aditivo**: tablas nuevas y columnas nuevas nulas o con valor por defecto. No se cambia
ninguna columna existente, para no romper las vistas `conf.v_*` de confección.

```prisma
enum ExternalSource {
  CONFECCION
}

model ModifierGroup {
  id             String          @id @default(uuid())
  companyId      String
  company        Company         @relation(fields: [companyId], references: [id], onDelete: Cascade, onUpdate: Cascade)
  name           String
  minSelect      Int             @default(0)   // 0 = opcional, >= 1 = obligatorio
  maxSelect      Int?                          // null = sin límite; 1 = elección única
  active         Boolean         @default(true)
  sortOrder      Int             @default(0)
  source         ExternalSource?              // null = nace en el ERP
  externalRef    String?                      // id del modificador en confección
  options        ModifierOption[]
  products       ProductModifierGroup[]
  createdAt      DateTime        @default(now())
  updatedAt      DateTime        @updatedAt

  @@unique([companyId, source, externalRef])
  @@index([companyId, active])
}

model ModifierOption {
  id              String        @id @default(uuid())
  companyId       String
  groupId         String
  group           ModifierGroup @relation(fields: [groupId], references: [id], onDelete: Restrict, onUpdate: Cascade)
  name            String
  priceAdjustment Decimal       @default(0) @db.Decimal(10, 2)   // puede ser negativo (talla 10: -5.00)
  active          Boolean       @default(true)
  sortOrder       Int           @default(0)
  externalRef     String?                                          // id de la opción en confección
  createdAt       DateTime      @default(now())
  updatedAt       DateTime      @updatedAt

  @@unique([groupId, externalRef])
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
  id              String         @id @default(uuid())
  companyId       String
  orderItemId     String
  orderItem       OrderItem      @relation(fields: [orderItemId], references: [id], onDelete: Cascade, onUpdate: Cascade)
  groupId         String?                       // sin FK dura: el catálogo puede cambiar
  optionId        String?
  groupName       String                        // copia al momento de la venta
  optionName      String                        // copia al momento de la venta
  quantity        Int            @default(1)
  priceAdjustment Decimal        @db.Decimal(10, 2) // copia del importe por unidad de opción
  source          ExternalSource?
  externalRef     String?                        // referencia de la opción
  sortOrder       Int            @default(0)

  @@index([orderItemId])
  @@index([companyId, optionId])
}

// Columnas nuevas en modelos existentes (todas nulas o con default):
//   Product:   modifierGroups ProductModifierGroup[]
//   OrderItem: modifiersKey     String  @default("")      // identidad de la línea
//              basePrice        Decimal?                  // precio del producto antes de ajustes (solo CATALOG)
//              priceSource      PriceSource @default(CATALOG)   // CATALOG | EXTERNAL
//              description      String?                   // texto libre de la prenda (§8, pregunta 3)
//              externalRef      String?                   // id del detalle en confección
//              modifiers        OrderItemModifier[]
//              @@unique([orderId, externalRef])
//   Order:     externalSource   ExternalSource?
//              externalRef      String?                   // id del Pedido en confección
//              externalVersionRef String?                 // referencia de la ContratoVersion aplicada
//              externalVersion  Int?                      // número de esa versión
//              @@unique([companyId, externalSource, externalRef])
//   Payment:   externalRef      String? (con @@unique([orderId, externalRef]))
```

| Decisión | Razón |
| --- | --- |
| `minSelect`/`maxSelect` en lugar de `required` + `multiSelect` de los borradores del restaurante | Con dos enteros se expresan obligatorio, elección única, múltiple y «hasta 2» sin otro campo |
| `source` y `externalRef` nulos = origen ERP | Un solo criterio para la UI, la edición bloqueada y la idempotencia |
| `@@unique([companyId, source, externalRef])` | Una referencia es única por empresa y origen; Postgres permite varias filas con `externalRef` nulo, así que los grupos del ERP no chocan |
| `OrderItemModifier.groupId`/`optionId` sin clave foránea | La copia debe sobrevivir a cualquier cambio del catálogo, incluso a su borrado |
| `OrderItemModifier.quantity` | Dos bordados o doble queso son una opción con cantidad 2, no dos filas |
| Referencia en cada opción además del grupo | El upsert de una opción debe ser idempotente por sí mismo; la tabla `Talla` y la tabla `Adicional` de confección tienen ids propios |
| `ModifierOption` con `onDelete: Restrict` y baja lógica (`active`) | Se desactiva, no se borra, como pidió el founder |
| `ProductModifierGroup.companyId` redundante | Permite filtrar y validar la empresa sin unir tablas |

Índices: los de las tablas anteriores (todo acceso filtra por `companyId`). No se indexa `modifiersKey`:
la identidad se compara dentro de las líneas de un mismo pedido, que son pocas.

## 4. Cómo guarda cada línea los modificadores elegidos

Al vender, el servidor copia en `OrderItemModifier` (una fila por opción elegida): `groupName`,
`optionName`, `quantity`, `priceAdjustment` y las referencias. Nada del comprobante, del ticket ni de la
cocina lee el catálogo vivo para esto. Hoy el nombre del producto sí se lee vivo
(`src/order/db_repository.ts` arma `productName` desde `Product`); los modificadores no repiten ese
patrón. Quedan fuera de este contrato corregirlo para el producto.

Qué guarda la línea:

| Campo | Restaurante (`priceSource = CATALOG`) | Confección (`priceSource = EXTERNAL`) |
| --- | --- | --- |
| `productPrice` | `basePrice` + Σ(`priceAdjustment` × `quantity`) calculado en el servidor | `precioUnitario` recibido, sin tocar |
| `basePrice` | Precio del producto al vender | `null` |
| `OrderItemModifier.priceAdjustment` | Importe que se sumó | Importe informativo enviado por confección; **no suma** |
| `netTotal`/`total` | `productPrice` × cantidad menos descuento, como hoy | Igual: `productPrice` × cantidad |

Razón de que `productPrice` sea el precio final: `calculate-order-item-totals.ts`, la cancelación de
ítems (`src/order/rounds/db_repository.ts`, `netTotal = productPrice × cantidad restante`) y
`recalculate-order-totals.ts` ya multiplican ese campo. Con él final, ninguno cambia. Alternativa
rechazada: `productPrice` base + total de ajustes aparte, que obliga a tocar cada cálculo.

## 5. Identidad de la línea

Una línea es el par **producto + modificadores elegidos**.

`modifiersKey` = las opciones elegidas con su cantidad, ordenadas por `optionId`, como texto estable
(`optionId:cantidad|optionId:cantidad`); sin modificadores es `""`. Se calcula en un solo helper en
`src/modifier/` que usan el cliente y el servidor.

Regla de fusión: se suma a una línea existente solo si `productId`, `modifiersKey` y, como hoy, la regla
del tipo de producto coinciden. Los platos (`DISH`) ya nunca se fusionan: cada alta es una línea nueva
(`isDishProduct` en `table-actions-menu.tsx`, `DishProductType` en `order-form-provider.tsx` y
`send-round.ts`). Ese comportamiento se conserva.

### Lugares que hoy identifican por `productId` y hay que cambiar

| Lugar | Qué hace hoy | Cambio |
| --- | --- | --- |
| `src/new-order/order-form-provider.tsx` `addOrderItem` (L178) | `findIndex` por `productId` y **reemplaza** la línea | Buscar por `productId` + `modifiersKey` |
| Ídem `addProduct` (L204) | `find` por `productId`; si existe, `increaseQuantity` | Buscar por clave; si el producto exige modificadores, abrir el selector antes de agregar |
| Ídem `getOrderItemByProduct` (L471) | Devuelve la primera línea del producto | Devolver todas o sumar cantidades por producto para la insignia; el botón «+» actúa sobre una línea concreta |
| `src/new-order/store.ts` (L27, L32) y `components/products-view/product-item.tsx` (L35), `products-searcher.tsx` (L342) | Consumen `getOrderItemByProduct` e `increaseQuantity(productId)` | Seguir el cambio de firma |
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
`top-products-chart.tsx` (agrupan por producto a propósito; en confección todo cae en un solo producto,
ver riesgos), `src/product/*` y `src/category/*` (`productId` como clave de catálogo, no de línea).

## 6. Regla de precio

El precio lo decide **quién llama y con qué credencial**, no un campo suelto:

| Origen del pedido | `priceSource` | Qué hace el ERP |
| --- | --- | --- |
| Usuario con sesión (POS, mesas, rondas) | `CATALOG` | Ignora cualquier importe del cliente. Lee `Product.price` y las opciones de la base, valida y suma `priceAdjustment × quantity` |
| Ruta de servicio de confección | `EXTERNAL` | Respeta `precioUnitario`. No suma ningún ajuste ni recalcula escala, mínimo, conjunto ni recargos |

| Regla | Razón |
| --- | --- |
| Solo el token de servicio puede producir `EXTERNAL`; ninguna acción de sesión acepta un precio | Un cajero no debe poder fijar precios; hoy mesas y rondas ya releen el precio de la base y se conserva |
| En `CATALOG` se valida que cada opción esté activa, pertenezca a un grupo asignado al producto y cumpla `minSelect`/`maxSelect` | La venta no debe llevar opciones que el producto no ofrece |
| En `EXTERNAL` se valida que la opción exista en la empresa; no se validan asignación ni mínimos | Esas reglas viven en confección, y el ERP no sabe cuál rompe un cambio |
| En `EXTERNAL`, una opción inactiva se acepta solo si la línea ya la tenía (misma `externalRef` de línea) | Una versión que no toca esa prenda no debe fallar porque el modificador se desactivó después |
| En `EXTERNAL`, `precioUnitario` es ≥ 0 con dos decimales y el `total` recibido debe igualar Σ(`cantidad` × `precioUnitario`) | El ERP no recalcula, pero detecta un total que no cuadra con sus líneas |
| El descuento por línea no se usa en pedidos `EXTERNAL` (`discountAmount = 0`) | Todo ajuste comercial ya viene en el precio |
| La UI muestra los importes de las opciones solo si `priceSource = CATALOG` | En confección no suman al precio y mostrarlos confundiría |

## 7. Rutas con token de servicio

Convención propuesta: `/api/service/v1/...`, con `Authorization: Bearer <token>`. Antecedente en el repo:
los clientes de impresión se autentican con una credencial con prefijo guardada con hash
(`src/printing/clients/authenticate.ts`); el token de servicio sigue ese patrón, con alcance
`confeccion` y la lista de empresas que puede tocar. Si la empresa no tiene activa la feature
`confeccion` (`CompanyFeature`) o no está en el alcance del token, responde 403. Los nombres de ruta y
de campo los fija el ERP; los de aquí son la propuesta que confección ya espera
(`frontera-erp.md`: «esta tabla es el contrato esperado, no la API final»). Los importes viajan como
texto decimal con dos decimales.

Formato de error común:

```json
{ "error": { "codigo": "OPCION_DESCONOCIDA", "mensaje": "Texto para mostrar", "detalle": [{ "campo": "lineas[1].modificadores[0].opcionReferencia", "valor": "adic-77" }] } }
```

| HTTP | Cuándo | `codigo` de ejemplo |
| --- | --- | --- |
| 400 | JSON mal formado o campo faltante o con formato inválido | `SOLICITUD_INVALIDA` |
| 401 | Token ausente, inválido o revocado | `NO_AUTENTICADO` |
| 403 | Empresa fuera del alcance del token o sin la feature `confeccion` | `EMPRESA_NO_PERMITIDA` |
| 404 | Pedido, cliente, vendedor o producto inexistente en esa empresa | `NO_ENCONTRADO` |
| 409 | Conflicto de estado o de referencia (ver cada ruta) | `REFERENCIA_EN_USO`, `VERSION_OBSOLETA`, `PEDIDO_CON_COMPROBANTE` |
| 422 | Regla de negocio incumplida | `OPCION_DESCONOCIDA`, `TOTAL_NO_COINCIDE`, `PRECIO_INVALIDO` |
| 5xx | Fallo del ERP; el resultado es dudoso | `ERROR_INTERNO` |

Un 5xx o un corte de red deja el resultado como dudoso: confección repite con la **misma**
`referenciaExterna`, que es seguro porque todas las rutas son idempotentes.

### 7.1 Sincronizar un modificador (crear, actualizar, desactivar)

`PUT /api/service/v1/modifiers/{referenciaExterna}`: crea el grupo si la referencia no existe y lo
reemplaza por el estado enviado si existe. El cuerpo es el **estado completo** del modificador; así un
reintento o dos sincronizaciones seguidas dan el mismo resultado.

```json
{
  "companyId": "9f1c0c7e-0000-0000-0000-000000000001",
  "nombre": "Adicionales",
  "minimo": 0,
  "maximo": null,
  "activo": true,
  "orden": 2,
  "productoIds": ["5b2e0c11-0000-0000-0000-00000000aaaa"],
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
  "referenciaExterna": "adicionales",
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
| `PUT` por referencia de grupo; `companyId` va en el cuerpo y debe coincidir con el del grupo si ya existe | La referencia es única por empresa y origen |
| Opción ausente del cuerpo: se desactiva, no se borra | El cuerpo es el estado completo y el catálogo nunca pierde lo que una venta usó |
| `activo: false` en el grupo lo desactiva; no hay `DELETE` | Lo pide el founder: desactivar, no borrar |
| `productoIds` reemplaza las asignaciones **de ese grupo** | Las asignaciones de un grupo de confección las manda confección |
| La misma petición dos veces responde `200` con el mismo contenido | Idempotencia por `referenciaExterna` |
| Referencia ya usada por un grupo creado en el ERP: `409 REFERENCIA_EN_USO` | Las referencias solo existen en filas con origen `CONFECCION`; el caso es teórico pero se protege |
| Un `productoIds` con producto de otra empresa: `404 NO_ENCONTRADO` | Aislamiento por empresa |
| `ajuste` con más de dos decimales o no numérico: `400` | Evita redondeos silenciosos |

El ajuste de la opción es informativo en pedidos de confección (§6). Se sincroniza igual para que el
detalle del comprobante use el mismo nombre y porque el modelo es uno solo.

### 7.2 Crear un pedido de confección

`POST /api/service/v1/orders`. Crea una venta normal (`orderType = RETAIL`, `status = PENDING`,
`paymentStatus = PENDING`) con `externalSource = CONFECCION`. No lleva tipo de pedido propio.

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
      "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa",
      "descripcion": "Camiseta sublimado Dry · Camiseta",
      "cantidad": 6,
      "precioUnitario": "33.00",
      "modificadores": [
        { "opcionReferencia": "talla-10", "cantidad": 1 },
        { "opcionReferencia": "adic-12", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "det-2",
      "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa",
      "descripcion": "Camiseta sublimado Dry · Camiseta",
      "cantidad": 16,
      "precioUnitario": "38.00",
      "modificadores": [
        { "opcionReferencia": "talla-m", "cantidad": 1 },
        { "opcionReferencia": "adic-12", "cantidad": 1 }
      ]
    }
  ]
}
```

Respuesta `201`:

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
| Idempotencia: si ya existe un pedido con esa `referenciaExterna` en la empresa, responde `200` con `reutilizado: true` y el pedido actual, sin crear nada y sin comparar el cuerpo | Coincide con `contrato-y-versionado.md`: antes de reintentar se verifica por la referencia del pedido; los cambios van por 7.3 |
| Cada línea guarda su `referenciaExterna` (único por pedido) | Permite que 7.3 actualice una línea concreta |
| Si alguna `opcionReferencia` no existe: `422 OPCION_DESCONOCIDA` con todas las faltantes; no se crea nada | El pedido nunca referencia un modificador inexistente; confección debe sincronizar primero y reintentar |
| `total` distinto de Σ(`cantidad` × `precioUnitario`): `422 TOTAL_NO_COINCIDE` | Detecta un cálculo roto de confección sin recalcularlo |
| Todo en una sola transacción: pedido, líneas y copias de modificadores | Nunca queda un pedido a medias |
| Sin caja asociada (`cashShiftId` nulo, que el esquema ya permite) | Confección no opera una caja; ver pregunta 5 por el pago |
| Cliente y vendedor deben ser de la misma empresa: si no, `404` | Aislamiento por empresa |

### 7.3 Actualizar las líneas de un pedido (versión nueva del contrato)

`PUT /api/service/v1/orders/{referenciaExterna}/lines`. Reemplaza las líneas y el total por las de la
versión vigente de confección.

```json
{
  "companyId": "9f1c0c7e-0000-0000-0000-000000000001",
  "versionReferencia": "ver-0042-2",
  "versionNumero": 2,
  "total": "1013.00",
  "lineas": [
    { "referenciaExterna": "det-1", "productoId": "5b2e…", "descripcion": "Camiseta sublimado Dry · Camiseta", "cantidad": 6, "precioUnitario": "33.00",
      "modificadores": [{ "opcionReferencia": "talla-10", "cantidad": 1 }, { "opcionReferencia": "adic-12", "cantidad": 1 }] },
    { "referenciaExterna": "det-3", "productoId": "5b2e…", "descripcion": "Camiseta sublimado Dry · Camiseta", "cantidad": 1, "precioUnitario": "35.00",
      "modificadores": [{ "opcionReferencia": "talla-xl", "cantidad": 1 }] }
  ]
}
```

Respuesta `200`: el pedido completo con el mismo formato que 7.2 más `"versionAplicada": 2`.

| Regla | Razón |
| --- | --- |
| Las líneas se emparejan por su `referenciaExterna`: se actualizan las que existen, se crean las nuevas y se eliminan las ausentes | El cuerpo es el estado completo de la versión |
| `versionNumero` igual al aplicado y misma `versionReferencia`: `200` con el estado actual (reintento) | Idempotencia por referencia de versión |
| `versionNumero` menor al aplicado: `409 VERSION_OBSOLETA` | Una petición vieja no debe pisar una versión más nueva si llega tarde |
| Pedido con comprobante emitido: `409 PEDIDO_CON_COMPROBANTE` | Un comprobante emitido no se cambia por líneas; el caso se resuelve con el flujo de anulación del ERP (pregunta 6) |
| Misma transacción, con el pedido bloqueado, que recalcula `Order.total` con `recalculateOrderTotals` | Es el único punto que recalcula totales, y confirma que cuadra con el `total` enviado (`422 TOTAL_NO_COINCIDE` si no) |
| Pedido inexistente: `404`; el que no es de confección: `404` | Solo se actualiza lo creado por confección |
| Tras la actualización se recalcula `paymentStatus` según lo pagado | Si el total baja de lo pagado queda saldo a favor (pregunta 7) |

### 7.4 Registrar pago y emitir comprobante (sin diseñarlos a fondo)

Encajan como dos rutas más del mismo estilo, ambas por `referenciaExterna` y ambas sobre un pedido de
confección existente:

| Operación | Ruta propuesta | Idempotencia | Punto que hay que resolver |
| --- | --- | --- | --- |
| Registrar pago | `POST /api/service/v1/orders/{referenciaExterna}/payments` | `Payment.externalRef` único por pedido | `Payment.cashShiftId` es obligatorio y confección no abre caja (pregunta 5) |
| Emitir comprobante | `POST /api/service/v1/orders/{referenciaExterna}/documents` | Una emisión vigente por pedido | Reutiliza la construcción del documento de `src/order/actions.ts`; hoy nada impide dos documentos por pedido |

Ambas leen las líneas y modificadores ya guardados; no los reciben de nuevo.

## 8. Cómo se ven en el comprobante y en la UI del ERP

### Comprobante, ticket y PDF

`src/document/document-lines.ts` es la proyección única para FactPro, PDF, ticket y térmica
(`src/printing/receipt-builder.ts`, `src/document/factpro/gateway.ts`). Se amplía `DocumentLine` con
`description` y `modifiers`, y todos los destinos leen de ahí.

| Destino | Cómo se ve |
| --- | --- |
| Línea del comprobante electrónico (FactPro) | Un solo ítem por línea: nombre del producto + `descripcion` + opciones, con cantidad y precio unitario final. Ejemplo: «Servicio de confección · Camiseta sublimado Dry · Talla 10 · Manga larga» |
| Ticket y PDF | El mismo texto, con las opciones en sublíneas indentadas («+ Manga larga», «+ Bordado ×2») |
| Importe de la opción | Solo en restaurante (`CATALOG`) y solo si es distinto de cero («+ Extra queso S/ 2.00»); nunca en confección |
| Comanda de cocina | Opciones bajo el nombre del plato, tomadas de `OrderItemModifier` mediante `OrderRoundItem.orderItemId` (que ya es único); no hace falta otra copia |
| Totales | No cambian: salen del precio unitario final de cada línea |

Los modificadores no generan ítems tributarios propios: un ítem aparte con precio cero o parcial
descuadraría el comprobante.

### UI

| Pantalla | Cambio |
| --- | --- |
| Ficha de producto | Sección «Modificadores»: asignar y ordenar los grupos activos (según `docs/design/product-drawer.md` y `DESIGN.md`) |
| Catálogo de grupos (nueva, por la sección de configuración) | Crear y editar grupos y opciones del ERP; los de confección se listan con la insignia «De confección» |
| Selector al agregar un producto (POS, mesas, rondas) | Si el producto tiene grupos con `minSelect ≥ 1` o grupos activos, un selector antes de agregar; sin grupos, el comportamiento actual |
| Carrito, borrador de mesa y detalle de pedido | Cada línea muestra sus opciones; el botón «+» actúa sobre esa línea |

### Bloquear la edición de lo que viene de confección

**Recomendación: bloquearla en el ERP**, no solo pedirla. Razón: pedir al negocio que no edite deja una
sobrescritura silenciosa en la siguiente sincronización y nadie entiende por qué su cambio desapareció;
bloquear cuesta poco porque el origen ya está marcado.

| Qué | Regla |
| --- | --- |
| Grupos y opciones con `source = CONFECCION` | Campos deshabilitados y acciones de servidor que rechazan con «Este modificador se edita en la aplicación de confección» |
| Asignar o quitar un grupo de confección de un producto desde el ERP | Bloqueado: las asignaciones las manda la sincronización |
| Aplicar el bloqueo | En la acción de servidor y en el repositorio, no solo en el formulario; la UI solo lo refleja |
| Vender el producto «Servicio de confección» desde el POS | Se oculta del POS (`Product.hidden`, que ya existe), porque su precio sale de confección (pregunta 1) |

## 9. Impacto

### Migración

- Una migración Prisma aditiva: 4 tablas nuevas (`ModifierGroup`, `ModifierOption`,
  `ProductModifierGroup`, `OrderItemModifier`), un enum `ExternalSource`, un enum `PriceSource` y
  columnas nuevas en `OrderItem`, `Order` y `Payment`.
- Sin reescritura de datos ni bloqueos largos: todas las columnas son nulas o con valor por defecto.
- Hay que informar la migración en el PR, porque `npm run build` aplica migraciones (`AGENTS.md`).
- Confección lee `public` por vistas (`conf.v_pedido_financiero`, `conf.v_pago`, …). Esta migración no
  cambia columnas existentes, así que no debe romperlas. Aun así, avisar a confección antes del
  despliegue para que verifique las vistas.

### Datos existentes

| Dato | Efecto |
| --- | --- |
| `OrderItem` existentes | `modifiersKey = ""`, `priceSource = CATALOG`, sin filas de `OrderItemModifier`; se ven igual que hoy |
| Productos existentes | Sin grupos asignados; el flujo de venta no cambia hasta que se asigne uno |
| Borradores de mesa abiertos (`TableSession.draft`) | Elementos sin `modifiers` se leen como lista vacía |
| Comprobantes ya emitidos | No se tocan |

### Código afectado

Lo de §5 (identidad de línea), más:

- Nuevo módulo `src/modifier/` (esquemas Zod, repositorio, casos de uso de catálogo, helper de
  `modifiersKey`), como los demás módulos de dominio.
- Rutas nuevas bajo `src/app/api/service/v1/`, con autenticación por token de servicio y casos de uso
  que comparten la validación con las acciones de sesión.
- `src/document/document-lines.ts`, `src/printing/receipt-builder.ts` y `src/document/factpro/gateway.ts`
  (§8).
- `src/order/actions.ts` (`create`): validar y calcular precio de opciones en servidor para `CATALOG`.

### Pruebas (títulos)

Dinero y autorización primero, en `src/modifier/__TEST__/` y `src/order/__TEST__/`:

- suma el ajuste de las opciones al precio unitario en `CATALOG`
- ignora el precio enviado por una sesión de usuario
- respeta `precioUnitario` y no suma ajustes en `EXTERNAL`
- rechaza opciones de grupos no asignados, inactivas o fuera de `minSelect`/`maxSelect`
- no fusiona el mismo producto con modificadores distintos, en carrito, mesa y rondas
- fusiona el mismo producto con las mismas opciones en distinto orden
- conserva el nombre y el importe de las opciones aunque el catálogo cambie
- cancelar parte de una línea con modificadores recalcula con el precio final
- sincronizar dos veces el mismo modificador no duplica ni cambia nada
- una opción ausente del cuerpo se desactiva y no se borra
- un modificador de otra empresa o un token sin alcance responde 403 o 404
- crear dos veces el mismo pedido devuelve el original; versión vieja responde 409
- una actualización de líneas con total que no cuadra no cambia nada
- un grupo de confección no se edita desde acciones de sesión

### Riesgos

| Riesgo | Mitigación |
| --- | --- |
| Quedan lugares que fusionan por `productId` y suman líneas distintas | La lista de §5 sale de buscar `productId` y `quantity +`; la prueba de no fusión cubre carrito, mesa y rondas; revisar en el PR |
| `productPrice` pasa a significar «precio final con opciones» | Documentarlo en `docs/` al promover el borrador; es el motivo por el que los cálculos no cambian |
| El nombre del producto en comprobantes se lee vivo, no copiado | Fuera de este alcance; los modificadores sí se copian. Conviene abrirlo como tarea aparte |
| Reportes por producto (`src/dashboard`) pierden detalle en confección porque todo es un producto | Aceptable al inicio; si hace falta, reportar por `OrderItemModifier` o `descripcion` |
| Sobrescritura por edición en el ERP | Bloqueo en servidor (§8) |
| Pedido que llega antes que su modificador | `422 OPCION_DESCONOCIDA`; confección ya no envía pedidos con modificadores sin sincronizar |
| Límite de longitud de la descripción en FactPro | Verificar con el proveedor antes de cerrar el formato de §8; acortar las opciones si hace falta |
| Pagos de confección sin caja | Pregunta 5; hasta resolverla no se implementa 7.4 |
| Tabla `Order.companyId` nula en datos antiguos | Las rutas nuevas la exigen y filtran por ella; no se corrigen los datos antiguos aquí |

## 10. Preguntas abiertas para el founder

1. **Producto de servicio.** ¿Cómo conoce confección el id de «Servicio de confección»: lo crea el ERP al
   activar la feature `confeccion` y confección lo configura, o se identifica por SKU? Recomiendo que el
   ERP lo cree oculto del POS (`hidden`) y confección lo guarde en su configuración.
2. **Qué es un «modificador» de confección.** ¿La talla es un grupo «Talla» con una opción por talla, y
   los adicionales un solo grupo «Adicionales» con una opción por adicional (mi propuesta), o un grupo
   por adicional? Define cuál es la `referenciaExterna` del grupo y de cada opción (el founder habló de
   una sola referencia: el id del modificador).
3. **Prenda en la línea.** La línea lleva producto «Servicio de confección», variante y modalidad. ¿Van
   como texto libre (`descripcion`, mi propuesta) o como opciones de otro grupo? Sin una de las dos, el
   comprobante dice solo «Servicio de confección».
4. **Cantidad por opción.** ¿Una opción puede elegirse más de una vez (dos bordados, doble queso)? El
   modelo lo permite con `quantity`; si no hace falta, se quita.
5. **Caja de los pagos de confección.** `Payment.cashShiftId` es obligatorio y confección no abre caja.
   ¿Los pagos entran en la caja abierta de un usuario que confección envía, en una caja administrativa de
   la empresa, o se hace opcional el campo (afecta cierres de caja y reportes)?
6. **Pedido con comprobante emitido.** Si cambia el contrato después de emitir el comprobante, ¿se
   rechaza (mi propuesta), se anula y reemite, o se emite una nota? Y si una versión quita una prenda,
   ¿se borra la línea del ERP (propuesto, el historial vive en confección) o se conserva marcada?
7. **Total menor a lo pagado.** ¿El ERP debe mostrar el saldo a favor, o basta con que confección lo
   calcule?
8. **Alcance del restaurante.** ¿Este trabajo entrega también el selector de modificadores del
   restaurante (POS, mesas, comandas) o solo confección, dejando el modelo listo? El modelo es el mismo;
   cambia cuánta UI entra primero.
9. **Texto en el comprobante electrónico.** ¿Se acepta que las opciones vayan dentro de la descripción
   del ítem (sin ítems propios)? Hay que confirmar el límite de longitud de FactPro.
10. **Token de servicio.** ¿Un token por entorno con la lista de empresas permitidas (mi propuesta) o uno
    por empresa?
11. **Bloqueo de edición.** ¿Aprueba bloquear en el ERP los modificadores de confección en lugar de solo
    pedir que no se editen?
12. **Estructura.** ¿Aprueba grupos reutilizables en lugar de modificadores por producto, sabiendo que
    «por producto» queda como un grupo asignado a un solo producto?
