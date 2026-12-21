# Modificadores de producto

Modificadores de producto en el ERP: el modelo, cómo guarda cada línea lo elegido, la identidad de la línea, la regla de precio, el catálogo, la ficha de producto, el selector al vender y cómo se ven las líneas en cada superficie. Cubre dos usos con un solo modelo: el restaurante (el ERP suma el costo de lo elegido al precio del producto) y una integración externa que fija el precio unitario (el ERP lo respeta). Todo lleva `companyId`.

El contrato de la API para el cliente externo está en [`api-integraciones.md`](api-integraciones.md) (y su OpenAPI, [`api-integraciones.openapi.yaml`](api-integraciones.openapi.yaml)). El cobro en partes de los pedidos que crea la integración está en [`pedidos-por-cobrar.md`](pedidos-por-cobrar.md).

## Contexto y principio

**El ERP no conoce el dominio de ningún cliente.** Para el ERP existen productos, **modificadores**, **opciones** y **costos**; nada más. Una integración externa (otra aplicación, en otro repositorio) es un cliente más de su API, identificado por un token fijo. El modelo, las rutas, la UI y los mensajes hablan solo de modificador, opción, costo e integración. Los ejemplos de este documento son datos ficticios: un restaurante con «Hamburguesa clásica», «Limonada» y «Combo familiar», y una integración llamada «Tienda Web».

Un pedido creado por la integración es una venta normal y **sigue el flujo que el ERP ya tiene**: el cajero lo cobra en la caja abierta desde el ERP y el comprobante se emite con el flujo normal. La integración escribe tres cosas: sincroniza modificadores, crea el pedido con sus líneas y modificadores, y reemplaza las líneas cuando hay una revisión nueva. Los pagos no entran por la API.

Hay **una sola integración y una sola empresa**, configuradas con variables de entorno del ERP (§3). No hay tablas de clientes de API, permisos ni alcance por cliente.

## 1. Resumen

| Tema | Decisión | Razón |
| --- | --- | --- |
| Concepto | **Modificador** (nombre libre) con **opciones** opcionales; todo tiene **costo** (cero o negativo incluidos) | Cubre «Extra queso +3.00», «Punto de cocción» con opciones y cualquier cosa que un cliente quiera mostrar |
| Modificador sin opciones | **Opción implícita**: el costo vive siempre en una opción, y el modificador sin opciones tiene una única opción oculta | Una sola ruta de elección, validación, copia y huella; el costo nunca está en dos lugares (§3) |
| Estructura | **Modificadores reutilizables** asignados a productos (`Modifier` + `ModifierOption` + `ProductModifier`) | «Por producto» es el caso particular de un modificador asignado a un solo producto; lo contrario obliga a duplicar |
| Precio de la línea | `OrderItem.productPrice` es el **precio unitario final** | Descuentos, rondas, cancelaciones y totales ya calculan con ese campo y no cambian |
| Copia en la venta | `OrderItemModifier` con nombre y costo congelados | Un cambio posterior en el catálogo no altera pedidos viejos |
| Nota libre | `OrderItem.notes` convive con los modificadores | La nota es texto sin costo; el modificador es estructurado y con costo (§4) |
| Identidad de la línea | `productId` + `modifiersKey` (huella de las opciones elegidas) | El mismo producto con otras opciones es otra línea |
| Origen de una fila | `externalRef` no nulo = la fila la gestiona la integración (sin FK a un cliente ni booleano aparte) | Una sola fuente de verdad: no hay estados incoherentes |
| Edición de lo gestionado | **Bloqueada en el servidor** para los usuarios; solo la edita la integración | Evita sobrescrituras silenciosas |
| Autenticación | Token fijo en `INTEGRATION_API_TOKEN` y empresa única en `INTEGRATION_COMPANY_ID` | Una sola integración y una sola empresa |
| Precio por la API | La API siempre respeta `precioUnitario`; el ERP no calcula precios por ella y solo verifica el total | El cliente es dueño de su regla de precio; el cálculo por catálogo es solo de las ventas con sesión (§6) |
| Cobro y comprobante | Flujo del ERP, no la API, con abonos y saldo ([`pedidos-por-cobrar.md`](pedidos-por-cobrar.md)) | Un pedido de API se cobra y factura igual que uno del POS |
| Unidad de la opción | Sin unidad: `quantity` entera, sin `unitType` | Los modificadores no se pesan ni descuentan stock (§4) |

## 2. Por producto o modificadores reutilizables

| Criterio | Por producto | Reutilizables |
| --- | --- | --- |
| Un cliente que vende todo con un solo producto | Equivalente | Equivalente: sus modificadores se asignan a ese producto |
| Restaurante | «Punto de cocción» o «Extra queso» se vuelven a crear en cada plato (decenas de copias que se editan una a una) | Se crea una vez y se asigna a N platos; un cambio de costo se hace en un lugar |
| Sincronización de un cliente | Tendría que conocer cada producto y enviar una copia por producto | Se sincroniza el modificador una vez y se asigna a los productos que quiera |
| Modelo | Una tabla menos | Una tabla puente más (`ProductModifier`) |
| Excepción de un plato | Natural | Se asignan solo los modificadores que aplican; si una opción necesita otro costo, se crea otro modificador |

**Decisión: modificadores reutilizables.** Cubre el caso por producto sin pérdida y evita duplicación en el restaurante. Alternativa rechazada: modificadores propios de cada producto (una fila por producto).

## 3. Modelo de datos

Los modelos están en [`prisma/schema.prisma`](../prisma/schema.prisma): `Modifier`, `ModifierOption`, `ProductModifier`, `OrderItemModifier` y el enum `PriceSource` (`CATALOG`: el ERP calcula el precio desde el catálogo; `PROVIDED`: el cliente de API fijó el precio unitario). Todos los cambios fueron aditivos: tablas nuevas y columnas nuevas nulas o con valor por defecto, para no romper a quien lee `public` por vistas.

Vocabulario del modelo, la API y la UI:

| Concepto | Modelo | API | UI |
| --- | --- | --- | --- |
| Modificador | `Modifier` | `modificador` | «Modificador» |
| Opción de un modificador | `ModifierOption` | `opcion` | «Opción» |
| Importe que suma o resta | `cost` | `costo` | «Costo» |

| Modelo | Qué guarda |
| --- | --- |
| `Modifier` | Nombre libre, `minSelect` (opciones distintas como mínimo; 0 = opcional), `maxSelect` (como máximo; `null` = sin límite; 1 = elección única), `active`, `sortOrder` y `externalRef` |
| `ModifierOption` | Nombre, `cost` (`Decimal(10, 2)`: cero, positivo o negativo), `implicit` (la opción oculta de un modificador sin opciones, que repite su nombre), `active`, `sortOrder` y `externalRef` (nulo en la implícita) |
| `ProductModifier` | La asignación de un modificador a un producto, con `sortOrder` (el orden en que se ofrece al vender) y `companyId` redundante para filtrar sin unir tablas |
| `OrderItemModifier` | La copia de lo elegido en una línea vendida: `modifierName`, `optionName` (nulo si era implícita), `quantity`, `cost` por unidad y las referencias externas; `modifierId` y `optionId` sin clave foránea |
| `OrderItem` | Gana `modifiersKey` (`""` por defecto), `basePrice`, `priceSource` (`CATALOG` por defecto), `description` (máximo 200), `externalRef` (único por pedido) |
| `Order` | Gana `externalRef` (único por empresa), `clientRevisionRef`, `clientRevision`, `revisedAt` (última revisión de la integración) y `paidAt` (fecha de venta de un pedido cobrado en partes) |
| `Payment` | Gana los campos del cobro en partes y de la anulación de abonos ([`pedidos-por-cobrar.md`](pedidos-por-cobrar.md)) |

### Integración: configuración y marca de lo gestionado

| Variable | Obligatoria | Qué es |
| --- | --- | --- |
| `INTEGRATION_API_TOKEN` | Sí | Token Bearer que el ERP espera. Fijo: no expira ni se refresca |
| `INTEGRATION_COMPANY_ID` | Sí | La única empresa sobre la que opera la integración |
| `INTEGRATION_NAME` | No | Nombre para la insignia «Gestionado por <nombre>»; sin ella, «Lo administra una integración externa» |

Las variables se documentan en `.env.example` sin valores y se leen en cada petición.

| Decisión | Razón |
| --- | --- |
| El token se compara en tiempo constante (resumen SHA-256 de ambos valores y `timingSafeEqual`) | Una comparación normal filtra por tiempo cuántos caracteres coinciden; comparar resúmenes de igual longitud evita además filtrar el largo del token |
| Sin `INTEGRATION_API_TOKEN` o sin `INTEGRATION_COMPANY_ID`, **toda ruta responde `503 INTEGRACION_NO_CONFIGURADA`** y no ejecuta nada. Alternativa rechazada: `401` | Un `401` sería idéntico a «token incorrecto» y esconde un error de despliegue; el `503` dice que el servicio no está disponible y que el cliente no debe tocar su token. En ambos casos la ruta nunca queda abierta |
| El cliente **no envía** `companyId`; el ERP usa `INTEGRATION_COMPANY_ID`. Si el cuerpo trae `companyId` y es distinto, `403 EMPRESA_NO_PERMITIDA` | Con una sola empresa el campo solo tiene un valor válido. Un valor distinto nunca se ignora en silencio, que escribiría en otra empresa de la que el cliente cree. Alternativa rechazada: `companyId` obligatorio; añadirlo después como opcional es compatible hacia atrás y quitarlo no |
| La fila gestionada por la integración se marca con **`externalRef` no nulo**. Alternativa rechazada: un booleano `managedExternally` más `externalRef` | Una sola columna dice lo mismo: no puede haber marca sin referencia ni referencia sin marca. La restricción única ignora los nulos, así que lo creado en el ERP no choca. El bloqueo es `externalRef IS NOT NULL`, encapsulado en una función única del dominio (`isManagedExternally`, `src/modifier/use-cases/managed.ts`) |
| Unicidad: modificador y pedido por (`companyId`, `externalRef`); opción por (`modifierId`, `externalRef`); línea por (`orderId`, `externalRef`) | La opción y la línea no necesitan `companyId` para ser únicas: su modificador y su pedido ya lo son por empresa. Dos modificadores pueden repetir la referencia de una opción |
| Rotación del token: cambiar la variable en el ERP y en el cliente y redesplegar ambos | No hay tabla de tokens que administrar. Mientras los dos valores no coincidan, las peticiones responden `401` |

### Modificador con y sin opciones: opción implícita

- Un modificador **sin opciones** lleva su propio costo: «Extra queso» +3.00 o «Sin papas» −2.00.
- Un modificador **con opciones**: cada opción lleva su costo y se eligen una o varias según `minSelect` y `maxSelect`.
- El costo puede ser cero o negativo.

El modificador sin opciones tiene exactamente una `ModifierOption` con `implicit = true`, creada por el ERP, con el nombre del modificador y su costo. Para el usuario y para el cliente de API no existe: la UI y la API muestran y aceptan «el costo del modificador». Razón: cada punto del código que identifica o suma líneas ve siempre el mismo tipo de elección. Alternativa rechazada: `Modifier.cost` más una regla «costo del modificador o opciones», que duplica cada ramificación de §5 y §6.

| Decisión | Razón |
| --- | --- |
| Un modificador tiene opciones propias o una implícita, nunca ambas; un índice único parcial garantiza una sola implícita activa por modificador | Evita costos sumados dos veces |
| Pasar de sin opciones a con opciones (o al revés) desactiva lo anterior y crea lo nuevo; no borra | Las ventas pasadas conservan su copia |
| `minSelect`/`maxSelect` cuentan opciones **distintas**; en un modificador sin opciones valen 0 o 1 | La cantidad de veces va en `quantity`, no en el número de opciones |
| En el modificador sin opciones, `minSelect = 1` es «Siempre incluido»: toda venta del producto lo lleva y suma su costo | Cubre un cargo obligatorio sin otro mecanismo |
| `minSelect`/`maxSelect` en lugar de `required` + `multiSelect` | Con dos enteros se expresan obligatorio, elección única, múltiple y «hasta 2» |
| La línea de la API envía la referencia del modificador **y** la de la opción | Dos modificadores pueden repetir el nombre de una opción sin choque, y el ERP valida que la opción sea de ese modificador |
| `OrderItemModifier.modifierId`/`optionId` sin clave foránea | La copia sobrevive a cualquier cambio del catálogo |
| `OrderItemModifier.quantity` | Doble queso es una elección con cantidad 2, no dos filas |
| Baja lógica (`active`) y `Restrict` en las claves de la opción | Se desactiva, no se borra |
| Nombre único entre los modificadores **activos del ERP**, sin distinguir mayúsculas, con un índice único parcial | Dos «Salsas» no se confunden en la ficha, también con guardados simultáneos. Los gestionados no entran: sus nombres los manda la integración |

## 4. Cómo guarda cada línea los modificadores elegidos

Al vender, el servidor copia en `OrderItemModifier` una fila por opción elegida (una implícita cuenta como opción). Nada del comprobante, del ticket ni de la cocina lee el catálogo vivo para esto. El nombre del **producto** sí se lee vivo; los modificadores no repiten ese patrón.

| Campo | `priceSource = CATALOG` (POS, mesas, rondas) | `priceSource = PROVIDED` (integración) |
| --- | --- | --- |
| `productPrice` | `basePrice` + Σ(`cost` × `quantity`), calculado en el servidor | `precioUnitario` recibido, sin tocar |
| `basePrice` | Precio del producto al vender | `null` |
| `OrderItemModifier.cost` | Costo que se sumó | Costo informativo; **no suma** |
| `netTotal`/`total` | `productPrice` × cantidad menos descuento | `productPrice` × cantidad |

`productPrice` es el precio final porque el cálculo de totales de la línea, la cancelación de ítems (`productPrice × cantidad restante`) y el recálculo de totales del pedido ya multiplican ese campo; con él final, ninguno cambia. Alternativa rechazada: `productPrice` base y total de costos aparte, que obliga a tocar cada cálculo.

### Nota libre y modificadores

La nota libre es `OrderItem.notes` («Nota para cocina o barra» en pantalla, máximo 200 caracteres). Se escribe en el borrador de mesa, en la ronda y en el selector; sale en la comanda como «Obs:» y nunca va al comprobante.

| Regla | Razón |
| --- | --- |
| La nota convive con los modificadores en la misma línea y no los reemplaza | Los modificadores son estructurados y con costo; la nota no |
| La nota no entra en `modifiersKey` ni cambia el precio | La identidad de la línea es producto + modificadores |
| En la comanda, los modificadores salen en sublíneas y la nota después, como «Obs:» | Cocina distingue lo elegido de lo escrito |
| La API acepta `notas` por línea (máximo 200), que se guarda en `OrderItem.notes` | Un cliente de API puede enviar texto libre igual que un mozo |
| `OrderItem.description` es otro texto: lo escribe solo la integración, sale en el comprobante, el ticket, el PDF, la pantalla de cobro y el detalle, y nunca en la comanda | Un dato que debe verse en el comprobante no cabe en la nota, que nunca se imprime ahí |

### Unidad y otras convenciones

| Convención del producto | Aplicación a modificadores | Razón |
| --- | --- | --- |
| `Product.unitType` (`UNIT` / `KG`) | **La opción no tiene unidad.** Su `quantity` es un entero (veces que se elige) y `cost` es el importe por vez | Los modificadores no se pesan, no descuentan stock y no se venden sueltos; algo por peso se modela como una opción de porción fija o como un producto |
| Producto por peso | El costo de los modificadores se suma al precio por kilo y la cantidad de la línea son los kilos: 0.500 kg de un producto de S/ 40.00 el kilo con un extra de S/ 4.00 cuesta S/ 22.00. El selector lo muestra como «+ S/ 4.00 / kg» | El precio es por unidad de venta, como cualquier precio unitario |
| Unidad del comprobante electrónico | Los modificadores no generan ítem tributario propio, así que no necesitan unidad | Un ítem aparte descuadraría el comprobante (§8) |
| `ProductType` | Los modificadores se asignan a cualquier tipo (producto, pack, servicio y plato); los platos (`DISH`) siguen sin fusionar líneas | El restaurante usa `DISH` |

Si una opción necesita unidad propia (por ejemplo, que consuma stock), se modela como un producto agregado a la línea, no como una unidad en `ModifierOption`.

## 5. Identidad de la línea

Una línea es el par **producto + modificadores elegidos**.

`modifiersKey` = las opciones elegidas (las implícitas incluidas) con su cantidad, ordenadas por `optionId`, como texto estable (`optionId:cantidad|optionId:cantidad`); sin modificadores es `""`. La calcula un único helper sin imports de servidor (`src/modifier/modifiers-key.ts`) que usan el cliente y el servidor.

**Regla de fusión.** Dos líneas se suman solo si coinciden `productId` y `modifiersKey` y el producto no es plato: los `DISH` nunca se fusionan. La misma elección en otro orden se suma; otra elección es otra línea. La aplican el carrito de Nueva venta, el borrador y el carrito de mesa, el selector y, en el servidor, el envío de la ronda y el guardado del borrador, con la misma función (`mergeSaleLine`).

**Notas al sumar líneas.** Ninguna nota de una línea no enviada se pierde sin aviso:

- Si la línea que se agrega o se actualiza se sumaría a una existente y las dos tienen notas distintas, el selector avisa encima del botón: «Se sumará a la línea igual que ya tiene la nota «bien helada». La nota quedará: «bien helada · sin hielo»». Las notas se unen con « · ».
- Si la nota unida pasa de 200 caracteres, **Agregar** queda deshabilitado con «La nota unida supera 200 caracteres. Acórtala», y el servidor rechaza esa línea.
- Si solo una de las dos tiene nota, la línea sumada conserva esa nota, sin aviso.
- Al sumar desde la grilla con **+**, la nota de la línea existente no cambia.
- El aviso solo aparece entre líneas no enviadas.

**Entre rondas.** Cada ronda conserva sus propias líneas (`OrderItem`), aunque una coincida con otra ya enviada. Razón: cada `OrderRoundItem` apunta a una línea única, la cancelación calcula sobre su línea y la reimpresión de cada comanda lee lo que envió esa ronda; así una línea a S/ 3.00 en la ronda 1 y a S/ 4.50 en la ronda 2 conserva cada precio. Alternativa rechazada: escribir sobre la línea ya enviada. «El pedido las suma» se cumple al mostrar: la cuenta de la mesa, la precuenta, el detalle, el ticket, el PDF y el comprobante agrupan (`groupDisplayLines`) las líneas `CATALOG`, sin referencia externa, que no son plato y con cantidad mayor que cero, que tienen igual producto, huella, precio base, precio final y costos de sus copias. El grupo suma cantidades, descuentos y totales y muestra la nota y la descripción de la línea enviada primero. Líneas a precios distintos, o con el mismo precio final pero otro precio base o costo, quedan separadas. Cada comanda imprime la nota de su ronda, así que cocina ve las dos. Las rondas enviadas, la cancelación de ítems y la comanda siguen por ronda.

## 6. Regla de precio

El precio lo decide **quién llama y con qué credencial**, no un campo suelto:

| Origen de la venta | `priceSource` | Qué hace el ERP |
| --- | --- | --- |
| Usuario con sesión (Nueva venta, mesas, rondas) | `CATALOG` | Ignora cualquier importe del cliente. Lee `Product.price` y las opciones de la base, valida y suma `cost × quantity` |
| Integración con su token | `PROVIDED` | Respeta `precioUnitario`. No suma costos, no recalcula y no compara con el catálogo |

| Regla | Razón |
| --- | --- |
| `PROVIDED` solo se acepta con el token de la integración; ninguna acción de sesión acepta un precio | Un cajero no fija precios |
| En `CATALOG` se valida que cada modificador esté activo y asignado al producto, que la opción esté activa y sea de ese modificador, que un modificador con opciones lleve opción y uno sin opciones no, que se cumplan `minSelect`/`maxSelect` (incluidos los «Siempre incluido») y que cada opción se elija como máximo 10 veces | La venta no lleva elecciones que el producto no ofrece |
| En `CATALOG` el precio unitario resultante no puede ser negativo: «El precio de Hamburguesa clásica no puede quedar negativo con estos modificadores» | Un costo negativo es un descuento, pero la línea nunca vale menos que cero |
| En `CATALOG` el precio de cada línea lo fija el servidor al enviarla, con los costos vigentes. En Nueva venta, si difiere del que el cajero ve, la venta no se registra (§8, «Cuando algo falla»). En una ronda de mesa queda fijado al enviarla, sin aviso al mozo, que no maneja dinero | El servidor es la única fuente del precio |
| En `PROVIDED` se valida que el modificador exista (con `externalRef`) y que la opción, si el modificador tiene, sea suya; no se validan asignación ni mínimos | Esas reglas son de la integración |
| En `PROVIDED`, un modificador u opción inactivo se acepta solo si esa línea ya lo tenía; en una línea nueva responde `422 MODIFICADOR_INACTIVO` u `OPCION_INACTIVA` | Una revisión que no toca esa línea no falla porque se desactivó después; y el cliente distingue una sincronización que falta de un catálogo desactivado |
| En `PROVIDED`, `precioUnitario` es ≥ 0 y el `total` recibido es exactamente la suma de los subtotales de línea, cada uno `cantidad` × `precioUnitario` redondeado a dos decimales, mitad hacia arriba | El ERP no recalcula precios, pero detecta un total que no cuadra con sus líneas, también con cantidades por peso |
| El descuento por línea no se usa en pedidos `PROVIDED` | Todo ajuste comercial ya viene en el precio |
| La UI muestra el costo de lo elegido solo si `priceSource = CATALOG` y es distinto de cero | En `PROVIDED` no suma al precio y mostrarlo confundiría |

## 7. API de integraciones

El contrato completo (autenticación, límites, rutas, errores e idempotencia) está en [`api-integraciones.md`](api-integraciones.md). Lo que la API escribe en este modelo:

| Ruta | Efecto en el modelo |
| --- | --- |
| `PUT /api/integrations/v1/modifiers/{referenciaExterna}` | Crea o reemplaza un `Modifier` con `externalRef`, sus opciones (o la implícita) y **sus** asignaciones a productos. Una opción ausente del cuerpo se desactiva; no hay borrado. No aplica las reglas propias del catálogo del ERP (dos opciones activas como mínimo, mínimo no mayor que las opciones activas, nombre único) |
| `POST /api/integrations/v1/orders` | Crea un `Order` (`RETAIL`, pendiente, sin caja, sin pagos, sin comprobante ni movimiento de stock) con `externalRef`, líneas `PROVIDED` con su `externalRef` y las copias de lo elegido, en una sola transacción |
| `PUT /api/integrations/v1/orders/{referenciaExterna}/lines` | Reemplaza las líneas (emparejadas por `externalRef`; las ausentes se eliminan) y el total, y guarda la revisión y `revisedAt`. Con abonos se acepta; con comprobante, `409` |

La API solo crea y actualiza filas con `externalRef`; nunca toca lo creado en el ERP. El producto se referencia solo por `id`. El cobro, el comprobante y la caja de esos pedidos están en [`pedidos-por-cobrar.md`](pedidos-por-cobrar.md).

## 8. Interfaz

Textos con el signo en el importe, nunca en el nombre: «+ S/ 3.00», «− S/ 2.00», «S/ 0.00», en todas las pantallas.

### Catálogo de modificadores

- Está en Configuración → «Modificadores» (`/dashboard/settings/modifiers`). Lo usan quienes pueden crear y editar productos (permiso `products:update`: administrador y cajero). El cajero entra al catálogo aunque no vea el resto de Configuración; el menú de Configuración muestra solo lo que el rol puede abrir y el enlace «Configuración» del menú de usuario lleva a la primera entrada permitida.
- Cabecera con «Modificadores», el texto «Opciones y extras que se eligen al vender un producto» y **Nuevo modificador**.
- Búsqueda por nombre y filtro «Activos» (por defecto), «Inactivos» o «Todos». El filtro «Origen» («Todos», «Del ERP», «De la integración») aparece solo si existe algún modificador gestionado.
- Lista apilada en todos los anchos, en orden alfabético (el orden de venta se define en cada producto), 20 filas y **Cargar más**. Cada fila: nombre; costo u opciones («S/ 3.00» o «3 opciones: S/ 0.00 a S/ 1.50»); elección («Opcional», «Siempre incluido», «Obligatorio · elige 1», «Opcional · hasta 2», «Opcional · sin límite»); «En 4 productos»; y «Activo» o «Inactivo».
- Cada modificador gestionado lleva la insignia «Gestionado por Tienda Web» (sin nombre configurado: «Lo administra una integración externa»), con texto e ícono de candado.
- Estados: vacío («Aún no hay modificadores. Crea el primero para ofrecer extras u opciones al vender»), cargando, sin resultados («No hay modificadores que coincidan con «queso»», con **Limpiar filtros**) y error («No se pudo cargar el catálogo de modificadores», con **Reintentar**; nunca una lista vacía). Al volver del panel se conservan búsqueda, filtro y filas.

### Panel de modificador

- Panel lateral derecho con la composición de la ficha de producto (`docs/design/product-drawer.md`).
- «Nombre» (obligatorio, máximo 100, único entre los activos del ERP). «Tipo»: «Costo único» (se elige o no) o «Con opciones».
- Con «Costo único»: «Costo · S/» (cero y negativos, dos decimales) y «Elección»: «Opcional» o «Siempre incluido».
- Con «Con opciones»: lista de opciones con «Nombre» y «Costo · S/», flechas para ordenar, **Desactivar opción** y **Agregar opción**; al menos dos opciones activas; «Mínimo» (0 = opcional) y «Máximo» (vacío = sin límite) con su resumen en texto.
- «Activo»: desactivar lo saca del selector y del buscador de la ficha; sus asignaciones se conservan y vuelven a valer si se reactiva.
- **Crear modificador** o **Guardar cambios**; **Cancelar** con cambios pregunta «¿Descartar los cambios?».
- No hay borrado: una opción desactivada queda con «Inactiva» y **Reactivar**. Cambiar de tipo desactiva lo anterior y avisa «Las ventas anteriores conservan lo que se eligió».
- Errores junto al campo: «Escribe un nombre», «Ya hay un modificador con ese nombre», «El costo debe tener como máximo dos decimales», «Agrega al menos dos opciones», «Ya hay una opción con ese nombre», «El mínimo no puede ser mayor que el máximo», «El máximo no puede superar las 3 opciones activas» y «El mínimo (2) no puede superar las opciones activas (1). Baja el mínimo o reactiva una opción». Razón de la última: un producto nunca queda imposible de vender.
- Si otro usuario cambió el modificador mientras estaba abierto, guardar responde «Este modificador cambió mientras lo editabas. Recarga para ver la versión actual y vuelve a aplicar tus cambios» y no guarda nada (el guardado compara la versión del modificador). Repetir el mismo guardado deja el mismo estado.
- Un modificador gestionado abre el panel en modo lectura, sin guardar ni desactivar, con «Este modificador lo administra Tienda Web. Los cambios se hacen en esa aplicación» y solo **Cerrar**.

### Ficha de producto, sección «Modificadores»

- Está en las tres variantes del panel de producto. En los paneles de producto y de pack va al final, después de «Precios», porque «Imágenes» es su primera sección; en el de servicio, antes de «Imágenes».
- Muestra los asignados en el orden en que se ofrecen al vender, cada uno con nombre, resumen de costo («+ S/ 3.00» u «Opciones: Jugoso, Término medio, Bien cocido»), resumen de elección, flechas **Subir** y **Bajar** de 44 × 44 px y **Quitar**.
- **Agregar modificador** abre un buscador de los modificadores activos del ERP que el producto no tiene, con selección múltiple (**Agregar 2**). Sin disponibles: «No hay modificadores disponibles. Créalos en Configuración → Modificadores».
- Las asignaciones gestionadas aparecen primero, en el orden de la integración, con insignia y candado, sin flechas ni **Quitar**. Las del ERP van después y toman un orden posterior al de las gestionadas; una sincronización posterior con un orden mayor puede intercalarse con ellas.
- Una asignación a un modificador inactivo se muestra con «Inactivo» y «No se ofrece al vender mientras esté inactivo». Sin asignaciones: «Este producto se vende sin modificadores».
- Se guarda con **Guardar producto**, en la misma transacción que el producto: si la asignación falla, no queda ni el producto ni sus asignaciones. El panel de producto no pregunta antes de descartar cambios.
- Un producto no tiene dos modificadores con el mismo nombre, aunque uno sea gestionado: «Este producto ya tiene un modificador llamado «Salsas». Cambia el nombre de uno de los dos». Se rechaza solo cuando interviene un modificador recién agregado. Razón: un producto con una colisión previa, llegada por una sincronización, debe poder seguir guardándose; la ficha marca las dos filas.
- Si al guardar un modificador pasó a inactivo o a gestionado, el producto no se guarda y la fila muestra «Este modificador ya no se puede asignar».
- Si los costos negativos que el producto puede recibir dejan su precio bajo cero, un aviso que no impide guardar dice «Con estos modificadores el precio podría quedar negativo y esa venta se rechazará». La regla se aplica al vender.
- Un producto que solo vende la integración se puede ocultar de Nueva venta con la opción de ocultar que ya existe.

### Selector de modificadores (Nueva venta, Mesas, Para llevar y Delivery)

- Se abre al tocar un producto con al menos un modificador activo para elegir. Si todos sus modificadores activos son «Siempre incluido», el producto se agrega directo con ellos. Razón: no hay nada que elegir y un toque más en cada venta frena el servicio; se descartó abrirlo para cualquier producto con modificadores. Sin modificadores, el producto se agrega como siempre.
- Hoja inferior en el celular; diálogo en escritorio. Cabecera con el producto y su precio base: «Hamburguesa clásica · S/ 25.00».
- Mientras el catálogo carga, el toque espera («Cargando opciones…»). Si las opciones de un producto no cargan: «No se pudieron cargar las opciones de Hamburguesa clásica», con **Reintentar** y **Cancelar**; nunca se agrega sin sus obligatorios. Si falla la carga del catálogo de la pantalla, los productos se agregan como siempre, sin opciones, con un aviso que no bloquea y **Reintentar**; el servidor sigue rechazando una línea a la que le falten obligatorios. Razón: un producto sin modificadores nunca queda bloqueado por el catálogo.
- Un grupo por modificador, en el orden de la ficha, con su resumen de elección. Máximo 1: botones de radio; si además es opcional, la primera opción es «Ninguna» y viene marcada. Máximo mayor que 1 o sin límite: casillas. «Costo único»: una casilla. Una casilla marcada muestra un contador (− 1 +) hasta 10. Cada opción muestra su costo si no es cero. Los «Siempre incluido» aparecen marcados y deshabilitados. Cada fila y botón mide al menos 44 px.
- En productos por peso, el contador de cantidad se reemplaza por el campo de kilos de Nueva venta.
- «Nota para cocina o barra» (opcional, 200 caracteres) y la cantidad del producto. En Nueva venta no hay nota, porque esa venta no genera comanda.
- Pie fijo con **Agregar 2 · S/ 59.00** (con cantidad 1, **Agregar · S/ 29.50**). Si falta un obligatorio, el grupo se marca con «Elige 1 opción», recibe el foco y se anuncia. Al llegar al máximo, las casillas restantes se deshabilitan con «Máximo 2».
- **Editar opciones** (ícono de lápiz, 44 × 44 px) en las líneas no enviadas con modificadores, en el carrito y en el borrador de mesa, abre el selector con lo elegido y **Actualizar línea**. El **+** de una línea suma una unidad de esa misma línea. Una línea ya enviada a cocina no se edita: se anula con su motivo.

### Cómo se ven las líneas

| Superficie | Cómo se ve la línea |
| --- | --- |
| Carrito, borrador de mesa, ronda enviada y cuenta de la mesa | Producto y precio unitario final. Debajo, una sublínea por modificador precedida de «·»: «· Punto de cocción: Bien cocido», «· Extra queso», «· Extra queso ×2», «· Salsas: Mayonesa, Ají», con el costo a la derecha solo en `CATALOG` y distinto de cero. Después, «Obs: sin cebolla». La insignia de cantidad de un producto en la grilla suma todas sus líneas |
| Pantalla de cobro y detalle del pedido | Igual, con la descripción justo debajo del nombre. En el detalle, la nota se muestra como «Obs:» |
| Comanda impresa | Cantidad y producto; sublíneas «·» con la cantidad cuando es mayor que 1 («· Extra queso ×2»); la nota como «Obs:». Nunca costos ni descripción. Los pedidos de la integración no pasan por cocina |
| Precuenta, ticket térmico y PDF | Producto y descripción; sublíneas indentadas «·» con el costo a la derecha solo en `CATALOG` y distinto de cero: «· Extra queso   + S/ 3.00», «· Sin papas   − S/ 2.00». La nota no sale |
| Comprobante electrónico | Un solo ítem por línea, con «Hamburguesa clásica · Punto de cocción: Bien cocido · Extra queso · Salsas: Ají», la cantidad y el precio unitario final. Si el texto pasa de 500 caracteres (`DOCUMENT_ITEM_TEXT_MAX`), se corta al final con «…» solo en el comprobante electrónico; el ticket y el detalle muestran el texto completo |

Las sublíneas siguen el orden de los modificadores en la ficha y, dentro de cada uno, el de sus opciones. Todos los destinos impresos y el comprobante salen de la misma proyección de líneas (`src/document/document-lines.ts`), así que coinciden. Reimprimir un comprobante emitido antes de existir los modificadores agrupa sus ítems iguales en el ticket y el PDF; los totales coinciden y el comprobante ya enviado conserva sus ítems.

| Decisión | Razón |
| --- | --- |
| Los modificadores no generan ítems tributarios propios | Un ítem aparte con precio cero o parcial descuadraría el comprobante |
| El texto del ítem se corta a 500 caracteres | Es el máximo de la descripción del ítem en UBL 2.1 de SUNAT; valor inicial, ajustable cuando el proveedor de facturación confirme su límite. Se descartó no cortar (rechazo del proveedor) y cortar también el ticket |
| Los límites de la API (nombre 100, descripción 200, 100 líneas) son conservadores | Decidido por el founder hasta confirmar el límite del proveedor; subirlos no rompe a ningún cliente |

### Cuando algo falla al vender o al configurar

| Situación | Qué ve el usuario |
| --- | --- |
| Guardar un modificador: éxito | «Modificador guardado» y el panel se cierra sobre la fila |
| Guardar un modificador: rechazo | El panel sigue abierto con lo escrito y el motivo junto al campo |
| Guardar un modificador: sin conexión / sin respuesta | «No se pudo guardar. Revisa la conexión y vuelve a intentar» / «No sabemos si se guardó. Recarga el catálogo antes de repetir», con **Recargar** |
| Enviar una ronda o una venta con una opción desactivada, un mínimo incumplido o un precio negativo | No se envía nada; la línea queda marcada con el motivo («La opción «Ají» ya no está disponible. Edita la línea», «El modificador «Salsas» ya no está disponible. Edita la línea», «Elige 1 opción en «Punto de cocción»», ««Salsas» admite como máximo 2 opciones») y el resto del borrador o del carrito queda intacto |
| Nueva venta: el precio del servidor difiere del carrito | La venta no se registra. La línea muestra su precio nuevo con «Precio actualizado» y el aviso «El precio de Hamburguesa clásica cambió. El total ahora es S/ 62.00 (antes S/ 59.00). Revisa y vuelve a cobrar». El medio de pago y los montos escritos se conservan |

El borrador de mesa se guarda aunque el catálogo haya cambiado (conserva lo elegido con el último precio válido, solo para mostrar); el envío vuelve a valorar y rechaza la línea.

### Bloqueo de lo gestionado por la integración

**Decisión: bloquear en el servidor** (decidido por el founder). Razón: pedir que no se edite deja una sobrescritura silenciosa en la siguiente sincronización; bloquear cuesta poco porque `externalRef` ya marca la fila.

| Qué | Regla |
| --- | --- |
| Modificadores y opciones con `externalRef` | No se crean, editan, desactivan, asignan ni quitan desde el ERP. El servidor lo rechaza aunque se intente fuera de la pantalla, con «Lo administra una integración externa (Tienda Web)» (sin el paréntesis si `INTEGRATION_NAME` no está configurada). La escritura del catálogo solo actualiza filas sin `externalRef`, así que ni una carrera toca lo gestionado |
| Asignaciones gestionadas | Guardar la ficha conserva las asignaciones gestionadas y solo escribe las del ERP |
| Pedidos y líneas gestionados | No se editan ni se anulan desde el ERP; se cobran con el flujo de [`pedidos-por-cobrar.md`](pedidos-por-cobrar.md) |

## 9. Ejemplos de punta a punta

### 9.1 Restaurante (`CATALOG`)

«Hamburguesa clásica» (`DISH`), precio 25.00, con cuatro modificadores asignados:

| Modificador | Opciones y costo | Mín. / máx. |
| --- | --- | --- |
| Punto de cocción | Jugoso 0.00 · Término medio 0.00 · Bien cocido 0.00 | 1 / 1 |
| Extra queso | Sin opciones, costo 3.00 | 0 / 1 |
| Salsas | Mayonesa 1.00 · Ají 1.50 | 0 / 2 |
| Sin papas | Sin opciones, costo −2.00 | 0 / 1 |

El mozo agrega dos hamburguesas con «Bien cocido», «Extra queso» y «Ají», y la nota «sin cebolla, bien picante». La ronda llega al servidor sin ningún importe; cada ítem lleva `modifiers: [{ modifierId, optionId?, quantity }]` (un modificador sin opciones va sin `optionId`) y el servidor lee los costos de la base.

| Resultado | Valor |
| --- | --- |
| Precio unitario | 25.00 + 0.00 + 3.00 + 1.50 = **29.50**; total de la línea 59.00 |
| `OrderItem` | `productPrice = 29.50`, `basePrice = 25.00`, `priceSource = CATALOG`, `notes = "sin cebolla, bien picante"` |
| `OrderItemModifier` | «Punto de cocción» / «Bien cocido» / 0.00 · «Extra queso» (sin opción) / 3.00 · «Salsas» / «Ají» / 1.50, cada uno con cantidad 1 |
| Otra hamburguesa con «Jugoso» y sin extras | Es **otra línea**; por ser plato, ni la misma elección se suma |

Comanda:

```text
2 x Hamburguesa clásica
   · Punto de cocción: Bien cocido
   · Extra queso
   · Salsas: Ají
   Obs: sin cebolla, bien picante
```

Comprobante electrónico: «Hamburguesa clásica · Punto de cocción: Bien cocido · Extra queso · Salsas: Ají», cantidad 2, precio unitario 29.50, total 59.00. El ticket muestra «· Extra queso   + S/ 3.00» y «· Salsas: Ají   + S/ 1.50»; la opción de costo 0.00 no muestra importe. La nota no va al comprobante.

### 9.2 Integración (`PROVIDED`)

La integración sincronizó «Tamaño de bebida» (opciones «Chica» −5.00, «Mediana» 0.00, «Grande» 5.00) y «Postre extra» (sin opciones, 10.00), y creó el pedido «web-2042» del ejemplo B de [`api-integraciones.md`](api-integraciones.md). Para su línea `det-1`:

| Resultado | Valor |
| --- | --- |
| Precio unitario | **33.00**, el que envió el cliente (calculó 28.00 − 5.00 + 10.00 con sus reglas); el ERP no lo recalcula |
| `OrderItem` | `productPrice = 33.00`, `basePrice = null`, `priceSource = PROVIDED`, `externalRef = "det-1"`, `description = "Evento del sábado · Entrega 15:00"`, `notes = "Entregar en bolsas separadas"` |
| `OrderItemModifier` | «Tamaño de bebida» / «Chica» / −5.00 y «Postre extra» (sin opción) / 10.00, cantidad 1; informativos, no suman |
| Comprobante electrónico | «Combo familiar · Evento del sábado · Entrega 15:00 · Tamaño de bebida: Chica · Postre extra», cantidad 6, precio unitario 33.00, total 198.00; sin importes por modificador |

El pedido se cobra y se factura luego en el ERP ([`pedidos-por-cobrar.md`](pedidos-por-cobrar.md)).

## 10. Datos existentes y límites conocidos

| Dato existente | Efecto |
| --- | --- |
| Líneas vendidas antes de los modificadores | `modifiersKey = ""`, `priceSource = CATALOG`, sin copias; se ven como siempre |
| Productos | Sin modificadores asignados hasta que se asigne uno |
| Borradores de mesa abiertos | Un elemento sin modificadores se lee como lista vacía |
| Comandas guardadas sin modificadores | Se leen como lista vacía |
| Comprobantes emitidos | No se tocan |

| Límite conocido | Consecuencia |
| --- | --- |
| El nombre del producto en comprobantes se lee vivo, no copiado | Un cambio de nombre del producto cambia la reimpresión de comprobantes viejos; los modificadores sí se copian |
| Los reportes agrupan por producto, no por modificador u opción | «Cuántos extra queso se vendieron» no se responde desde el Dashboard |
| No existe asignar un modificador a varios productos desde el catálogo | Se asigna desde la ficha de cada producto |
| Los modificadores no descuentan stock ni tienen unidad | Si hace falta, se modela como un producto agregado a la línea |
| No hay pantalla de cocina con las líneas por preparar | Los modificadores se ven en la comanda impresa |
| Un pedido llega antes que su modificador | `422 MODIFICADOR_DESCONOCIDO`; el cliente sincroniza primero |
| Una segunda integración o empresa | Exige volver a introducir clientes de API y alcance; `companyId` opcional en el cuerpo ya está previsto |
| Token fijo filtrado o que debe rotarse | Rotación: cambiar `INTEGRATION_API_TOKEN` en el ERP y en el cliente y redesplegar ambos. No hay expiración: tratarlo como secreto y nunca guardarlo en el repositorio |

## 11. Decisiones

| Tema | Decisión | Razón |
| --- | --- | --- |
| Producto en la API | Se referencia solo por `id`; no hay `sku` | El SKU no es único en el esquema; hacerlo único cambiaría el catálogo |
| Referencias | Una para el modificador y otra para cada opción, única dentro de su modificador | Dos modificadores pueden repetir el nombre de una opción sin choque |
| `descripcion` de la línea | Se acepta: texto libre que sale en el comprobante, distinto de `notas` | La nota nunca se imprime en el comprobante |
| Revisión con abonos | Se acepta; el saldo es el nuevo total menos lo pagado | El cobro es del ERP y el cliente no queda bloqueado por un abono |
| Revisión con comprobante | `409 PEDIDO_CON_COMPROBANTE` | Un comprobante emitido no se cambia por líneas |
| Precio | La API siempre respeta `precioUnitario` y el ERP solo verifica el total | El cliente es dueño de su regla de precio |
| Alcance del restaurante | El selector en Nueva venta, mesas y rondas, las líneas con modificadores en carrito y borrador, la comanda, el catálogo y la sección de la ficha son parte del ERP | Decidido por el founder |
| Catálogo y asignación | El catálogo vive en Configuración y lo usan administrador y cajero; la asignación se hace solo desde la ficha de producto | Un solo lugar para asignar; el cajero configura la carta antes del servicio |
| Nota del selector | «Nota para cocina o barra», como en el borrador de mesa; no existe en Nueva venta | Mismo nombre en todas las superficies; Nueva venta no genera comanda |
| Notas al sumar líneas | Se unen con « · » y se avisa antes de agregar | Ninguna nota se pierde sin aviso |
| Aviso de precio negativo en la ficha | No impide guardar; la regla se aplica al vender | Que el precio quede negativo depende de lo que se elija en cada venta |
