# API de integraciones del ERP

Contrato que un cliente de API externo usa para escribir en el ERP. La especificación máquina-legible está en
[`api-integraciones.openapi.yaml`](api-integraciones.openapi.yaml) (OpenAPI 3.1) y dice lo mismo que este
documento. El modelo de modificadores del ERP está en [`modificadores.md`](modificadores.md), y cómo el ERP
cobra y factura los pedidos que crea esta API, en [`pedidos-por-cobrar.md`](pedidos-por-cobrar.md).

## 1. Principio y alcance

- **El ERP no conoce el dominio del cliente.** Para el ERP existen productos, **modificadores**,
  **opciones** y **costos**; nada más. Cualquier otro concepto del negocio del cliente se expresa con
  esos cuatro.
- **El cliente escribe tres cosas**: sincronizar modificadores, crear un pedido con sus líneas y
  modificadores, y reemplazar las líneas de un pedido cuando hay una revisión nueva.
- **El cliente no escribe pagos ni comprobantes.** El cajero cobra el pedido en la caja abierta desde el
  ERP, y el comprobante se emite con el flujo normal del ERP. El pedido de la API es una venta normal.
- **Por ahora hay una sola integración y una sola empresa.** La autenticación es un token fijo y la empresa
  es la configurada en el ERP (§2).
- **El precio de la línea lo fija el cliente.** El ERP lo guarda tal cual, sin sumar costos ni recalcular, y
  nunca lo compara con el precio del catálogo: solo verifica que el `total` cuadre con las líneas (§3). Los
  costos de los modificadores se copian a la línea como detalle informativo.
- **El ERP no anula los pedidos de esta API.** Ni la API ni los usuarios del ERP pueden anularlos (§6).

## 2. Autenticación

| Elemento | Regla |
| --- | --- |
| Credencial | Token Bearer: `Authorization: Bearer <token>` en cada petición |
| Token | Fijo: no expira ni se refresca. Es el valor de `INTEGRATION_API_TOKEN` en el ERP; el cliente lo guarda en su propia configuración |
| Comparación | El ERP compara el token en tiempo constante |
| Empresa | Una sola: la que el ERP tiene en `INTEGRATION_COMPANY_ID`. El cliente **no envía** `companyId`; todo se crea y se lee en esa empresa. Si el cuerpo trae `companyId` y es distinto, `403 EMPRESA_NO_PERMITIDA` y no se escribe nada |
| Nombre | `INTEGRATION_NAME` (opcional) es el nombre que la UI del ERP muestra en «Gestionado por <nombre>» |
| Sin configurar | Si el ERP no tiene `INTEGRATION_API_TOKEN` o `INTEGRATION_COMPANY_ID`, toda ruta responde `503 INTEGRACION_NO_CONFIGURADA` y no ejecuta nada |
| Alcance | La API solo crea y actualiza lo que ella misma creó (filas con `externalRef`); nunca toca lo creado en el ERP |
| Rotación | Cambiar el valor en el ERP y en el cliente y redesplegar ambos; mientras no coincidan, las peticiones responden `401` |

No hay clientes registrados, permisos ni alcance por cliente.

## 3. Convenciones

| Tema | Regla |
| --- | --- |
| Base | `/api/integrations/v1` (relativa al dominio del ERP) |
| Formato | JSON (`Content-Type: application/json`), codificación UTF-8 |
| Importes | Texto decimal con exactamente dos decimales, punto como separador: `"29.50"`, `"-5.00"`. Un importe con más o menos decimales, o no numérico, responde `400`. El `total` de un pedido no admite signo: negativo responde `400 SOLICITUD_INVALIDA`. Un `precioUnitario` negativo tiene formato válido y responde `422 PRECIO_INVALIDO` |
| Cantidades | `cantidad` de una línea es un número JSON (entero si el producto se vende por unidad; decimal si se vende por peso). Una cantidad cero, negativa o decimal en un producto por unidad responde `422 CANTIDAD_INVALIDA`, no `400`. `cantidad` de un modificador es un entero ≥ 1 |
| Subtotal y total | El subtotal de una línea es `cantidad` × `precioUnitario` redondeado a dos decimales, mitad hacia arriba (solo cambia algo con cantidades por peso). El `total` debe ser exactamente la suma de esos subtotales ya redondeados, sin tolerancia; si no, `422 TOTAL_NO_COINCIDE`. El `subtotal` de la respuesta es ese mismo valor |
| Campos desconocidos | Se ignoran; no responden `400` |
| Identificadores | `id` del ERP (UUID, texto). `referenciaExterna` es el identificador del cliente, texto libre |
| Empresa | No se envía: es `INTEGRATION_COMPANY_ID` (§2) |
| Idempotencia | Toda escritura se identifica con una `referenciaExterna`. Repetir la petición con la misma referencia nunca duplica; el detalle está en cada ruta |
| Unicidad de referencias | Una `referenciaExterna` es única por empresa en el modificador y en el pedido; la de una opción es única dentro de su modificador; la de una línea, dentro de su pedido |
| Límites | Ver «Límites» más abajo; superarlos responde `400 SOLICITUD_INVALIDA` con el campo en `detalle` |

### Límites

| Dato | Máximo | Estado |
| --- | --- | --- |
| `referenciaExterna`, `revisionReferencia`, `modificadorReferencia`, `opcionReferencia` | De 1 a 100 caracteres | Fijado |
| `notas` de una línea | 200 caracteres | Fijado: el mismo límite de la nota libre del ERP |
| `nombre` de un modificador o de una opción | 100 caracteres | Conservador; **a confirmar con FactPro** |
| `descripcion` de una línea | 200 caracteres | Conservador; **a confirmar con FactPro** |
| Líneas por petición | 100 | Conservador; **a confirmar con FactPro** |
| Modificadores elegidos por línea | 20 | Conservador |
| Opciones por modificador | 50 | Conservador |
| Productos por modificador (`productoIds`) | 500 | Conservador |
| `costo` de un modificador o de una opción | 8 dígitos enteros | Fijado: es lo que cabe en la columna del costo. `total` y `precioUnitario` no tienen tope de enteros |

Razón: el nombre del producto, la `descripcion` y los modificadores elegidos de cada línea salen juntos en un
solo ítem del comprobante electrónico (FactPro), y el repositorio no documenta el largo máximo que ese
proveedor acepta. Hasta confirmarlo se usan valores conservadores; subirlos después no rompe a ningún cliente.

### Formato de error común

Toda respuesta de error tiene este cuerpo:

```json
{
  "error": {
    "codigo": "OPCION_DESCONOCIDA",
    "mensaje": "Texto legible para mostrar",
    "detalle": [
      { "campo": "lineas[1].modificadores[0].opcionReferencia", "valor": "opc-77" }
    ]
  }
}
```

`codigo` es estable y es lo que el cliente debe evaluar; `mensaje` es para personas. `detalle` es opcional
y lista cada campo en falla.

### Códigos HTTP y `codigo`

| HTTP | Cuándo | `codigo` |
| --- | --- | --- |
| 400 | JSON mal formado, campo faltante o con formato inválido (también un `total` negativo o una referencia repetida en el cuerpo), o un modificador con `costo` y `opciones` a la vez | `SOLICITUD_INVALIDA`, `COSTO_Y_OPCIONES` |
| 401 | Token ausente o distinto del configurado. La respuesta lleva la cabecera `WWW-Authenticate: Bearer` | `NO_AUTENTICADO` |
| 403 | `companyId` del cuerpo distinto de la empresa configurada | `EMPRESA_NO_PERMITIDA` |
| 404 | Pedido, cliente, vendedor o producto inexistente en esa empresa (o pedido creado en el ERP) | `NO_ENCONTRADO` |
| 409 | Conflicto de estado | `REVISION_OBSOLETA`, `REVISION_EN_CONFLICTO`, `PEDIDO_CON_COMPROBANTE` |
| 422 | Regla de negocio incumplida | `MODIFICADOR_DESCONOCIDO`, `MODIFICADOR_INACTIVO`, `OPCION_DESCONOCIDA`, `OPCION_INACTIVA`, `OPCION_REQUERIDA`, `OPCION_NO_APLICA`, `TOTAL_NO_COINCIDE`, `PRECIO_INVALIDO`, `CANTIDAD_INVALIDA` |
| 5xx | Fallo del ERP; el resultado es dudoso | `ERROR_INTERNO` |
| 503 | El ERP no tiene configurados el token o la empresa de la integración; no se ejecutó nada | `INTEGRACION_NO_CONFIGURADA` |

### Orden de las comprobaciones

Cada petición se comprueba en este orden y responde con la primera falla: configuración de la integración
(`503`), token (`401`), JSON (`400`), `companyId` del cuerpo (`403`), parámetro de ruta (`400`), formato del
cuerpo (`400`) y, por último, las reglas de cada ruta. Al crear y al revisar un pedido, las reglas van así:
cliente y vendedor (`404`), productos (`404`), cantidades (`422 CANTIDAD_INVALIDA`), precios
(`422 PRECIO_INVALIDO`), modificadores elegidos (`422`, todos los problemas juntos) y total
(`422 TOTAL_NO_COINCIDE`). Cada falla lista en `detalle` todos los campos con ese problema.

### Ante un 5xx o un corte de red

El resultado es dudoso: puede que el ERP haya guardado la petición o no. El cliente **repite la misma
petición con la misma `referenciaExterna`**. Es seguro porque todas las rutas son idempotentes: si ya se
aplicó, el ERP devuelve lo ya creado; si no, lo crea. Los `4xx` no se reintentan sin corregir la causa. Un
`503 INTEGRACION_NO_CONFIGURADA` no ejecutó nada: es un error de despliegue del ERP, no del token del cliente.

## 4. Conceptos

| Concepto | Qué es |
| --- | --- |
| Modificador | Algo que se puede elegir sobre un producto. Tiene nombre libre y costo |
| Opción | Variante de un modificador, con nombre y costo propios. Un modificador puede no tener opciones |
| Costo | Importe por unidad elegida. Puede ser cero, positivo o negativo |
| Modificador **sin** opciones | Lleva su propio `costo`. Ejemplo: «Extra queso» +3.00 |
| Modificador **con** opciones | Cada opción lleva su `costo`; se elige una o varias según `minimo` y `maximo`. Ejemplo: «Punto de cocción» con tres opciones |
| `minimo` / `maximo` | Cuántas opciones **distintas** se eligen como mínimo y como máximo. `maximo` nulo = sin límite. En un modificador sin opciones valen 0 o 1 |
| Elección en una línea | `modificadorReferencia` y, solo si el modificador tiene opciones, `opcionReferencia`; más `cantidad` (veces que se elige) |
| Línea | Producto + modificadores elegidos. El mismo producto con otros modificadores es otra línea |

Un modificador lleva `costo` **o** `opciones`, nunca ambos. Si un modificador pasa de uno a otro, el ERP
desactiva lo anterior y crea lo nuevo; las ventas pasadas conservan su copia.

Cada línea del pedido guarda una **copia** del nombre y del costo de lo elegido al momento del pedido: un
cambio posterior en el modificador no altera pedidos ya creados.

## 5. Rutas

Los ejemplos de esta sección vienen en dos tipos, marcados como **datos del cliente**: no son conceptos del
ERP, solo muestran lo que un cliente puede enviar.

| Ejemplo | Cliente |
| --- | --- |
| **A. Restaurante** | Una aplicación de pedidos en línea de un restaurante. Calcula el precio de cada línea y lo envía |
| **B. Cliente que fija el precio** | Una tienda en línea que vende combos para eventos y calcula el precio con reglas propias (escala por cantidad, mínimos, recargos) y lo envía |

En ambos el ERP **respeta** el `precioUnitario` recibido. En el ejemplo A, el precio que el cliente envía
coincide con precio del producto más los costos elegidos, pero el ERP no lo verifica.

### 5.1 Sincronizar un modificador

`PUT /api/integrations/v1/modifiers/{referenciaExterna}`

Crea el modificador si la `referenciaExterna` no existe en la empresa, y lo reemplaza por el
estado enviado si existe. El cuerpo es el **estado completo**. Sirve para crear, actualizar y desactivar.

**Parámetro de ruta**

| Parámetro | Tipo | Obligatorio | Reglas |
| --- | --- | --- | --- |
| `referenciaExterna` | texto | Sí | Identificador del modificador en el cliente |

**Cuerpo**

| Campo | Tipo | Obligatorio | Reglas |
| --- | --- | --- | --- |
| `companyId` | UUID | No | No se envía (§2). Si viene y es distinto de la empresa configurada: `403 EMPRESA_NO_PERMITIDA` |
| `nombre` | texto | Sí | De 1 a 100 caracteres |
| `costo` | importe | Sí, si no hay `opciones` | Dos decimales y hasta 8 enteros; cero y negativo válidos. Con `opciones`: `400 COSTO_Y_OPCIONES`; sin `costo` ni `opciones`: `400 SOLICITUD_INVALIDA` |
| `opciones` | lista | Sí, si no hay `costo` | De 1 a 50. Con `costo`: `400 COSTO_Y_OPCIONES`. Una opción que existía y no viene en la lista se **desactiva**, no se borra |
| `opciones[].referenciaExterna` | texto | Sí | Única dentro de este modificador; repetida en el cuerpo: `400`. Dos modificadores distintos pueden usar la misma referencia de opción |
| `opciones[].nombre` | texto | Sí | De 1 a 100 caracteres |
| `opciones[].costo` | importe | Sí | Dos decimales y hasta 8 enteros; cero y negativo válidos |
| `opciones[].activo` | booleano | No (`true`) | `false` desactiva la opción |
| `opciones[].orden` | entero | No (`0`) | Orden de presentación |
| `minimo` | entero | No (`0`) | ≥ 0. En un modificador sin opciones, 0 o 1 y no mayor que `maximo`; si no, `400` |
| `maximo` | entero o `null` | No (`null`) | ≥ 0; `null` = sin límite. En un modificador sin opciones, 0, 1 o `null`; si no, `400` |
| `activo` | booleano | No (`true`) | `false` desactiva el modificador; no hay `DELETE` |
| `orden` | entero | No (`0`) | Orden de presentación |
| `productoIds` | lista de UUID | Sí | `id` de los productos a los que se asigna; puede ser `[]`, hasta 500. **Reemplaza** las asignaciones de este modificador. Un `id` repetido se asigna una vez. Un producto oculto del POS se puede asignar; inexistente en la empresa: `404`, con cada `productoIds[i]` faltante en `detalle` |

**Respuesta**: `201` si se creó, `200` si ya existía.

| Campo | Tipo | Descripción |
| --- | --- | --- |
| `id` | UUID | Identificador del modificador en el ERP |
| `referenciaExterna` | texto | La de la ruta |
| `creado` | booleano | `true` si esta petición lo creó |
| `activo` | booleano | Estado actual |
| `costo` | importe o `null` | El costo, si no tiene opciones; `null` si tiene opciones |
| `opciones` | lista | `{ id, referenciaExterna, activo }` por cada opción que la API sincronizó alguna vez en este modificador, desactivadas incluidas. Un modificador que siempre fue sin opciones devuelve `[]`; uno que pasó de `opciones` a `costo` sigue listando sus opciones anteriores, desactivadas |

**Errores de esta ruta**: `400` (cuerpo inválido, `COSTO_Y_OPCIONES`, referencia de opción repetida, límite
superado), `401`, `403`, `404` (un producto de `productoIds` no existe en la empresa), `503`.

Las reglas propias del catálogo del ERP (al menos dos opciones activas, mínimo no mayor que las opciones
activas, nombre único entre los modificadores activos) no se aplican a esta ruta: el contrato acepta un
modificador con una sola opción y no tiene código para esas reglas. Razón: las reglas de elección de lo
gestionado son de la integración.

**Idempotencia**: la misma petición dos veces responde `200` con el mismo contenido y no cambia nada. Enviar
un cuerpo distinto con la misma referencia es una actualización.

#### Ejemplo A (restaurante, datos del cliente): modificador con opciones

`PUT /api/integrations/v1/modifiers/mod-coccion`

```json
{
  "nombre": "Punto de cocción",
  "minimo": 1,
  "maximo": 1,
  "activo": true,
  "orden": 1,
  "productoIds": ["7c1d2e44-0000-0000-0000-00000000c001"],
  "opciones": [
    { "referenciaExterna": "coc-jugoso", "nombre": "Jugoso", "costo": "0.00", "activo": true, "orden": 1 },
    { "referenciaExterna": "coc-termino", "nombre": "Término medio", "costo": "0.00", "activo": true, "orden": 2 },
    { "referenciaExterna": "coc-bien", "nombre": "Bien cocido", "costo": "0.00", "activo": true, "orden": 3 }
  ]
}
```

Respuesta `201`:

```json
{
  "id": "c0000000-0000-0000-0000-000000000001",
  "referenciaExterna": "mod-coccion",
  "creado": true,
  "activo": true,
  "costo": null,
  "opciones": [
    { "id": "c0000000-0000-0000-0000-0000000000a1", "referenciaExterna": "coc-jugoso", "activo": true },
    { "id": "c0000000-0000-0000-0000-0000000000a2", "referenciaExterna": "coc-termino", "activo": true },
    { "id": "c0000000-0000-0000-0000-0000000000a3", "referenciaExterna": "coc-bien", "activo": true }
  ]
}
```

#### Ejemplo A (restaurante, datos del cliente): modificador sin opciones

`PUT /api/integrations/v1/modifiers/mod-extra-queso`

```json
{
  "nombre": "Extra queso",
  "costo": "3.00",
  "minimo": 0,
  "maximo": 1,
  "activo": true,
  "orden": 2,
  "productoIds": ["7c1d2e44-0000-0000-0000-00000000c001"]
}
```

Respuesta `201`:

```json
{
  "id": "c0000000-0000-0000-0000-000000000002",
  "referenciaExterna": "mod-extra-queso",
  "creado": true,
  "activo": true,
  "costo": "3.00",
  "opciones": []
}
```

Los otros modificadores del ejemplo A se sincronizan igual:

| `referenciaExterna` | Nombre | Costo u opciones |
| --- | --- | --- |
| `mod-salsas` | Salsas (`minimo` 0, `maximo` 2) | Opciones `sal-mayo` «Mayonesa» 1.00 y `sal-aji` «Ají» 1.50 |
| `mod-sin-papas` | Sin papas | Sin opciones, costo `-2.00` |

#### Ejemplo B (cliente que fija el precio, datos del cliente): modificador con opciones

`PUT /api/integrations/v1/modifiers/mod-bebida`

```json
{
  "nombre": "Tamaño de bebida",
  "minimo": 1,
  "maximo": 1,
  "activo": true,
  "orden": 1,
  "productoIds": ["5b2e0c11-0000-0000-0000-00000000aaaa"],
  "opciones": [
    { "referenciaExterna": "beb-chica", "nombre": "Chica", "costo": "-5.00", "activo": true, "orden": 1 },
    { "referenciaExterna": "beb-mediana", "nombre": "Mediana", "costo": "0.00", "activo": true, "orden": 2 },
    { "referenciaExterna": "beb-grande", "nombre": "Grande", "costo": "5.00", "activo": true, "orden": 3 }
  ]
}
```

Respuesta `201`:

```json
{
  "id": "d0000000-0000-0000-0000-000000000001",
  "referenciaExterna": "mod-bebida",
  "creado": true,
  "activo": true,
  "costo": null,
  "opciones": [
    { "id": "d0000000-0000-0000-0000-0000000000a1", "referenciaExterna": "beb-chica", "activo": true },
    { "id": "d0000000-0000-0000-0000-0000000000a2", "referenciaExterna": "beb-mediana", "activo": true },
    { "id": "d0000000-0000-0000-0000-0000000000a3", "referenciaExterna": "beb-grande", "activo": true }
  ]
}
```

#### Ejemplo B (cliente que fija el precio, datos del cliente): modificador sin opciones

`PUT /api/integrations/v1/modifiers/mod-postre`

```json
{
  "nombre": "Postre extra",
  "costo": "10.00",
  "minimo": 0,
  "maximo": 1,
  "activo": true,
  "orden": 2,
  "productoIds": ["5b2e0c11-0000-0000-0000-00000000aaaa"]
}
```

Respuesta `201`:

```json
{
  "id": "d0000000-0000-0000-0000-000000000002",
  "referenciaExterna": "mod-postre",
  "creado": true,
  "activo": true,
  "costo": "10.00",
  "opciones": []
}
```

### 5.2 Crear un pedido

`POST /api/integrations/v1/orders`

Crea una venta normal del ERP, pendiente de cobro, con sus líneas y modificadores. Nace sin pagos, sin
comprobante, sin caja asociada y sin movimiento de stock: eso lo produce el cobro en caja.

**Cuerpo**

| Campo | Tipo | Obligatorio | Reglas |
| --- | --- | --- | --- |
| `companyId` | UUID | No | No se envía (§2). Si viene y es distinto de la empresa configurada: `403 EMPRESA_NO_PERMITIDA` |
| `referenciaExterna` | texto | Sí | Identificador del pedido en el cliente; clave de idempotencia |
| `clienteId` | UUID | No | Cliente del ERP, de la misma empresa; si no existe: `404` |
| `vendedorId` | UUID | No | Usuario del ERP de la misma empresa, que queda como vendedor del pedido; si no existe: `404` |
| `total` | importe | Sí | No negativo (negativo: `400 SOLICITUD_INVALIDA`). Debe igualar la suma de los subtotales de las líneas, cada uno redondeado a dos decimales (§3); si no: `422 TOTAL_NO_COINCIDE` |
| `lineas` | lista | Sí | De 1 a 100 |
| `lineas[].referenciaExterna` | texto | Sí | Única dentro del pedido; repetida: `400`. Máximo 100 caracteres |
| `lineas[].productoId` | UUID | Sí | `id` de un producto de la empresa; un producto oculto del POS se puede referenciar. El producto se referencia solo por `id`; inexistente: `404` |
| `lineas[].descripcion` | texto | No | Máximo 200 caracteres. Texto libre que sale en el comprobante junto al nombre del producto; distinto de `notas` |
| `lineas[].notas` | texto | No | Máximo 200 caracteres. Nota libre de la línea; no afecta precio ni identidad ni va al comprobante |
| `lineas[].cantidad` | número | Sí | Mayor que 0. Entera si el producto es por unidad, decimal si es por peso; si no: `422 CANTIDAD_INVALIDA` |
| `lineas[].precioUnitario` | importe | Sí | ≥ 0; negativo: `422 PRECIO_INVALIDO`. El ERP lo guarda tal cual: no suma costos, no recalcula y no lo compara con el catálogo |
| `lineas[].modificadores` | lista | No | Modificadores elegidos; `[]` o ausente = ninguno |
| `lineas[].modificadores[].modificadorReferencia` | texto | Sí | Referencia de un modificador ya sincronizado; si no existe: `422 MODIFICADOR_DESCONOCIDO` |
| `lineas[].modificadores[].opcionReferencia` | texto | Solo si el modificador tiene opciones | Referencia de una opción de ese modificador. Falta en un modificador con opciones: `422 OPCION_REQUERIDA`; presente en uno sin opciones: `422 OPCION_NO_APLICA`; no existe en el modificador: `422 OPCION_DESCONOCIDA` |
| `lineas[].modificadores[].cantidad` | entero | No (`1`) | ≥ 1; veces que se elige |

Un modificador u opción que existe pero está **inactivo** se rechaza en una línea nueva con un código propio,
distinto del de «desconocido»: `422 MODIFICADOR_INACTIVO` y `422 OPCION_INACTIVA`. Razón: el cliente debe poder
distinguir un error de sincronización (la referencia no existe: `*_DESCONOCIDO`) de una desactivación hecha en
el catálogo (existe pero no se puede vender). Todas las referencias con problema se informan juntas en
`detalle`. Las reglas de cantidad mínima y máxima de opciones son del cliente: el ERP no las verifica.

**Respuesta**: `201` si se creó, `200` si ya existía un pedido con esa `referenciaExterna`.

| Campo | Tipo | Descripción |
| --- | --- | --- |
| `id` | UUID | Identificador del pedido en el ERP |
| `referenciaExterna` | texto | La enviada |
| `reutilizado` | booleano | `true` si ya existía y no se creó nada |
| `total` | importe | Total del pedido |
| `estado` | texto | Estado del pedido en el ERP: `PENDING` al crear, `COMPLETED` cuando el ERP lo cobra completo y emite su comprobante. El ERP puede añadir valores nuevos; el cliente debe tolerarlos |
| `estadoPago` | texto | Estado de pago en el ERP: `PENDING` al crear, `PARTIAL` con abonos, `PAID` al saldarse. El ERP puede añadir valores nuevos; el cliente debe tolerarlos |
| `lineas[]` | lista | Una por línea enviada, en el mismo orden |
| `lineas[].id` | UUID | Identificador de la línea en el ERP |
| `lineas[].referenciaExterna` | texto | La enviada |
| `lineas[].cantidad` | número | |
| `lineas[].precioUnitario` | importe | |
| `lineas[].subtotal` | importe | `cantidad` × `precioUnitario`, redondeado a dos decimales, mitad hacia arriba |
| `lineas[].descripcion` | texto o `null` | |
| `lineas[].notas` | texto o `null` | |
| `lineas[].modificadores[]` | lista | Copia congelada de lo elegido |
| `…modificadores[].modificador` | texto | Nombre del modificador |
| `…modificadores[].modificadorReferencia` | texto | |
| `…modificadores[].opcion` | texto o `null` | Nombre de la opción; `null` si el modificador no tiene opciones |
| `…modificadores[].opcionReferencia` | texto o `null` | |
| `…modificadores[].cantidad` | entero | |
| `…modificadores[].costo` | importe | Costo por unidad vigente al crear el pedido; informativo, no suma al precio |

**Errores de esta ruta**: `400`, `401`, `403`, `404` (cliente, vendedor o producto), `422`
(`MODIFICADOR_DESCONOCIDO`, `MODIFICADOR_INACTIVO`, `OPCION_DESCONOCIDA`, `OPCION_INACTIVA`,
`OPCION_REQUERIDA`, `OPCION_NO_APLICA`, `TOTAL_NO_COINCIDE`, `CANTIDAD_INVALIDA`, `PRECIO_INVALIDO`), `503`. Ante cualquier error no se crea
nada: el pedido, las líneas y las copias se guardan en una sola transacción.

**Idempotencia**: si ya existe un pedido con esa `referenciaExterna`, responde `200` con
`reutilizado: true` y el pedido actual, sin crear nada y sin comparar el cuerpo. Los cambios se hacen con la
ruta 5.3.

**Requisito previo**: los modificadores referenciados deben estar sincronizados (5.1) antes de enviar el
pedido; si no, `422 MODIFICADOR_DESCONOCIDO` o `OPCION_DESCONOCIDA`. En `lineas[].modificadores` se admiten
hasta 20 elementos por línea.

#### Ejemplo A (restaurante, datos del cliente)

Producto «Hamburguesa clásica» (`7c1d2e44-0000-0000-0000-00000000c001`, precio de catálogo 25.00). El
cliente calcula cada precio: 25.00 más los costos elegidos.

| Línea | Cuenta | Precio unitario | Cantidad | Subtotal |
| --- | --- | --- | --- | --- |
| `lin-1` | 25.00 + 0.00 (Bien cocido) + 3.00 (Extra queso) + 1.50 (Ají) | 29.50 | 2 | 59.00 |
| `lin-2` | 25.00 + 0.00 (Jugoso) | 25.00 | 1 | 25.00 |
| `lin-3` | 25.00 + 0.00 (Jugoso) − 2.00 (Sin papas) | 23.00 | 1 | 23.00 |
| | | | **Total** | **107.00** |

```json
{
  "referenciaExterna": "web-1001",
  "clienteId": "a3c1d9e2-0000-0000-0000-000000000042",
  "total": "107.00",
  "lineas": [
    {
      "referenciaExterna": "lin-1",
      "productoId": "7c1d2e44-0000-0000-0000-00000000c001",
      "notas": "sin cebolla, bien picante",
      "cantidad": 2,
      "precioUnitario": "29.50",
      "modificadores": [
        { "modificadorReferencia": "mod-coccion", "opcionReferencia": "coc-bien", "cantidad": 1 },
        { "modificadorReferencia": "mod-extra-queso", "cantidad": 1 },
        { "modificadorReferencia": "mod-salsas", "opcionReferencia": "sal-aji", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "lin-2",
      "productoId": "7c1d2e44-0000-0000-0000-00000000c001",
      "cantidad": 1,
      "precioUnitario": "25.00",
      "modificadores": [
        { "modificadorReferencia": "mod-coccion", "opcionReferencia": "coc-jugoso", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "lin-3",
      "productoId": "7c1d2e44-0000-0000-0000-00000000c001",
      "cantidad": 1,
      "precioUnitario": "23.00",
      "modificadores": [
        { "modificadorReferencia": "mod-coccion", "opcionReferencia": "coc-jugoso", "cantidad": 1 },
        { "modificadorReferencia": "mod-sin-papas", "cantidad": 1 }
      ]
    }
  ]
}
```

Respuesta `201`:

```json
{
  "id": "e91b44f0-0000-0000-0000-000000001001",
  "referenciaExterna": "web-1001",
  "reutilizado": false,
  "total": "107.00",
  "estado": "PENDING",
  "estadoPago": "PENDING",
  "lineas": [
    {
      "id": "b1000000-0000-0000-0000-000000000001",
      "referenciaExterna": "lin-1",
      "cantidad": 2,
      "precioUnitario": "29.50",
      "subtotal": "59.00",
      "descripcion": null,
      "notas": "sin cebolla, bien picante",
      "modificadores": [
        { "modificador": "Punto de cocción", "modificadorReferencia": "mod-coccion", "opcion": "Bien cocido", "opcionReferencia": "coc-bien", "cantidad": 1, "costo": "0.00" },
        { "modificador": "Extra queso", "modificadorReferencia": "mod-extra-queso", "opcion": null, "opcionReferencia": null, "cantidad": 1, "costo": "3.00" },
        { "modificador": "Salsas", "modificadorReferencia": "mod-salsas", "opcion": "Ají", "opcionReferencia": "sal-aji", "cantidad": 1, "costo": "1.50" }
      ]
    },
    {
      "id": "b1000000-0000-0000-0000-000000000002",
      "referenciaExterna": "lin-2",
      "cantidad": 1,
      "precioUnitario": "25.00",
      "subtotal": "25.00",
      "descripcion": null,
      "notas": null,
      "modificadores": [
        { "modificador": "Punto de cocción", "modificadorReferencia": "mod-coccion", "opcion": "Jugoso", "opcionReferencia": "coc-jugoso", "cantidad": 1, "costo": "0.00" }
      ]
    },
    {
      "id": "b1000000-0000-0000-0000-000000000003",
      "referenciaExterna": "lin-3",
      "cantidad": 1,
      "precioUnitario": "23.00",
      "subtotal": "23.00",
      "descripcion": null,
      "notas": null,
      "modificadores": [
        { "modificador": "Punto de cocción", "modificadorReferencia": "mod-coccion", "opcion": "Jugoso", "opcionReferencia": "coc-jugoso", "cantidad": 1, "costo": "0.00" },
        { "modificador": "Sin papas", "modificadorReferencia": "mod-sin-papas", "opcion": null, "opcionReferencia": null, "cantidad": 1, "costo": "-2.00" }
      ]
    }
  ]
}
```

#### Ejemplo B (cliente que fija el precio, datos del cliente)

Producto «Combo familiar» (`5b2e0c11-0000-0000-0000-00000000aaaa`), vendido por una tienda en línea para
eventos. El cliente calculó cada precio unitario con sus propias reglas (escala por cantidad); los costos de
los modificadores no se recalculan.

| Línea | Cantidad | Precio unitario | Subtotal |
| --- | --- | --- | --- |
| `det-1` (bebida chica, postre extra) | 6 | 33.00 | 198.00 |
| `det-2` (bebida mediana, postre extra) | 16 | 38.00 | 608.00 |
| `det-3` (bebida grande, postre extra) | 4 | 43.00 | 172.00 |
| | | **Total** | **978.00** |

```json
{
  "referenciaExterna": "web-2042",
  "clienteId": "a3c1d9e2-0000-0000-0000-000000000042",
  "vendedorId": "3d9b7a10-0000-0000-0000-000000000017",
  "total": "978.00",
  "lineas": [
    {
      "referenciaExterna": "det-1",
      "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa",
      "descripcion": "Evento del sábado · Entrega 15:00",
      "notas": "Entregar en bolsas separadas",
      "cantidad": 6,
      "precioUnitario": "33.00",
      "modificadores": [
        { "modificadorReferencia": "mod-bebida", "opcionReferencia": "beb-chica", "cantidad": 1 },
        { "modificadorReferencia": "mod-postre", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "det-2",
      "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa",
      "descripcion": "Evento del sábado · Entrega 15:00",
      "cantidad": 16,
      "precioUnitario": "38.00",
      "modificadores": [
        { "modificadorReferencia": "mod-bebida", "opcionReferencia": "beb-mediana", "cantidad": 1 },
        { "modificadorReferencia": "mod-postre", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "det-3",
      "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa",
      "descripcion": "Evento del sábado · Entrega 15:00",
      "cantidad": 4,
      "precioUnitario": "43.00",
      "modificadores": [
        { "modificadorReferencia": "mod-bebida", "opcionReferencia": "beb-grande", "cantidad": 1 },
        { "modificadorReferencia": "mod-postre", "cantidad": 1 }
      ]
    }
  ]
}
```

Respuesta `201`:

```json
{
  "id": "e91b44f0-0000-0000-0000-000000000042",
  "referenciaExterna": "web-2042",
  "reutilizado": false,
  "total": "978.00",
  "estado": "PENDING",
  "estadoPago": "PENDING",
  "lineas": [
    {
      "id": "b2000000-0000-0000-0000-000000000001",
      "referenciaExterna": "det-1",
      "cantidad": 6,
      "precioUnitario": "33.00",
      "subtotal": "198.00",
      "descripcion": "Evento del sábado · Entrega 15:00",
      "notas": "Entregar en bolsas separadas",
      "modificadores": [
        { "modificador": "Tamaño de bebida", "modificadorReferencia": "mod-bebida", "opcion": "Chica", "opcionReferencia": "beb-chica", "cantidad": 1, "costo": "-5.00" },
        { "modificador": "Postre extra", "modificadorReferencia": "mod-postre", "opcion": null, "opcionReferencia": null, "cantidad": 1, "costo": "10.00" }
      ]
    },
    {
      "id": "b2000000-0000-0000-0000-000000000002",
      "referenciaExterna": "det-2",
      "cantidad": 16,
      "precioUnitario": "38.00",
      "subtotal": "608.00",
      "descripcion": "Evento del sábado · Entrega 15:00",
      "notas": null,
      "modificadores": [
        { "modificador": "Tamaño de bebida", "modificadorReferencia": "mod-bebida", "opcion": "Mediana", "opcionReferencia": "beb-mediana", "cantidad": 1, "costo": "0.00" },
        { "modificador": "Postre extra", "modificadorReferencia": "mod-postre", "opcion": null, "opcionReferencia": null, "cantidad": 1, "costo": "10.00" }
      ]
    },
    {
      "id": "b2000000-0000-0000-0000-000000000003",
      "referenciaExterna": "det-3",
      "cantidad": 4,
      "precioUnitario": "43.00",
      "subtotal": "172.00",
      "descripcion": "Evento del sábado · Entrega 15:00",
      "notas": null,
      "modificadores": [
        { "modificador": "Tamaño de bebida", "modificadorReferencia": "mod-bebida", "opcion": "Grande", "opcionReferencia": "beb-grande", "cantidad": 1, "costo": "5.00" },
        { "modificador": "Postre extra", "modificadorReferencia": "mod-postre", "opcion": null, "opcionReferencia": null, "cantidad": 1, "costo": "10.00" }
      ]
    }
  ]
}
```

#### Ejemplo C (cantidades por peso, datos del cliente)

Productos que se venden por kilo: «Queso fresco» (`9a4f0b21-0000-0000-0000-00000000d001`) y «Aceitunas»
(`9a4f0b21-0000-0000-0000-00000000d002`). Cada subtotal se redondea a dos decimales, mitad hacia arriba, y el
total es la suma de los subtotales ya redondeados.

| Línea | Cantidad (kg) | Precio unitario | Producto exacto | Subtotal |
| --- | --- | --- | --- | --- |
| `kg-1` | 0.375 | 42.90 | 16.0875 | 16.09 |
| `kg-2` | 1.25 | 18.30 | 22.875 | 22.88 |
| | | | **Total** | **38.97** |

```json
{
  "referenciaExterna": "web-3005",
  "total": "38.97",
  "lineas": [
    { "referenciaExterna": "kg-1", "productoId": "9a4f0b21-0000-0000-0000-00000000d001", "cantidad": 0.375, "precioUnitario": "42.90" },
    { "referenciaExterna": "kg-2", "productoId": "9a4f0b21-0000-0000-0000-00000000d002", "cantidad": 1.25, "precioUnitario": "18.30" }
  ]
}
```

Un `total` de `"38.96"` (la suma sin redondear, 38.9625, truncada) responde `422 TOTAL_NO_COINCIDE`. La
respuesta devuelve `"subtotal": "16.09"` y `"subtotal": "22.88"`.

### 5.3 Reemplazar las líneas de un pedido

`PUT /api/integrations/v1/orders/{referenciaExterna}/lines`

Reemplaza las líneas y el total de un pedido creado por esta API por las de una revisión nueva.
El cuerpo es el estado completo de las líneas.

**Parámetro de ruta**

| Parámetro | Tipo | Obligatorio | Reglas |
| --- | --- | --- | --- |
| `referenciaExterna` | texto | Sí | La del pedido creado con 5.2. Pedido inexistente o creado en el ERP: `404` |

**Cuerpo**

| Campo | Tipo | Obligatorio | Reglas |
| --- | --- | --- | --- |
| `companyId` | UUID | No | No se envía (§2). Si viene y es distinto de la empresa configurada: `403 EMPRESA_NO_PERMITIDA` |
| `revisionReferencia` | texto | Sí | Identificador de la revisión en el cliente; clave de idempotencia |
| `revisionNumero` | entero | Sí | ≥ 1. Número de la revisión; crece con cada revisión |
| `total` | importe | Sí | No negativo (negativo: `400 SOLICITUD_INVALIDA`). Debe igualar la suma de los subtotales de las líneas, cada uno redondeado a dos decimales (§3); si no: `422 TOTAL_NO_COINCIDE` |
| `lineas` | lista | Sí | Estado completo de las líneas, con los mismos campos y reglas que en 5.2 |

**Cómo se aplican las líneas**: se emparejan por `lineas[].referenciaExterna`. Las que existen se
actualizan, las nuevas se crean y las que no vienen se **eliminan en el ERP** (el historial de revisiones vive
en el cliente). Un modificador u opción inactivo se acepta solo en una línea que ya lo tenía; en una línea
nueva se rechaza con `MODIFICADOR_INACTIVO` u `OPCION_INACTIVA`.

**Respuesta** `200`: el pedido completo, con el formato de la respuesta de 5.2 (`reutilizado` es `true` solo
si la petición repite la revisión ya aplicada), más:

| Campo | Tipo | Descripción |
| --- | --- | --- |
| `revisionAplicada` | entero | `revisionNumero` vigente tras la petición |

**Errores de esta ruta**: `400`, `401`, `403`, `404`, `409 REVISION_OBSOLETA`, `409 REVISION_EN_CONFLICTO`,
`409 PEDIDO_CON_COMPROBANTE`, `422` (los de 5.2), `503`.

| Regla | Resultado |
| --- | --- |
| Misma `revisionReferencia` y `revisionNumero` que la aplicada | `200` con el estado actual y `reutilizado: true`, sin cambios (reintento), aunque el pedido ya tenga comprobante |
| `revisionNumero` menor al aplicado | `409 REVISION_OBSOLETA`: una petición vieja no pisa una revisión más nueva |
| Mismo `revisionNumero` que el aplicado con otra `revisionReferencia`, o la misma `revisionReferencia` con otro `revisionNumero` | `409 REVISION_EN_CONFLICTO`: no se aplica nada |
| Pedido con comprobante emitido | `409 PEDIDO_CON_COMPROBANTE` |
| Pedido con abonos ya cobrados | Se acepta; el saldo es el nuevo total menos lo pagado. Si el nuevo total queda igual a lo pagado, el pedido queda «Por emitir comprobante»; si queda por debajo, «Pagado de más», y el ERP no lo cobra ni lo factura hasta que una revisión lo corrija. El detalle está en [`pedidos-por-cobrar.md`](pedidos-por-cobrar.md) |
| `total` no cuadra con las líneas | `422 TOTAL_NO_COINCIDE`; no cambia nada |
| Cualquier error | No cambia nada: una sola transacción con el pedido bloqueado |

Las reglas de revisión se evalúan en este orden: reintento, conflicto, obsoleta y, por último, comprobante
emitido. Una revisión aplicada guarda siempre el nuevo total, aunque no cambie.

`REVISION_EN_CONFLICTO` es un código propio y no `REVISION_OBSOLETA`. Razón: «obsoleta» dice al cliente que envíe una revisión más nueva, y aquí eso no resuelve nada; el conflicto indica que dos revisiones distintas comparten número (o una misma referencia cambió de número), un error del cliente que solo se corrige renumerando.

#### Ejemplo A (restaurante, datos del cliente)

Revisión 2 de `web-1001`: `lin-1` pasa de 2 a 3 unidades, `lin-2` se quita, `lin-3` no cambia y se agrega
`lin-4`.

| Línea | Cuenta | Precio unitario | Cantidad | Subtotal |
| --- | --- | --- | --- | --- |
| `lin-1` | 25.00 + 0.00 (Bien cocido) + 3.00 (Extra queso) + 1.50 (Ají) | 29.50 | 3 | 88.50 |
| `lin-3` | 25.00 + 0.00 (Jugoso) − 2.00 (Sin papas) | 23.00 | 1 | 23.00 |
| `lin-4` | 25.00 + 0.00 (Término medio) + 1.00 (Mayonesa) | 26.00 | 1 | 26.00 |
| | | | **Total** | **137.50** |

`PUT /api/integrations/v1/orders/web-1001/lines`

```json
{
  "revisionReferencia": "rev-1001-2",
  "revisionNumero": 2,
  "total": "137.50",
  "lineas": [
    {
      "referenciaExterna": "lin-1",
      "productoId": "7c1d2e44-0000-0000-0000-00000000c001",
      "notas": "sin cebolla, bien picante",
      "cantidad": 3,
      "precioUnitario": "29.50",
      "modificadores": [
        { "modificadorReferencia": "mod-coccion", "opcionReferencia": "coc-bien", "cantidad": 1 },
        { "modificadorReferencia": "mod-extra-queso", "cantidad": 1 },
        { "modificadorReferencia": "mod-salsas", "opcionReferencia": "sal-aji", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "lin-3",
      "productoId": "7c1d2e44-0000-0000-0000-00000000c001",
      "cantidad": 1,
      "precioUnitario": "23.00",
      "modificadores": [
        { "modificadorReferencia": "mod-coccion", "opcionReferencia": "coc-jugoso", "cantidad": 1 },
        { "modificadorReferencia": "mod-sin-papas", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "lin-4",
      "productoId": "7c1d2e44-0000-0000-0000-00000000c001",
      "cantidad": 1,
      "precioUnitario": "26.00",
      "modificadores": [
        { "modificadorReferencia": "mod-coccion", "opcionReferencia": "coc-termino", "cantidad": 1 },
        { "modificadorReferencia": "mod-salsas", "opcionReferencia": "sal-mayo", "cantidad": 1 }
      ]
    }
  ]
}
```

Respuesta `200`:

```json
{
  "id": "e91b44f0-0000-0000-0000-000000001001",
  "referenciaExterna": "web-1001",
  "reutilizado": false,
  "total": "137.50",
  "estado": "PENDING",
  "estadoPago": "PENDING",
  "revisionAplicada": 2,
  "lineas": [
    {
      "id": "b1000000-0000-0000-0000-000000000001",
      "referenciaExterna": "lin-1",
      "cantidad": 3,
      "precioUnitario": "29.50",
      "subtotal": "88.50",
      "descripcion": null,
      "notas": "sin cebolla, bien picante",
      "modificadores": [
        { "modificador": "Punto de cocción", "modificadorReferencia": "mod-coccion", "opcion": "Bien cocido", "opcionReferencia": "coc-bien", "cantidad": 1, "costo": "0.00" },
        { "modificador": "Extra queso", "modificadorReferencia": "mod-extra-queso", "opcion": null, "opcionReferencia": null, "cantidad": 1, "costo": "3.00" },
        { "modificador": "Salsas", "modificadorReferencia": "mod-salsas", "opcion": "Ají", "opcionReferencia": "sal-aji", "cantidad": 1, "costo": "1.50" }
      ]
    },
    {
      "id": "b1000000-0000-0000-0000-000000000003",
      "referenciaExterna": "lin-3",
      "cantidad": 1,
      "precioUnitario": "23.00",
      "subtotal": "23.00",
      "descripcion": null,
      "notas": null,
      "modificadores": [
        { "modificador": "Punto de cocción", "modificadorReferencia": "mod-coccion", "opcion": "Jugoso", "opcionReferencia": "coc-jugoso", "cantidad": 1, "costo": "0.00" },
        { "modificador": "Sin papas", "modificadorReferencia": "mod-sin-papas", "opcion": null, "opcionReferencia": null, "cantidad": 1, "costo": "-2.00" }
      ]
    },
    {
      "id": "b1000000-0000-0000-0000-000000000004",
      "referenciaExterna": "lin-4",
      "cantidad": 1,
      "precioUnitario": "26.00",
      "subtotal": "26.00",
      "descripcion": null,
      "notas": null,
      "modificadores": [
        { "modificador": "Punto de cocción", "modificadorReferencia": "mod-coccion", "opcion": "Término medio", "opcionReferencia": "coc-termino", "cantidad": 1, "costo": "0.00" },
        { "modificador": "Salsas", "modificadorReferencia": "mod-salsas", "opcion": "Mayonesa", "opcionReferencia": "sal-mayo", "cantidad": 1, "costo": "1.00" }
      ]
    }
  ]
}
```

#### Ejemplo B (cliente que fija el precio, datos del cliente)

Revisión 2 de `web-2042`: `det-3` pasa de 4 a 5 unidades.

| Línea | Cantidad | Precio unitario | Subtotal |
| --- | --- | --- | --- |
| `det-1` | 6 | 33.00 | 198.00 |
| `det-2` | 16 | 38.00 | 608.00 |
| `det-3` | 5 | 43.00 | 215.00 |
| | | **Total** | **1021.00** |

`PUT /api/integrations/v1/orders/web-2042/lines`

```json
{
  "revisionReferencia": "rev-2042-2",
  "revisionNumero": 2,
  "total": "1021.00",
  "lineas": [
    {
      "referenciaExterna": "det-1",
      "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa",
      "descripcion": "Evento del sábado · Entrega 15:00",
      "notas": "Entregar en bolsas separadas",
      "cantidad": 6,
      "precioUnitario": "33.00",
      "modificadores": [
        { "modificadorReferencia": "mod-bebida", "opcionReferencia": "beb-chica", "cantidad": 1 },
        { "modificadorReferencia": "mod-postre", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "det-2",
      "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa",
      "descripcion": "Evento del sábado · Entrega 15:00",
      "cantidad": 16,
      "precioUnitario": "38.00",
      "modificadores": [
        { "modificadorReferencia": "mod-bebida", "opcionReferencia": "beb-mediana", "cantidad": 1 },
        { "modificadorReferencia": "mod-postre", "cantidad": 1 }
      ]
    },
    {
      "referenciaExterna": "det-3",
      "productoId": "5b2e0c11-0000-0000-0000-00000000aaaa",
      "descripcion": "Evento del sábado · Entrega 15:00",
      "cantidad": 5,
      "precioUnitario": "43.00",
      "modificadores": [
        { "modificadorReferencia": "mod-bebida", "opcionReferencia": "beb-grande", "cantidad": 1 },
        { "modificadorReferencia": "mod-postre", "cantidad": 1 }
      ]
    }
  ]
}
```

Respuesta `200`:

```json
{
  "id": "e91b44f0-0000-0000-0000-000000000042",
  "referenciaExterna": "web-2042",
  "reutilizado": false,
  "total": "1021.00",
  "estado": "PENDING",
  "estadoPago": "PENDING",
  "revisionAplicada": 2,
  "lineas": [
    {
      "id": "b2000000-0000-0000-0000-000000000001",
      "referenciaExterna": "det-1",
      "cantidad": 6,
      "precioUnitario": "33.00",
      "subtotal": "198.00",
      "descripcion": "Evento del sábado · Entrega 15:00",
      "notas": "Entregar en bolsas separadas",
      "modificadores": [
        { "modificador": "Tamaño de bebida", "modificadorReferencia": "mod-bebida", "opcion": "Chica", "opcionReferencia": "beb-chica", "cantidad": 1, "costo": "-5.00" },
        { "modificador": "Postre extra", "modificadorReferencia": "mod-postre", "opcion": null, "opcionReferencia": null, "cantidad": 1, "costo": "10.00" }
      ]
    },
    {
      "id": "b2000000-0000-0000-0000-000000000002",
      "referenciaExterna": "det-2",
      "cantidad": 16,
      "precioUnitario": "38.00",
      "subtotal": "608.00",
      "descripcion": "Evento del sábado · Entrega 15:00",
      "notas": null,
      "modificadores": [
        { "modificador": "Tamaño de bebida", "modificadorReferencia": "mod-bebida", "opcion": "Mediana", "opcionReferencia": "beb-mediana", "cantidad": 1, "costo": "0.00" },
        { "modificador": "Postre extra", "modificadorReferencia": "mod-postre", "opcion": null, "opcionReferencia": null, "cantidad": 1, "costo": "10.00" }
      ]
    },
    {
      "id": "b2000000-0000-0000-0000-000000000003",
      "referenciaExterna": "det-3",
      "cantidad": 5,
      "precioUnitario": "43.00",
      "subtotal": "215.00",
      "descripcion": "Evento del sábado · Entrega 15:00",
      "notas": null,
      "modificadores": [
        { "modificador": "Tamaño de bebida", "modificadorReferencia": "mod-bebida", "opcion": "Grande", "opcionReferencia": "beb-grande", "cantidad": 1, "costo": "5.00" },
        { "modificador": "Postre extra", "modificadorReferencia": "mod-postre", "opcion": null, "opcionReferencia": null, "cantidad": 1, "costo": "10.00" }
      ]
    }
  ]
}
```

## 6. Lectura y anulación

Esta API **no tiene rutas de lectura**. El estado del pedido, los pagos y el comprobante los lee el cliente
por sus propios medios de solo lectura, fuera de esta API.

Un pedido de esta API **no se anula** desde el ERP en ningún estado: la pantalla no lo ofrece y el servidor
lo rechaza. La API tampoco tiene una ruta para anularlo, así que hoy no se puede anular de ninguna manera.
Razón: anular un pedido que la integración sigue considerando vigente dejaría a los dos sistemas en
desacuerdo; la anulación llegará cuando la API tenga una forma de pedirla.

## 7. Decisiones del contrato

| Tema | Decisión | Razón |
| --- | --- | --- |
| Producto | Se referencia solo por `id` (`productoId`, `productoIds`) | El SKU no es único en el esquema del ERP; hacerlo único cambiaría el catálogo. Alternativa rechazada: aceptar `sku` con un error de ambigüedad |
| Referencias | Una referencia para el modificador y otra para cada opción, única dentro de su modificador; la línea nombra las dos | Dos modificadores pueden repetir el nombre de una opción sin choque, y el ERP valida que la opción sea de ese modificador |
| `descripcion` de la línea | Se acepta: texto libre que sale en el comprobante, distinto de `notas` | Un dato que debe verse en el comprobante no cabe en `notas`, que nunca se imprime ahí |
| Revisión con abonos | Se acepta; el saldo es el nuevo total menos lo pagado, también si el nuevo total queda por debajo de lo pagado («Pagado de más») | El cobro es del ERP y el cliente no debe quedar bloqueado por un abono; la devolución de lo pagado de más no existe todavía en el ERP |
| Revisión con comprobante | `409 PEDIDO_CON_COMPROBANTE` | Un comprobante emitido no se cambia por líneas |
| Línea ausente de la revisión | Se elimina en el ERP | El cuerpo es el estado completo; el historial vive en el cliente |
| Revisión repetida con otra referencia | `409 REVISION_EN_CONFLICTO` | Ver la tabla de 5.3 |
| Modificador u opción inactivo en una línea nueva | `MODIFICADOR_INACTIVO`, `OPCION_INACTIVA` | Distingue un catálogo desactivado de una sincronización que falta |
| Límites | Los de «Límites» (§3); los que dependen del comprobante electrónico, a confirmar con FactPro | El repositorio no documenta el límite del proveedor |
| Precio | La API siempre respeta `precioUnitario`; el ERP no calcula precios por la API ni los compara con el catálogo, solo verifica el total | El cliente es dueño de su regla de precio; el cálculo por catálogo es solo del POS, con sesión de usuario |
| Total con cantidades por peso | Cada subtotal se redondea a dos decimales, mitad hacia arriba, y el total es la suma exacta de esos subtotales | Es el importe que el cliente muestra y factura por línea; comparar contra la suma sin redondear rechazaría totales correctos. Alternativa rechazada: comparar con tolerancia, que aceptaría totales que no cuadran con ninguna línea |
| Total negativo | `400 SOLICITUD_INVALIDA` (formato), no `422` | Un pedido no puede valer menos que cero; es un error de formato del cliente, no una regla de negocio |
| Precio unitario negativo y cantidad inválida | `422 PRECIO_INVALIDO` y `422 CANTIDAD_INVALIDA`, no `400` | Dependen de la regla de precio y de la unidad del producto, que solo conoce el ERP |
| Anulación de pedidos de la API | No se anulan desde el ERP; la API no tiene ruta para anularlos | Ver §6 |
