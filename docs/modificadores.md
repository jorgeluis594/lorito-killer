# Modificadores de producto y API de integraciones

Diseño de los modificadores de producto y de la API de integraciones. Cubre dos usos con un solo modelo:
restaurante (el ERP suma el costo de lo elegido al precio del producto) y una integración externa que
fija el precio unitario (el ERP lo respeta). Todo lleva `companyId`.

Está aprobado pero **todavía no está implementado**: el esquema, las rutas y las pantallas de este documento
no existen aún en el código. Lo que el ERP aún debe decidir está en «Decisiones pendientes del ERP» (§12).

## Contexto y principio

**El ERP no conoce el dominio de ningún cliente.** Para el ERP existen productos, **modificadores**,
**opciones** y **costos**; nada más. Una integración externa (otra aplicación, en otro repositorio) es
un cliente más de su API, identificado por un token fijo. El modelo, las rutas, la UI y los
mensajes de este documento hablan solo de modificador, opción y costo. Los datos propios de un cliente
aparecen únicamente en los ejemplos, marcados como tales.

Un pedido creado por la integración es una venta normal y **sigue el flujo que el ERP ya tiene**: el
cajero lo cobra en la caja abierta del día, desde el ERP, y el comprobante se emite con el flujo normal.
Lo que el cliente escribe se reduce a tres cosas: sincronizar modificadores, crear el pedido con sus
líneas y modificadores, y reemplazar las líneas cuando hay una revisión nueva. Los pagos no entran por la
API: el cliente solo los lee, por sus propios medios de solo lectura.

Por ahora hay **una sola integración y una sola empresa**, configuradas con variables de entorno del ERP
(§3). No hay tablas de clientes de API, permisos ni alcance por cliente.

El contrato de la API para el cliente externo está en [`api-integraciones.md`](api-integraciones.md)
(y su OpenAPI, [`api-integraciones.openapi.yaml`](api-integraciones.openapi.yaml)); este documento es el
diseño del ERP. Contexto previo: [`product-mvp-restaurante.md`](product-mvp-restaurante.md) y
[`tech-validation-restaurante.md`](tech-validation-restaurante.md).

## 1. Resumen de la recomendación

| Tema | Recomendación | Razón en una línea |
| --- | --- | --- |
| Concepto | **Modificador** (nombre libre) con **opciones** opcionales; todo tiene **costo** (cero o negativo incluidos) | Cubre «Extra queso +3.00», «Punto de cocción» con opciones y cualquier cosa que un cliente quiera mostrar |
| Modificador sin opciones | **Opción implícita**: el costo vive siempre en una opción, y el modificador sin opciones tiene una única opción oculta | Una sola ruta de elección, validación, copia y huella; el costo nunca está en dos lugares (§3) |
| Estructura | **Modificadores reutilizables** asignados a productos (`Modifier` + `ModifierOption` + `ProductModifier`) | «Por producto» es el caso particular de un modificador asignado a un solo producto; lo contrario obliga a duplicar |
| Precio de la línea | `OrderItem.productPrice` sigue siendo el **precio unitario final** | Descuentos, rondas, cancelaciones y totales ya calculan con ese campo y no cambian |
| Copia en la venta | `OrderItemModifier` con nombre y costo congelados | Un cambio posterior en el catálogo no altera pedidos viejos |
| Nota libre | `OrderItem.notes` **no cambia**; convive con los modificadores | La nota es texto sin costo; el modificador es estructurado y con costo (§4) |
| Identidad de la línea | `productId` + `modifiersKey` (huella de las opciones elegidas) | El mismo producto con otras opciones es otra línea |
| Origen de una fila | `externalRef` no nulo = la fila la gestiona la integración externa (sin FK a un cliente ni booleano aparte) | Una sola fuente de verdad: no hay estados incoherentes (marca sin referencia, o al revés) |
| Edición de lo gestionado | **Bloquear en el servidor** a los usuarios; solo la edita la integración | Evita sobrescrituras silenciosas |
| Autenticación | Token fijo en `INTEGRATION_API_TOKEN` y empresa única en `INTEGRATION_COMPANY_ID` (variables de entorno del ERP) | Una sola integración y una sola empresa; sin tablas de clientes ni permisos (§3) |
| Rutas | API genérica `/api/integrations/v1` con tres escrituras, idempotentes por `referenciaExterna` | Un reintento nunca duplica |
| Precio por la API | La API siempre respeta `precioUnitario`; el ERP no calcula precios por ella | El cliente es dueño de su regla de precio; el cálculo por catálogo es solo del POS (§6) |
| Cobro y comprobante | Flujo normal del ERP, no la API | Un pedido de API debe cobrarse y facturarse igual que uno del POS; el código de hoy no lo permite todavía (§7.4) |
| Unidad de la opción | Sin unidad: `quantity` entera, sin `unitType` | Los modificadores no se pesan ni descuentan stock (§4) |

## 2. Por producto o modificadores reutilizables

El founder cree que los modificadores deben ser por producto. Comparación:

| Criterio | Por producto | Reutilizables |
| --- | --- | --- |
| Un cliente que vende todo con un solo producto | Equivalente | Equivalente: sus modificadores se asignan a ese producto |
| Restaurante | «Punto de cocción» o «Extra queso» se vuelven a crear en cada plato (decenas de copias que se editan una a una) | Se crea una vez y se asigna a N platos; un cambio de costo se hace en un lugar |
| Sincronización de un cliente | Tendría que conocer cada producto y enviar una copia por producto | Se sincroniza el modificador una vez y se asigna a los productos que quiera |
| Modelo | Una tabla menos | Una tabla puente más (`ProductModifier`), que los documentos del restaurante ya esbozan |
| Excepción de un plato | Natural | Se asignan solo los modificadores que aplican; si una opción necesita otro costo, se crea otro modificador |

**Recomendación: modificadores reutilizables.** Cubre el caso por producto sin pérdida y evita
duplicación en el restaurante. El costo es una tabla puente; la duplicación crece con el catálogo y la
tabla no. Alternativa rechazada: modificadores propios de cada producto (una fila por producto).

## 3. Modelo de datos en `public`

Todo cambio es **aditivo**: tablas nuevas y columnas nuevas nulas o con valor por defecto. No se cambia
ninguna columna existente, para no romper a quien lee `public` por vistas.

Vocabulario del modelo, la API y la UI:

| Concepto | Modelo | API | UI |
| --- | --- | --- | --- |
| Modificador | `Modifier` | `modificador` | «Modificador» |
| Opción de un modificador | `ModifierOption` | `opcion` | «Opción» |
| Importe que suma o resta | `cost` | `costo` | «Costo» |

El importe se llama `cost` en todo el modelo.

### Integración: configuración y marca de lo gestionado

Por ahora hay una sola integración para una sola empresa. No hay tabla de clientes de API, ni permisos, ni
alta de clientes: la integración se configura con variables de entorno del ERP.

| Variable | Obligatoria | Qué es |
| --- | --- | --- |
| `INTEGRATION_API_TOKEN` | Sí | Token Bearer que el ERP espera. Fijo: no expira ni se refresca |
| `INTEGRATION_COMPANY_ID` | Sí | La única empresa sobre la que opera la integración |
| `INTEGRATION_NAME` | No | Nombre para la insignia «Gestionado por <nombre>» de la UI; sin ella, «Lo administra una integración externa» |

| Decisión | Razón |
| --- | --- |
| El token se compara en tiempo constante (resumen SHA-256 de ambos valores y `timingSafeEqual`) | Una comparación normal filtra por tiempo cuántos caracteres coinciden; comparar resúmenes de igual longitud evita además filtrar el largo del token |
| Sin `INTEGRATION_API_TOKEN` o sin `INTEGRATION_COMPANY_ID` configurados, **toda ruta responde `503 INTEGRACION_NO_CONFIGURADA`** y no ejecuta nada. Alternativa rechazada: `401` | Un `401` sería idéntico a «token incorrecto» y esconde un error de despliegue; el `503` dice que el servicio no está disponible y que el cliente no debe tocar su token. En ambos casos la ruta nunca queda abierta |
| El cliente **no envía** `companyId`; el ERP usa `INTEGRATION_COMPANY_ID`. Si el cuerpo trae `companyId` y es distinto, `403 EMPRESA_NO_PERMITIDA` | Con una sola empresa el campo solo tiene un valor válido y es una forma más de fallar. Si se envía igual, un valor distinto nunca se ignora en silencio, que escribiría en otra empresa de la que el cliente cree. Alternativa rechazada: `companyId` obligatorio en el cuerpo; añadirlo después como campo opcional es compatible hacia atrás y quitarlo después no |
| La fila gestionada por la integración se marca con **`externalRef` no nulo**. Alternativa rechazada: un booleano `managedExternally` más `externalRef` | Una sola columna dice lo mismo: no puede haber marca sin referencia ni referencia sin marca. La restricción única ignora los nulos, así que lo creado en el ERP no choca. El bloqueo es `externalRef IS NOT NULL`, encapsulado en una función única del dominio |
| Unicidad: modificador y pedido por (`companyId`, `externalRef`); opción por (`modifierId`, `externalRef`); línea por (`orderId`, `externalRef`) | La opción y la línea no necesitan `companyId` para ser únicas: su modificador y su pedido ya lo son por empresa. Dos modificadores pueden repetir la referencia de una opción |
| Rotación del token: cambiar la variable en el ERP y en el cliente y redesplegar ambos (§10, riesgos) | No hay tabla de tokens que administrar |

### Modificadores

```prisma
enum PriceSource {
  CATALOG   // el ERP calcula el precio desde el catálogo
  PROVIDED  // el cliente de API fijó el precio unitario
}

model Modifier {
  id                String            @id @default(uuid())
  companyId         String
  company           Company           @relation(fields: [companyId], references: [id], onDelete: Cascade, onUpdate: Cascade)
  name              String                              // nombre libre
  minSelect         Int               @default(0)       // cuántas opciones distintas como mínimo (0 = opcional)
  maxSelect         Int?                                // como máximo; null = sin límite; 1 = elección única
  active            Boolean           @default(true)
  sortOrder         Int               @default(0)
  externalRef       String?                             // id en la integración; no nulo = lo gestiona la integración
  options           ModifierOption[]
  products          ProductModifier[]
  createdAt         DateTime          @default(now())
  updatedAt         DateTime          @updatedAt

  @@unique([companyId, externalRef])
  @@index([companyId, active])
}

model ModifierOption {
  id                String    @id @default(uuid())
  companyId         String
  modifierId        String
  modifier          Modifier  @relation(fields: [modifierId], references: [id], onDelete: Restrict, onUpdate: Cascade)
  name              String                              // en una opción implícita repite el nombre del modificador
  cost              Decimal   @default(0) @db.Decimal(10, 2)   // cero, positivo o negativo
  implicit          Boolean   @default(false)           // true = modificador sin opciones: su costo
  active            Boolean   @default(true)
  sortOrder         Int       @default(0)
  externalRef       String?                             // id en la integración; nulo en la implícita
  createdAt         DateTime  @default(now())
  updatedAt         DateTime  @updatedAt

  @@unique([modifierId, externalRef])
  @@index([companyId, modifierId, active])
  // En SQL de la migración: índice único parcial, una sola opción implícita activa por modificador.
}

model ProductModifier {
  productId  String
  modifierId String
  companyId  String
  sortOrder  Int      @default(0)
  product    Product  @relation(fields: [productId], references: [id], onDelete: Cascade, onUpdate: Cascade)
  modifier   Modifier @relation(fields: [modifierId], references: [id], onDelete: Cascade, onUpdate: Cascade)

  @@id([productId, modifierId])
  @@index([modifierId])
}

model OrderItemModifier {
  id                  String    @id @default(uuid())
  companyId           String
  orderItemId         String
  orderItem           OrderItem @relation(fields: [orderItemId], references: [id], onDelete: Cascade, onUpdate: Cascade)
  modifierId          String?                       // sin FK dura: el catálogo puede cambiar
  optionId            String?
  modifierName        String                        // copia al momento de la venta
  optionName          String?                       // copia; nulo si la opción era implícita
  quantity            Int       @default(1)
  cost                Decimal   @db.Decimal(10, 2)  // copia del costo por unidad
  modifierExternalRef String?                       // copia de la referencia del modificador
  optionExternalRef   String?                       // copia de la referencia de la opción
  sortOrder           Int       @default(0)

  @@index([orderItemId])
  @@index([companyId, optionId])
}
```

### Modificador con y sin opciones: opción implícita

Reglas funcionales (las que fijó el founder):

- Un modificador **sin opciones** lleva su propio costo: «Extra queso» +3.00 o «Sin papas» −2.00.
- Un modificador **con opciones**: cada opción lleva su costo y se elige una o varias (según
  `minSelect` y `maxSelect`): un modificador con las opciones A, B y C.
- El costo puede ser cero o negativo.

Dos formas de guardar el costo de un modificador sin opciones:

| Criterio | Costo en el modificador (`Modifier.cost`) | Opción implícita (elegida) |
| --- | --- | --- |
| Dónde vive el costo | En dos lugares: `Modifier.cost` si no tiene opciones, `ModifierOption.cost` si las tiene; hace falta una regla «uno u otro» | Siempre en `ModifierOption.cost` |
| Qué se elige y se copia | A veces un modificador, a veces una opción: dos formas de selección, de huella y de copia | Siempre una opción: una sola forma |
| `modifiersKey`, validación, cantidad, precio | Ramifican según el caso | Un solo camino |
| Pasar de sin opciones a con opciones | Hay que mover el costo de columna | Se desactiva la opción implícita y se crean las nuevas |
| Esquema | Una columna menos en `ModifierOption` | Una columna extra, `implicit` |

**Recomendación: opción implícita.** El modificador sin opciones tiene exactamente una `ModifierOption`
con `implicit = true`, creada por el ERP, con el nombre del modificador y su costo. Para el usuario y para
el cliente de API no existe: la UI y la API muestran y aceptan «el costo del modificador», y la opción
implícita es un detalle interno. Razón: cada punto del código que hoy identifica o suma líneas ve siempre
el mismo tipo de elección; el costo del modificador sin opciones es el de su opción implícita.
Alternativa rechazada: `Modifier.cost` más una regla «costo del modificador xor opciones», que duplica
cada ramificación de §5 y de §6.

| Decisión | Razón |
| --- | --- |
| Un modificador tiene opciones propias o una implícita, nunca ambas | Evita costos sumados dos veces |
| Pasar un modificador con opciones a sin opciones (o al revés) desactiva lo anterior y crea lo nuevo; no borra | Las ventas pasadas conservan su copia; se desactiva, no se borra |
| `minSelect`/`maxSelect` cuentan opciones **distintas**; en un modificador sin opciones valen 0 o 1 | La cantidad de veces va en `quantity`, no en el número de opciones |
| En el modificador sin opciones, `minSelect = 1` significa que la venta lo incluye siempre | Cubre un cargo obligatorio sin otro mecanismo |
| El costo cero o negativo es válido; en `CATALOG` el precio unitario resultante no puede ser negativo (`422 PRECIO_INVALIDO`) | Un costo negativo es un descuento, pero el total de la línea nunca es negativo |
| `externalRef` nulo = lo administra el ERP; no nulo = lo gestiona la integración (§3); sin enum de orígenes | El ERP no conoce el dominio de la integración: solo sabe que la fila viene de fuera |
| `externalRef` único por (`companyId`, `externalRef`) en modificador y pedido, y por (`modifierId`, `externalRef`) en la opción | Con una sola integración basta la empresa; Postgres permite varias filas con `externalRef` nulo, así que lo creado en el ERP no choca |
| La línea envía la referencia del modificador **y** la de la opción, única dentro de su modificador | Dos modificadores pueden repetir el nombre de una opción sin choque, y el ERP valida que la opción sea de ese modificador |
| `minSelect`/`maxSelect` en lugar de `required` + `multiSelect` | Con dos enteros se expresan obligatorio, elección única, múltiple y «hasta 2» |
| `OrderItemModifier.modifierId`/`optionId` sin clave foránea | La copia debe sobrevivir a cualquier cambio del catálogo, incluso a su borrado |
| `OrderItemModifier.quantity` | Doble queso (o dos unidades de lo mismo) son una elección con cantidad 2, no dos filas |
| `ModifierOption` con baja lógica (`active`) y `Restrict` en las claves | Se desactiva, no se borra |
| `ProductModifier.companyId` redundante | Permite filtrar y validar la empresa sin unir tablas |

### Columnas nuevas en modelos existentes

| Modelo | Columnas | Índice o unicidad |
| --- | --- | --- |
| `Product` | `modifiers ProductModifier[]` | — |
| `OrderItem` | `modifiersKey String @default("")`, `basePrice Decimal?`, `priceSource PriceSource @default(CATALOG)`, `description String?`, `externalRef String?`, `modifiers OrderItemModifier[]` | `@@unique([orderId, externalRef])` |
| `Order` | `externalRef String?`, `clientRevisionRef String?`, `clientRevision Int?` | `@@unique([companyId, externalRef])` |

`OrderItem.notes` **no cambia** (§4). Donde la tabla no tiene `companyId` (`OrderItem`) la unicidad es
dentro de su pedido, que a su vez es único por (`companyId`, `externalRef`); el resultado es el mismo
alcance.

| Decisión | Razón |
| --- | --- |
| `OrderItem.description` | Texto libre y congelado del cliente (máximo 200 caracteres) que el comprobante muestra junto al producto; distinto de `notes`, que nunca va al comprobante |
| `clientRevisionRef`/`clientRevision` en `Order` | La integración numera sus revisiones del pedido; el ERP solo las compara |

Índices: los de las tablas anteriores; todo acceso filtra por `companyId`. No se indexa `modifiersKey`: la
identidad se compara dentro de las líneas de un mismo pedido, que son pocas.

## 4. Cómo guarda cada línea los modificadores elegidos

Al vender, el servidor copia en `OrderItemModifier` una fila por opción elegida (una implícita cuenta
como opción): `modifierName`, `optionName` (nulo si era implícita), `quantity`, `cost` y las
referencias. Nada del comprobante, del ticket ni de la cocina lee el catálogo vivo para esto. Hoy el
nombre del producto sí se lee vivo (`src/order/db_repository.ts` arma `productName` desde `Product`); los
modificadores no repiten ese patrón. Corregirlo para el producto queda fuera de este contrato.

| Campo | `priceSource = CATALOG` (restaurante, POS, mesas) | `priceSource = PROVIDED` (cliente de API) |
| --- | --- | --- |
| `productPrice` | `basePrice` + Σ(`cost` × `quantity`), calculado en el servidor | `precioUnitario` recibido, sin tocar |
| `basePrice` | Precio del producto al vender | `null` |
| `OrderItemModifier.cost` | Costo que se sumó | Costo informativo enviado por el cliente; **no suma** |
| `netTotal`/`total` | `productPrice` × cantidad menos descuento, como hoy | `productPrice` × cantidad |

`productPrice` es el precio final porque `calculate-order-item-totals.ts`, la cancelación de ítems
(`src/order/rounds/db_repository.ts`, `netTotal = productPrice × cantidad restante`) y
`recalculate-order-totals.ts` ya multiplican ese campo; con él final, ninguno cambia. Alternativa
rechazada: `productPrice` base y total de costos aparte, que obliga a tocar cada cálculo.

### Nota libre y modificadores

Verificado en el código: el texto libre que hoy escribe el mozo («sin cebolla», «bien picante») es
`OrderItem.notes` (`String?`, `prisma/schema.prisma`). Se captura en el borrador de la mesa y en la ronda
(`notes`, máximo 200 caracteres en `AddRoundSchema`, `src/table/schemas.ts`), se copia a
`OrderRoundItem.notes` y sale en la comanda como «Obs: …» (`create-kitchen-ticket-content.tsx`). No va al
comprobante (`document-lines.ts` no lo incluye). El código no tiene ningún concepto de «extras» aparte:
los extras del restaurante hoy son lo que el mozo escribe en esa nota, sin costo. Los documentos del
restaurante (HU-21) ya preveían los extras como modificadores con costo.

| Regla | Razón |
| --- | --- |
| `OrderItem.notes` se mantiene exactamente como está | Es texto libre y sin costo; sirve para lo que no cabe en un modificador |
| La nota convive con los modificadores en la misma línea y no los reemplaza | Los modificadores son estructurados y con costo; la nota no |
| La nota no entra en `modifiersKey` ni cambia el precio | La identidad de la línea es producto + modificadores; los platos (`DISH`) ya no se fusionan por esa nota, y para el resto la nota se comporta como hoy |
| En la comanda, los modificadores salen estructurados y la nota después, como «Obs:» | Cocina distingue lo elegido de lo escrito |
| La API acepta `notas` por línea (máximo 200), que se guarda en `OrderItem.notes` | Un cliente de API puede enviar texto libre igual que un mozo |

Observación del código que no se toca aquí: en `send-round.ts`, al sumar dos líneas de un producto que no
es `DISH`, la nota de la segunda se descarta. Con modificadores el comportamiento es el mismo.

### Unidad y otras convenciones del producto

| Convención del producto | Aplicación a modificadores | Razón |
| --- | --- | --- |
| `Product.unitType` (`UNIT` / `KG`); `OrderItem.unitType` se deriva del producto (`UNIT_TYPE_MAPPER`) | **La opción no tiene unidad.** Su `quantity` es un entero (veces que se elige) y `cost` es el importe por vez | Los modificadores no se pesan, no descuentan stock y no se venden sueltos; algo por peso («queso, 50 g») se modela como una opción de porción fija o como un producto |
| La unidad de la línea es la del producto | La API valida `cantidad` contra el producto: entera si es `UNIT`, decimal si es `KG` | Hoy `OrderItem.quantity` es decimal y la unidad sale del producto; los ejemplos usan productos por unidad |
| Unidad del comprobante electrónico (`NIU` en `document-lines.ts`) | Los modificadores no generan línea tributaria propia, así que no necesitan unidad de medida | Un ítem aparte descuadraría el comprobante (§8) |
| `companyId` en toda fila y baja lógica | `companyId` y `active` en modificador y opción (no `hidden`, que es del listado de productos del POS) | Se desactiva, no se borra |
| Importes decimales (`Decimal(10, 2)` donde ya hay precedente, como `Delivery.fee`) | `cost` y su copia con `Decimal(10, 2)` | Dos decimales, como el resto del dinero |
| `ProductType` (`SINGLE_PRODUCT`, `PACKAGE_PRODUCT`, `SERVICE_PRODUCT`, `DISH`) | Los modificadores se pueden asignar a cualquier tipo; `DISH` sigue sin fusionar líneas | El restaurante usa `DISH`; un servicio no descuenta stock |

Si más adelante una opción necesita unidad propia (por ejemplo, que consuma stock), se evalúa como un
producto agregado a la línea, no como una unidad en `ModifierOption`.

## 5. Identidad de la línea

Una línea es el par **producto + modificadores elegidos**.

`modifiersKey` = las opciones elegidas (las implícitas incluidas) con su cantidad, ordenadas por
`optionId`, como texto estable (`optionId:cantidad|optionId:cantidad`); sin modificadores es `""`. Se
calcula en un único helper en `src/modifier/` que usan el cliente y el servidor. Como toda elección es una
opción, la huella tiene una sola forma.

Regla de fusión: se suma a una línea existente solo si `productId` y `modifiersKey` coinciden y, como
hoy, el tipo de producto lo permite. Los platos (`DISH`) ya nunca se fusionan (`isDishProduct` en
`table-actions-menu.tsx`, `DishProductType` en `order-form-provider.tsx` y `send-round.ts`); se
conserva. La nota no forma parte de la huella (§4).

### Lugares que hoy identifican por `productId` y hay que cambiar

| Lugar | Qué hace hoy | Cambio |
| --- | --- | --- |
| `src/new-order/order-form-provider.tsx` `addOrderItem` (L178) | `findIndex` por `productId` y **reemplaza** la línea | Buscar por `productId` + `modifiersKey` |
| Ídem `addProduct` (L204) | `find` por `productId`; si existe, `increaseQuantity` | Buscar por clave; si el producto tiene modificadores, abrir el selector antes de agregar |
| Ídem `getOrderItemByProduct` (L471) | Devuelve la primera línea del producto | Devolver todas o sumar cantidades por producto para la insignia; el botón «+» actúa sobre una línea concreta |
| `src/new-order/store.ts` (L27, L32), `components/products-view/product-item.tsx` (L35), `products-searcher.tsx` (L342) | Consumen `getOrderItemByProduct` e `increaseQuantity(productId)` | Seguir el cambio de firma |
| `src/order/rounds/use-cases/send-round.ts` (L55–L84) | Valida productos y **suma** líneas del mismo `productId` | Agrupar por `productId` + `modifiersKey`; validar opciones y calcular precio en servidor |
| `src/order/rounds/types.ts` `RoundLineInput` y `src/table/schemas.ts` `AddRoundSchema` | Solo `productId`, `quantity`, `notes` | Añadir `modifiers: [{ modifierId, optionId?, quantity }]` |
| `src/order/rounds/db_repository.ts` `persist` (L475–L500) | Crea `OrderItem` y `OrderRoundItem` por línea | Crear también las filas `OrderItemModifier` y `modifiersKey` |
| `src/table/draft-repository.ts` (L161–L190) | Reconstruye el borrador desde `productId` y precio vivo | Incluir modificadores en el borrador JSON y recalcular nombres y costos desde la base |
| `src/table/components/table-order-view.tsx` (L176–L180, L499) | Fusiona por `productId`; la insignia cuenta por producto | Fusionar por clave; la insignia suma todas las líneas del producto |
| `src/table/components/table-actions-menu.tsx` (L212–L215, L264) | Fusiona por `productId`; `getCartQuantity` por producto | Igual |
| `src/table/types.ts` (`RoundItem`, `TableOrderItem`, `TableDraftItem`) | Sin modificadores | Añadir la lista de modificadores |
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
| Usuario con sesión (POS, mesas, rondas) | `CATALOG` | Ignora cualquier importe del cliente. Lee `Product.price` y las opciones de la base, valida y suma `cost × quantity` |
| Integración con su token | `PROVIDED` | Respeta `precioUnitario`. No suma costos ni recalcula nada. La API no tiene modo de que el ERP calcule el precio: el cálculo por catálogo es solo del POS |

| Regla | Razón |
| --- | --- |
| `PROVIDED` solo se acepta con el token de la integración; ninguna acción de sesión acepta un precio | Un cajero no debe fijar precios; hoy mesas y rondas ya releen el precio de la base y se conserva |
| En `CATALOG` se valida que cada modificador esté activo y asignado al producto, que la opción elegida esté activa y sea de ese modificador, que un modificador con opciones lleve opción y uno sin opciones no, y que se cumplan `minSelect`/`maxSelect` | La venta no debe llevar elecciones que el producto no ofrece |
| En `PROVIDED` se valida que el modificador exista (con `externalRef`) y que la opción, si el modificador tiene, sea suya; no se validan asignación ni mínimos | Esas reglas son de la integración; el ERP no sabe cuál rompe un cambio |
| En `PROVIDED`, un modificador u opción inactivo se acepta solo si esa línea ya lo tenía (misma `externalRef` de línea); en una línea nueva responde `422 MODIFICADOR_INACTIVO` u `OPCION_INACTIVA`, distintos de `*_DESCONOCIDO` | Una revisión que no toca esa línea no debe fallar porque se desactivó después; y el cliente distingue una sincronización que falta de un catálogo desactivado |
| En `PROVIDED`, `precioUnitario` es ≥ 0 con dos decimales y el `total` recibido iguala Σ(`cantidad` × `precioUnitario`) | El ERP no recalcula, pero detecta un total que no cuadra con sus líneas |
| El descuento por línea no se usa en pedidos `PROVIDED` (`discountAmount = 0`) | Todo ajuste comercial ya viene en el precio |
| La UI muestra el costo de lo elegido solo si `priceSource = CATALOG` y es distinto de cero | En `PROVIDED` no suma al precio y mostrarlo confundiría |

## 7. API de integraciones

Rutas bajo `/api/integrations/v1/...` con `Authorization: Bearer <token>`. La autenticación es un token fijo
y una única empresa, leídos de variables de entorno del ERP (§3): no hay clientes registrados, permisos ni
alcance por cliente. Los importes viajan como texto decimal con dos decimales.

Reglas comunes:

| Regla | Razón |
| --- | --- |
| Toda ruta exige el token correcto; la empresa es siempre `INTEGRATION_COMPANY_ID` y el cuerpo no la envía (si la envía y es distinta: `403`) | Una sola integración y una sola empresa |
| La API solo crea y actualiza filas con `externalRef` (las que ella creó); nunca toca lo creado en el ERP | Lo gestionado por la integración se distingue por `externalRef` |
| El producto se referencia solo por `id` | El SKU no es único en el esquema; hacerlo único cambiaría el catálogo. Alternativa rechazada: aceptar `sku` con un error de ambigüedad |
| Los límites de largo y de cantidad (nombres, `descripcion`, líneas por petición) son los de [`api-integraciones.md`](api-integraciones.md) | Un solo lugar; los que dependen del comprobante electrónico están a confirmar con FactPro |
| Un producto oculto del POS (`hidden`) se puede referenciar | `hidden` solo afecta al listado del POS |
| `cantidad` respeta la unidad del producto: entera si es `UNIT`, decimal si es `KG`; si no, `422 CANTIDAD_INVALIDA` | La unidad sale del producto, como hoy |
| `notas` (opcional, máximo 200) se guarda en `OrderItem.notes`; no afecta precio ni identidad | La nota libre sigue existiendo junto a los modificadores |
| La API solo escribe: modificadores, pedido y líneas. No hay rutas de pago ni de comprobante (§7.4) | El cobro y la facturación son del ERP |

**Los ejemplos de esta sección son datos que envía un cliente concreto de API (una aplicación de
confección de prendas) con sus propios nombres y precios. No son conceptos del ERP.** El restaurante se
ilustra en §9.1.

Formato de error común:

```json
{ "error": { "codigo": "OPCION_DESCONOCIDA", "mensaje": "Texto para mostrar", "detalle": [{ "campo": "lineas[1].modificadores[0].opcionReferencia", "valor": "opc-77" }] } }
```

| HTTP | Cuándo | `codigo` de ejemplo |
| --- | --- | --- |
| 400 | JSON mal formado, campo faltante o inválido, o un modificador con `costo` y `opciones` a la vez | `SOLICITUD_INVALIDA`, `COSTO_Y_OPCIONES` |
| 401 | Token ausente o distinto del configurado | `NO_AUTENTICADO` |
| 403 | `companyId` del cuerpo distinto de `INTEGRATION_COMPANY_ID` | `EMPRESA_NO_PERMITIDA` |
| 404 | Pedido, cliente, vendedor o producto inexistente en esa empresa | `NO_ENCONTRADO` |
| 409 | Conflicto de estado | `REVISION_OBSOLETA`, `REVISION_EN_CONFLICTO`, `PEDIDO_CON_COMPROBANTE` |
| 422 | Regla de negocio incumplida | `MODIFICADOR_DESCONOCIDO`, `MODIFICADOR_INACTIVO`, `OPCION_DESCONOCIDA`, `OPCION_INACTIVA`, `OPCION_REQUERIDA`, `OPCION_NO_APLICA`, `TOTAL_NO_COINCIDE`, `PRECIO_INVALIDO`, `CANTIDAD_INVALIDA` |
| 5xx | Fallo del ERP; el resultado es dudoso | `ERROR_INTERNO` |
| 503 | Token o empresa de la integración sin configurar en el ERP; no se ejecutó nada | `INTEGRACION_NO_CONFIGURADA` |

Un 5xx o un corte de red deja el resultado como dudoso: el cliente repite con la **misma**
`referenciaExterna`, y es seguro porque todas las rutas son idempotentes.

### 7.1 Sincronizar un modificador (crear, actualizar, desactivar)

`PUT /api/integrations/v1/modifiers/{referenciaExterna}`: crea el modificador si la referencia no existe
en la empresa de la integración, y lo reemplaza por el estado enviado si existe. El cuerpo es el **estado
completo**, así un reintento o dos sincronizaciones seguidas dan el mismo resultado. Un modificador lleva
**`costo`** (sin opciones) **o `opciones`** (cada una con su costo), nunca ambos.

Ejemplo con opciones (datos del cliente): `PUT /api/integrations/v1/modifiers/mod-talla`

```json
{
  "nombre": "Talla",
  "minimo": 1,
  "maximo": 1,
  "activo": true,
  "orden": 1,
  "productoIds": ["5b2e0c11-0000-0000-0000-00000000aaaa"],
  "opciones": [
    { "referenciaExterna": "talla-10", "nombre": "10", "costo": "-5.00", "activo": true, "orden": 1 },
    { "referenciaExterna": "talla-m", "nombre": "M", "costo": "0.00", "activo": true, "orden": 2 },
    { "referenciaExterna": "talla-xl", "nombre": "XL", "costo": "5.00", "activo": true, "orden": 3 }
  ]
}
```

Respuesta `201` si se creó, `200` si ya existía:

```json
{
  "id": "c7d4f0aa-0000-0000-0000-00000000bbbb",
  "referenciaExterna": "mod-talla",
  "creado": false,
  "activo": true,
  "costo": null,
  "opciones": [
    { "id": "d1", "referenciaExterna": "talla-10", "activo": true },
    { "id": "d2", "referenciaExterna": "talla-m", "activo": true },
    { "id": "d3", "referenciaExterna": "talla-xl", "activo": true }
  ]
}
```

Ejemplo sin opciones (datos del cliente): `PUT /api/integrations/v1/modifiers/mod-bordado`

```json
{
  "nombre": "Bordado",
  "costo": "6.00",
  "minimo": 0,
  "maximo": 1,
  "activo": true,
  "orden": 2,
  "productoIds": ["5b2e0c11-0000-0000-0000-00000000aaaa"]
}
```

Respuesta `201`: `{ "id": "c7d4…", "referenciaExterna": "mod-bordado", "creado": true, "activo": true, "costo": "6.00", "opciones": [] }`.
En el ERP quedó una opción implícita con ese costo; la respuesta no la muestra. El modificador
`mod-manga-larga` (costo 10.00, sin opciones) se sincroniza igual.

| Regla | Razón |
| --- | --- |
| `PUT` por referencia de modificador; la empresa es la configurada (el cuerpo no envía `companyId`) | La referencia es única por empresa |
| `costo` y `opciones` juntos: `400 COSTO_Y_OPCIONES`; ninguno de los dos: `400 SOLICITUD_INVALIDA` | Un modificador tiene el costo en sí o en sus opciones |
| Opción ausente del cuerpo: se desactiva, no se borra | El cuerpo es el estado completo y el catálogo nunca pierde lo que una venta usó |
| Pasar de `costo` a `opciones` (o al revés) desactiva la opción implícita o las opciones previas y crea las nuevas | Se desactiva, no se borra |
| `activo: false` en el modificador lo desactiva; no hay `DELETE` | Desactivar, no borrar |
| `productos` reemplaza las asignaciones **de ese modificador** | Las asignaciones de un modificador gestionado las manda la integración |
| La misma petición dos veces responde `200` con el mismo contenido | Idempotencia por `referenciaExterna` |
| Una `referenciaExterna` de opción repetida dentro del mismo cuerpo: `400`; la misma referencia en otro modificador es válida | La referencia de opción es única dentro de su modificador |
| Un producto (`productoIds`) de otra empresa o inexistente: `404` | Aislamiento por empresa |
| `costo` con más de dos decimales o no numérico: `400`; cero y negativo son válidos | Evita redondeos silenciosos; un costo negativo es un descuento |

En pedidos `PROVIDED` el costo es informativo (§6); se sincroniza igual para que el detalle del
comprobante use el mismo nombre y porque el modelo es uno solo.

### 7.2 Crear un pedido

`POST /api/integrations/v1/orders`. Crea una venta normal (`orderType = RETAIL`, `status = PENDING`,
`paymentStatus = PENDING`) con `externalRef` y `priceSource = PROVIDED` en sus líneas.
Cada modificador elegido se indica con `modificadorReferencia` y, si el modificador tiene opciones,
`opcionReferencia`.

Ejemplo (datos del cliente):

```json
{
  "referenciaExterna": "pedido-0042",
  "clienteId": "a3c1…",
  "vendedorId": "u-17",
  "total": "978.00",
  "lineas": [
    {
      "referenciaExterna": "det-1",
      "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa",
      "descripcion": "Camiseta sublimado Dry",
      "notas": "Entregar en bolsa individual",
      "cantidad": 6,
      "precioUnitario": "33.00",
      "modificadores": [
        { "modificadorReferencia": "mod-talla", "opcionReferencia": "talla-10", "cantidad": 1 },
        { "modificadorReferencia": "mod-manga-larga", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "det-2",
      "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa",
      "descripcion": "Camiseta sublimado Dry",
      "cantidad": 16,
      "precioUnitario": "38.00",
      "modificadores": [
        { "modificadorReferencia": "mod-talla", "opcionReferencia": "talla-m", "cantidad": 1 },
        { "modificadorReferencia": "mod-manga-larga", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "det-3",
      "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa",
      "descripcion": "Camiseta sublimado Dry",
      "cantidad": 4,
      "precioUnitario": "43.00",
      "modificadores": [
        { "modificadorReferencia": "mod-talla", "opcionReferencia": "talla-xl", "cantidad": 1 },
        { "modificadorReferencia": "mod-manga-larga", "cantidad": 1 }
      ]
    }
  ]
}
```

Comprobación del total: 6 × 33.00 + 16 × 38.00 + 4 × 43.00 = 198.00 + 608.00 + 172.00 = 978.00. El
cliente calculó cada precio unitario con sus propias reglas; el ERP no lo recalcula.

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
      "notas": "Entregar en bolsa individual",
      "modificadores": [
        { "modificador": "Talla", "modificadorReferencia": "mod-talla", "opcion": "10", "opcionReferencia": "talla-10", "cantidad": 1, "costo": "-5.00" },
        { "modificador": "Manga larga", "modificadorReferencia": "mod-manga-larga", "opcion": null, "opcionReferencia": null, "cantidad": 1, "costo": "10.00" }
      ]
    }
  ]
}
```

| Regla | Razón |
| --- | --- |
| Idempotencia: si ya existe un pedido con esa `referenciaExterna`, responde `200` con `reutilizado: true` y el pedido actual, sin crear nada ni comparar el cuerpo | Un reintento devuelve lo ya creado; los cambios van por 7.3 |
| Cada línea guarda su `referenciaExterna` (única por pedido) | Permite que 7.3 actualice una línea concreta |
| Modificador inexistente: `422 MODIFICADOR_DESCONOCIDO`; opción inexistente en ese modificador: `422 OPCION_DESCONOCIDA`; modificador u opción inactivo: `422 MODIFICADOR_INACTIVO` / `OPCION_INACTIVA`; todos los problemas en una sola respuesta; no se crea nada | El pedido nunca referencia algo inexistente ni inactivo; el cliente sincroniza primero y reintenta |
| Modificador con opciones sin `opcionReferencia`: `422 OPCION_REQUERIDA`; sin opciones y con `opcionReferencia`: `422 OPCION_NO_APLICA` | La elección debe coincidir con la forma del modificador |
| `total` distinto de Σ(`cantidad` × `precioUnitario`): `422 TOTAL_NO_COINCIDE` | Detecta un cálculo roto del cliente sin recalcularlo |
| Una sola transacción: pedido, líneas y copias de modificadores | Nunca queda un pedido a medias |
| El pedido nace sin caja, sin pagos, sin comprobante y sin movimientos de stock (`cashShiftId` nulo, que el esquema ya permite) | Todo eso lo produce el cobro en caja, con el flujo del ERP (§7.4) |
| Cliente y vendedor deben ser de la misma empresa: si no, `404` | Aislamiento por empresa |

### 7.3 Actualizar las líneas de un pedido (nueva revisión)

`PUT /api/integrations/v1/orders/{referenciaExterna}/lines`. Reemplaza las líneas y el total por las de
la revisión que envía el cliente. Solo opera sobre pedidos creados por la API (con `externalRef`).

Ejemplo (datos del cliente):

```json
{
  "revisionReferencia": "rev-0042-2",
  "revisionNumero": 2,
  "total": "1021.00",
  "lineas": [
    { "referenciaExterna": "det-1", "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa", "descripcion": "Camiseta sublimado Dry", "cantidad": 6, "precioUnitario": "33.00",
      "modificadores": [{ "modificadorReferencia": "mod-talla", "opcionReferencia": "talla-10", "cantidad": 1 }, { "modificadorReferencia": "mod-manga-larga", "cantidad": 1 }] },
    { "referenciaExterna": "det-2", "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa", "descripcion": "Camiseta sublimado Dry", "cantidad": 16, "precioUnitario": "38.00",
      "modificadores": [{ "modificadorReferencia": "mod-talla", "opcionReferencia": "talla-m", "cantidad": 1 }, { "modificadorReferencia": "mod-manga-larga", "cantidad": 1 }] },
    { "referenciaExterna": "det-3", "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa", "descripcion": "Camiseta sublimado Dry", "cantidad": 5, "precioUnitario": "43.00",
      "modificadores": [{ "modificadorReferencia": "mod-talla", "opcionReferencia": "talla-xl", "cantidad": 1 }, { "modificadorReferencia": "mod-manga-larga", "cantidad": 1 }] }
  ]
}
```

Comprobación del total: 6 × 33.00 + 16 × 38.00 + 5 × 43.00 = 198.00 + 608.00 + 215.00 = 1021.00
(respecto de 7.2, la línea `det-3` pasó de 4 a 5 unidades).

Respuesta `200`: el pedido completo con el formato de 7.2 más `"revisionAplicada": 2`.

| Regla | Razón |
| --- | --- |
| Las líneas se emparejan por su `referenciaExterna`: se actualizan las que existen, se crean las nuevas y las ausentes **se eliminan en el ERP** | El cuerpo es el estado completo de la revisión; el historial de revisiones vive en el cliente |
| Misma `revisionReferencia` y `revisionNumero` que la aplicada: `200` con el estado actual | Idempotencia por referencia de revisión |
| `revisionNumero` menor al aplicado: `409 REVISION_OBSOLETA` | Una petición vieja no debe pisar una revisión más nueva si llega tarde |
| Mismo `revisionNumero` con otra `revisionReferencia` (o la misma referencia con otro número): `409 REVISION_EN_CONFLICTO` | «Obsoleta» le diría al cliente que envíe una más nueva, y no es el caso: es un error de numeración del cliente que solo se corrige renumerando |
| Pedido con comprobante emitido: `409 PEDIDO_CON_COMPROBANTE` | Un comprobante emitido no se cambia por líneas |
| Misma transacción, con el pedido bloqueado, que recalcula `Order.total` con `recalculateOrderTotals` y verifica que cuadre con el `total` enviado (`422 TOTAL_NO_COINCIDE` si no) | Es el único punto que recalcula totales |
| Solo pedidos creados por la API (con `externalRef`); uno creado en el ERP: `404` | La API no toca lo creado en el ERP |
| Con abonos ya cobrados la revisión se acepta y el saldo pasa a ser el nuevo total menos lo pagado; el cliente lee el estado de pago por sus vistas | El cobro es del ERP. Si el total baja de lo pagado, está pendiente (§12) |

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
| Estado de pago parcial | Un valor nuevo (`PARTIAL`) en `OrderPaymentStatus`, o derivarlo de «pendiente con pagos». Se usa el valor nuevo: un estado explícito evita deducirlo de los pagos en cada consulta. Hay que revisar todo lo que compara `paymentStatus` (los archivos de §10) |
| Comprobante | Se emite con el pago que lleva el saldo a cero, en la misma transacción, como hoy; boleta o factura y cliente se eligen ahí. Un abono no emite comprobante |
| Caja y reportes | El cierre de caja suma los pagos de pedidos con abonos; las ventas siguen contándose al saldarse (el detalle está pendiente, §12) |
| Pantalla de pedidos por cobrar | Lista pedidos pendientes o parciales sin sesión, con su saldo; el cajero elige uno y cobra (dónde vive esa pantalla está pendiente, §12) |
| Prellenado | El cobro conserva vendedor y cliente del pedido y solo los cambia si el cajero lo decide |

## 8. Cómo se ven en el comprobante y en la UI del ERP

### Comprobante, ticket y PDF

`src/document/document-lines.ts` es la proyección única para FactPro, PDF, ticket y térmica
(`src/printing/receipt-builder.ts`, `src/document/factpro/gateway.ts`). Se amplía `DocumentLine` con
`description` y `modifiers`, y todos los destinos leen de ahí.

| Destino | Cómo se ve |
| --- | --- |
| Línea del comprobante electrónico (FactPro) | Un solo ítem por línea: nombre del producto + `description` + modificadores («Modificador: opción», o solo el nombre si no tiene opciones), con cantidad y precio unitario final. El largo máximo del texto del ítem está a confirmar con FactPro |
| Ticket y PDF | El mismo texto, con los modificadores en sublíneas indentadas («+ Extra queso», «+ Salsas: Ají»; con cantidad, «+ Extra queso ×2») |
| Costo de lo elegido | Solo con `priceSource = CATALOG` y distinto de cero, junto a la sublínea («+ Extra queso S/ 3.00», «− Sin papas S/ 2.00») |
| Nota libre | No va al comprobante, como hoy |
| Comanda de cocina | Modificadores bajo el nombre del plato, tomados de `OrderItemModifier` mediante `OrderRoundItem.orderItemId` (ya único), y después la nota como «Obs:»; no hace falta otra copia |
| Totales | No cambian: salen del precio unitario final de cada línea |

Los modificadores no generan ítems tributarios propios: un ítem aparte con precio cero o parcial
descuadraría el comprobante.

### UI

| Pantalla | Cambio |
| --- | --- |
| Ficha de producto | Sección «Modificadores»: asignar y ordenar los modificadores activos (según `docs/design/product-drawer.md` y `DESIGN.md`) |
| Catálogo de modificadores (nueva, en configuración) | Crear y editar modificadores del ERP: nombre, **costo** (si no tiene opciones) u **opciones** con su costo, y mínimo y máximo de opciones. Los gestionados por la integración se listan con la insignia «Gestionado por <nombre>» (`INTEGRATION_NAME`) |
| Selector al agregar un producto (POS, mesas, rondas) | Si el producto tiene modificadores activos, un selector antes de agregar: un modificador sin opciones es una casilla con cantidad; uno con opciones, una lista de opciones. Sin modificadores, el comportamiento actual. El campo de nota libre se mantiene |
| Carrito, borrador de mesa y detalle de pedido | Cada línea muestra sus modificadores; el botón «+» actúa sobre esa línea |

### Bloquear la edición de lo gestionado por la integración

**Recomendación: bloquearla en el servidor** (decidido por el founder). Razón: pedir que no se edite
deja una sobrescritura silenciosa en la siguiente sincronización; bloquear cuesta poco porque
`externalRef` ya marca la fila.

| Qué | Regla |
| --- | --- |
| Modificadores y opciones con `externalRef` no nulo | Campos deshabilitados; las acciones de servidor rechazan con «Lo administra una integración externa (<nombre>)» (sin el paréntesis si `INTEGRATION_NAME` no está configurada) |
| Asignar o quitar un modificador gestionado de un producto desde el ERP | Bloqueado: las asignaciones las manda la integración |
| Dónde se aplica | En la acción de servidor y en el repositorio, no solo en el formulario; la UI solo lo refleja |
| Pedidos y líneas gestionados por la integración | Los usuarios no editan sus productos ni precios; sí pueden cobrarlos con los flujos normales; la cancelación está pendiente (§12) |
| Un producto que solo vende la integración | El administrador puede ocultarlo del POS con `hidden`, que ya existe |

## 9. Ejemplos de punta a punta

### 9.1 Restaurante (`CATALOG`)

El mozo toma dos hamburguesas desde la mesa. Producto «Hamburguesa clásica» (`DISH`), precio 25.00, con
cuatro modificadores asignados:

| Modificador | Opciones y costo | Mín. / máx. |
| --- | --- | --- |
| Punto de cocción | Jugoso 0.00 · Término medio 0.00 · Bien cocido 0.00 | 1 / 1 |
| Extra queso | Sin opciones, costo 3.00 | 0 / 1 |
| Salsas | Mayonesa 1.00 · Ají 1.50 | 0 / 2 |
| Sin papas | Sin opciones, costo −2.00 | 0 / 1 |

La ronda llega al servidor sin ningún importe (el servidor los lee de la base):

```json
{
  "roundId": "5a0e…",
  "tableId": "t-12",
  "items": [
    {
      "productId": "p-hamburguesa",
      "quantity": 2,
      "notes": "sin cebolla, bien picante",
      "modifiers": [
        { "modifierId": "m-coccion", "optionId": "o-bien-cocido", "quantity": 1 },
        { "modifierId": "m-extra-queso", "quantity": 1 },
        { "modifierId": "m-salsas", "optionId": "o-aji", "quantity": 1 }
      ]
    }
  ]
}
```

| Resultado | Valor |
| --- | --- |
| Precio unitario | 25.00 + 0.00 + 3.00 + 1.50 = **29.50**; total de la línea 59.00 |
| `OrderItem` | `productPrice = 29.50`, `basePrice = 25.00`, `priceSource = CATALOG`, `notes = "sin cebolla, bien picante"` |
| `OrderItemModifier` | «Punto de cocción» / «Bien cocido» / 0.00 · «Extra queso» (sin opción) / 3.00 · «Salsas» / «Ají» / 1.50, cada uno con cantidad 1 |
| Otra hamburguesa con «Jugoso» y sin extras | Es **otra línea** (otra huella); la misma elección en distinto orden se suma a esta |

Comanda de cocina:

```text
2 x Hamburguesa clásica
   Punto de cocción: Bien cocido
   + Extra queso
   Salsas: Ají
   Obs: sin cebolla, bien picante
```

Línea del comprobante: «Hamburguesa clásica · Punto de cocción: Bien cocido · Extra queso · Salsas: Ají»,
cantidad 2, precio unitario 29.50, total 59.00. En el ticket impreso las sublíneas muestran «+ Extra queso
S/ 3.00» y «+ Salsas: Ají S/ 1.50»; la opción con costo 0.00 no muestra importe. La nota no va al
comprobante.

### 9.2 Cliente de API (`PROVIDED`)

**Datos de un cliente concreto, no conceptos del ERP.** El cliente sincronizó los modificadores del 7.1 y
el pedido del 7.2; el cajero lo cobra después en el ERP. Para la línea `det-1`:

| Resultado | Valor |
| --- | --- |
| Precio unitario | **33.00**, el que envió el cliente (calculó 28.00 − 5.00 + 10.00 con sus reglas); el ERP no lo recalcula |
| `OrderItem` | `productPrice = 33.00`, `basePrice = null`, `priceSource = PROVIDED`, `externalRef = "det-1"`, `notes = "Entregar en bolsa individual"` |
| `OrderItemModifier` | «Talla» / «10» / −5.00 y «Manga larga» (sin opción) / 10.00, cantidad 1; informativos, no suman |
| Línea del comprobante | «Servicio de confección · Camiseta sublimado Dry · Talla: 10 · Manga larga», cantidad 6, precio unitario 33.00, total 198.00; sin importes por modificador porque no suman al precio |

El pedido se cobra y se factura luego con el flujo normal del ERP (§7.4).

## 10. Impacto

### Migración

- Una migración Prisma aditiva: 4 tablas nuevas (`Modifier`, `ModifierOption`, `ProductModifier`,
  `OrderItemModifier`; sin tablas de clientes de API), un enum `PriceSource`, un índice único
  parcial en SQL (una opción implícita activa por modificador) y columnas nuevas en `OrderItem` y
  `Order`. El estado de pago parcial (§7.4) añade un valor al enum `OrderPaymentStatus`.
- Sin reescritura de datos ni bloqueos largos: todas las columnas son nulas o con valor por defecto.
- Se informa en el PR, porque `npm run build` aplica migraciones (`AGENTS.md`).
- Variables de entorno nuevas del ERP: `INTEGRATION_API_TOKEN`, `INTEGRATION_COMPANY_ID` y `INTEGRATION_NAME`
  (opcional); se documentan en `.env.example` sin valores reales. Sin las dos obligatorias, las rutas de la
  integración responden 503.
- Quien lea `public` por vistas no se ve afectado mientras no se cambien columnas existentes; conviene
  avisarle antes del despliegue.

### Datos existentes

| Dato | Efecto |
| --- | --- |
| `OrderItem` existentes | `modifiersKey = ""`, `priceSource = CATALOG`, sin filas de `OrderItemModifier`; `notes` intacto; se ven igual que hoy |
| Productos existentes | Sin modificadores asignados; la venta no cambia hasta que se asigne uno |
| Borradores de mesa abiertos (`TableSession.draft`) | Elementos sin `modifiers` se leen como lista vacía |
| Comprobantes ya emitidos | No se tocan |

### Código afectado

Lo de §5, más:

- Nuevo módulo `src/modifier/` (esquemas Zod, repositorio, casos de uso de catálogo, helper de
  `modifiersKey`) y la autenticación de la integración (token fijo y empresa única, leídos de variables de entorno).
- Rutas nuevas bajo `src/app/api/integrations/v1/`, cuyos casos de uso comparten validación con las
  acciones de sesión.
- Cobro de pedidos sin sesión, pagos parciales y pantalla de pedidos por cobrar (§7.4), con cambios en
  `src/table/payment-repository.ts`, `src/order/use-cases/split-payments.ts`,
  `src/cash-shift/db_repository.ts` y todo lo que compara `paymentStatus` (`src/order/db_repository.ts`,
  `src/order/rounds/db_repository.ts`, `src/table/db_repository.ts`, `src/delivery/db_repository.ts`,
  `src/dashboard/db_repository.ts`, `src/document/db_repository.ts`,
  `src/order/use-cases/sales-order-status-filter.ts`).
- `src/document/document-lines.ts`, `src/printing/receipt-builder.ts`,
  `src/printing/create-kitchen-ticket-content.tsx` y `src/document/factpro/gateway.ts` (§8).
- `src/order/actions.ts` (`create`): validar y calcular precio de modificadores en servidor para `CATALOG`.

### Pruebas (títulos)

Dinero y autorización primero, en `src/modifier/__TEST__/` y `src/order/__TEST__/`:

- suma el costo de lo elegido al precio unitario en `CATALOG`, con costo cero y con costo negativo
- rechaza un precio unitario negativo por costos negativos
- ignora el precio enviado por una sesión de usuario
- respeta `precioUnitario` y no suma costos en `PROVIDED`
- rechaza `PROVIDED` sin el token de la integración
- un modificador sin opciones se elige sin opción y uno con opciones la exige
- rechaza modificadores no asignados, inactivos o fuera de `minSelect`/`maxSelect` en `CATALOG`
- pasar un modificador de sin opciones a con opciones no altera pedidos ya vendidos
- la nota libre se conserva en la línea junto a los modificadores y no cambia el precio ni la huella
- no fusiona el mismo producto con modificadores distintos, en carrito, mesa y rondas
- fusiona el mismo producto con los mismos modificadores en distinto orden
- conserva el nombre y el costo de lo elegido aunque el catálogo cambie
- cancelar parte de una línea con modificadores recalcula con el precio final
- sincronizar dos veces el mismo modificador no duplica ni cambia nada
- rechaza un modificador con `costo` y `opciones` a la vez
- una opción ausente del cuerpo se desactiva y no se borra
- un token ausente o distinto responde 401
- sin `INTEGRATION_API_TOKEN` o sin `INTEGRATION_COMPANY_ID` las rutas responden 503 y no ejecutan nada
- un `companyId` distinto de `INTEGRATION_COMPANY_ID` responde 403 y no escribe en ninguna empresa
- el token se compara en tiempo constante, también con tokens de distinto largo
- sin `companyId` en el cuerpo, todo se crea en `INTEGRATION_COMPANY_ID`
- la API no actualiza modificadores ni pedidos creados en el ERP (sin `externalRef`)
- la misma `referenciaExterna` de opción puede existir en dos modificadores y cada línea resuelve la de su modificador
- un modificador u opción inactivo en una línea nueva responde `MODIFICADOR_INACTIVO` / `OPCION_INACTIVA`, y se acepta en una línea que ya lo tenía
- una revisión con otra `revisionReferencia` y el mismo `revisionNumero` responde `REVISION_EN_CONFLICTO` y no cambia nada
- una revisión con abonos cambia el saldo; con comprobante responde `PEDIDO_CON_COMPROBANTE`
- una línea ausente de la revisión se elimina del pedido
- los límites de largo y de cantidad de la API responden `400 SOLICITUD_INVALIDA`
- referenciar un producto solo por `id`: un producto de otra empresa responde 404
- crear dos veces el mismo pedido devuelve el original; revisión vieja responde 409
- una actualización de líneas con total que no cuadra no cambia nada
- rechaza una cantidad decimal en un producto por unidad y acepta decimales en uno por peso
- un pedido creado por la API se cobra en caja y emite comprobante igual que uno del POS
- un abono deja el pedido en pago parcial y no emite comprobante
- el pago que salda emite el comprobante en la misma transacción
- un abono entra en el cierre de caja del turno en que se cobró
- no permite cobrar más que el saldo ni cobrar dos veces el mismo saldo
- el cobro conserva el vendedor y el cliente del pedido
- un modificador gestionado por un cliente no se edita desde acciones de sesión

### Riesgos

| Riesgo | Mitigación |
| --- | --- |
| Quedan lugares que fusionan por `productId` y suman líneas distintas | La lista de §5 sale de buscar `productId` y `quantity +`; la prueba de no fusión cubre carrito, mesa y rondas; revisar en el PR |
| `productPrice` pasa a significar «precio final con modificadores» | Queda documentado aquí; es la razón de que los cálculos no cambien |
| La opción implícita aparece donde no debe (listados, selector) | Todo acceso de UI y API filtra `implicit` y muestra «el costo del modificador»; probar ambos caminos |
| Un restaurante reemplaza sus «extras» de texto por modificadores y la nota queda duplicada | La nota se mantiene; es decisión del negocio qué pasa a modificador (se asignan al producto cuando quiera) |
| El nombre del producto en comprobantes se lee vivo, no copiado | Fuera de este alcance; los modificadores sí se copian. Conviene abrirlo como tarea aparte |
| Reportes por producto (`src/dashboard`) pierden detalle si un cliente vende todo con un solo producto | Aceptable al inicio; si hace falta, reportar por `OrderItemModifier` o `description` |
| Sobrescritura por edición manual | Bloqueo en servidor (§8) |
| Un pedido llega antes que su modificador | `422 MODIFICADOR_DESCONOCIDO`; el cliente sincroniza primero |
| Límites de largo del comprobante electrónico (FactPro) sin confirmar | La API usa límites conservadores (`api-integraciones.md`) marcados «a confirmar con FactPro»; subirlos después no rompe a ningún cliente |
| El flujo de cobro de hoy no cobra en partes ni sin sesión | Es trabajo del ERP y hay que hacerlo antes de que un cliente de API venda de verdad (§7.4); sin él, los pedidos de API no se pueden cobrar |
| El abono no entra en el cierre de caja ni en reportes mientras el pedido no esté `PAID` | Cambio explícito en caja y reportes (§7.4); el detalle está pendiente (§12) |
| Pedidos de API pendientes durante semanas contaminan listados de pendientes | Pantalla propia de pedidos por cobrar; no reutilizar la sesión de Para llevar |
| Token fijo filtrado o que debe rotarse | **Rotación**: cambiar `INTEGRATION_API_TOKEN` en el ERP y en el cliente y redesplegar ambos; mientras los dos valores no coincidan, las peticiones responden 401. No hay expiración ni refresco: tratarlo como secreto y no guardarlo en el repositorio |
| El ERP se despliega sin las variables de la integración | Las rutas responden 503 y no se abren; probar el despliegue con la variable ausente |
| Una segunda integración o empresa exige volver a introducir clientes y alcance | Se acepta: hoy hay una sola. Añadir `companyId` opcional ya está previsto; migrar `externalRef` a un cliente sería un cambio posterior |
| `Order.companyId` es nulo en datos antiguos | Las rutas nuevas la exigen y filtran por ella; no se corrigen los datos antiguos aquí |

## 11. Decisiones del contrato de la API

Decididas por el founder; el detalle y la razón de cada una están en
[`api-integraciones.md`](api-integraciones.md) (§7).

| Tema | Decisión |
| --- | --- |
| Producto | Se referencia solo por `id`; no hay `sku` ni `SKU_AMBIGUO` |
| Referencias | Una para el modificador y otra para cada opción, única dentro de su modificador; la línea nombra las dos |
| `descripcion` de la línea | Se acepta: texto libre que sale en el comprobante, distinto de `notas` |
| Revisión con abonos | Se acepta; el saldo es el nuevo total menos lo pagado |
| Revisión con comprobante | `409 PEDIDO_CON_COMPROBANTE` |
| Línea ausente de la revisión | Se elimina en el ERP |
| Mismo `revisionNumero` con otra `revisionReferencia` | `409 REVISION_EN_CONFLICTO` (código propio: no es una revisión vieja) |
| Modificador u opción inactivo en una línea nueva | `MODIFICADOR_INACTIVO` y `OPCION_INACTIVA` |
| Límites de largo y de cantidad | Los de `api-integraciones.md`; los de nombres, `descripcion` y líneas por petición, conservadores y **a confirmar con FactPro** |
| Precio | La API siempre respeta `precioUnitario`; el ERP no calcula precios por la API |
| Comprobante del pedido de la API | Se emite con el pago que salda el pedido, como hoy |

## 12. Decisiones pendientes del ERP

No son decisiones de la API sino del ERP; ninguna cambia el contrato de la API.

1. **Alcance del restaurante.** ¿Este trabajo entrega también el selector de modificadores del restaurante
   (POS, mesas, comandas) o solo el modelo y la API, dejando esa UI para después? El modelo es el mismo;
   cambia cuánta UI entra primero.
2. **Cobro en partes de pedidos sin sesión** (§7.4). Hoy el flujo no cobra en partes ni sin sesión.
   Pendiente decidir:
   - Si se construye como parte de este trabajo o antes, como tarea propia. Sin él, un pedido de la API no se
     puede cobrar.
   - **Pantalla de pedidos por cobrar:** una pantalla nueva o reutilizar Para llevar de Mesas. Los pedidos de
     la API pueden quedar pendientes semanas y Para llevar es para pedidos del día.
   - **Abonos en caja y en ventas:** el abono es dinero que entra a la caja ese día (se plantea sumarlo al
     cierre por fecha de pago), pero la venta se cuenta al saldarse. Falta decidir si se acepta esa
     separación entre «cobrado en el turno» y «venta pagada».
   - **Recibo del abono:** si el abono entrega algún recibo (no emite comprobante; eso ya está decidido).
   - **Cancelación:** si un usuario del ERP puede cancelar un pedido gestionado por la integración o solo la
     integración; qué pasa con los abonos de un pedido cancelado; y si, al retirarse la integración, lo que
     gestionaba queda bloqueado para siempre o el administrador puede «tomar control» (quitar `externalRef`).
   - **Total menor a lo pagado:** si una revisión deja el total por debajo de lo ya cobrado, cómo lo resuelve
     el cajero (devolución, saldo a favor o nota).
