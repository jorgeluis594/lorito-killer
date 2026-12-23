# Variantes de producto

Un producto con variantes agrupa las combinaciones de un mismo modelo (talla, color u otra opción) bajo una sola ficha. Cada combinación conserva su precio, precio de compra, stock y código. El negocio registra el modelo una vez; en caja se busca el modelo y se elige la combinación. Está disponible para todas las empresas, sin feature flag: quien no usa variantes solo ve una sección opcional en la ficha.

Los modificadores, que se agregan al vender y no tienen stock, están en [`modificadores.md`](modificadores.md).

## Vocabulario

| Concepto | Modelo | UI | Ejemplo |
| --- | --- | --- | --- |
| Producto con variantes | `ProductGroup` | «Producto» | «Adidas F50 Club» |
| Opción | Elemento de `ProductGroup.options` | «Opción» | «Talla». No es la opción de un modificador |
| Valor | Elemento de los valores de una opción | «Valor» | «42» |
| Variante | `Product` con `groupId` y `variantKey` | «Variante» | «Rojo / 42» |
| Nombre completo | `Product.name` de la variante | — | «Adidas F50 Club - Rojo / 42» |

## Decisiones

| Decisión | Razón |
| --- | --- |
| Cada variante es un `Product` con `groupId` y `variantKey`; no existe una tabla de variantes aparte | Ventas, stock, packs, mesas, comprobantes y la API de integraciones siguen apuntando a `productId` sin cambios. Alternativa rechazada: un modelo `ProductVariant`, que obligaría a migrar todo eso |
| Opciones y valores, en orden, en un JSON en `ProductGroup.options`, validado con Zod al leer y al escribir | Nada consulta ni filtra por opción en SQL. Alternativa rechazada: tablas de opciones y valores |
| `variantKey` son los ids de los valores de la combinación, ordenados y unidos con `\|`; es la única fuente de la combinación | Reordenar opciones no lo cambia, y no hay un segundo mapa que pueda contradecirlo. Un índice único (`groupId`, `variantKey`) impide combinaciones repetidas |
| `Product.name` guarda el nombre completo, escrito por el servidor | Carrito, ticket, comprobante, ajustes de stock, packs, mesas, exportación, reportes y búsqueda leen el nombre como siempre |
| Descripción, categorías, destino de preparación y modificadores se escriben en cada variante; el grupo solo guarda nombre y opciones | Ninguna lectura existente aprende a heredar datos del grupo |
| La visibilidad (`hidden`) es por variante; el producto está oculto si todas sus variantes lo están | Un solo campo de visibilidad, el que ya leen las ventas |
| Crear, convertir, vincular y editar son un solo caso de uso (`planProductGroupSave` puro y `saveProductGroup` en una transacción) | Convertir y vincular son variantes que ya existían como producto suelto; una sola regla valida todo |
| La lista agrupada es una lectura y una ruta nuevas (`getCatalogEntries`, `GET /api/products/catalog`); la lectura de productos existente no cambia | Exportación, ajustes de stock, packs, Mesas, Para llevar y Delivery siguen viendo cada variante por separado |
| La variante se elige solo en **Nueva venta** | Es la pantalla de una tienda. En Mesas, Para llevar y Delivery cada variante aparece como un producto suelto con su nombre completo |
| Los productos existentes no se agrupan solos | Adivinar la combinación por el nombre mezclaría productos distintos |
| El stock de una variante guardada solo cambia con ventas y ajustes de stock; guardar la ficha nunca lo escribe | Mantiene la regla del resto del sistema y no pisa una venta simultánea |
| El código único por empresa se verifica dentro de la transacción, sin índice en la base | Hoy el código no es único en la base y un índice fallaría si ya hay repetidos. Dos guardados simultáneos de productos distintos con el mismo código pueden coincidir |

Las tablas y columnas están en [`prisma/schema.prisma`](../prisma/schema.prisma) y la entrada del guardado en `src/product/groups/schema.ts`. Los productos sin grupo tienen `groupId` y `variantKey` en `null` y no cambian. Las escrituras de producto suelto nunca envían `groupId` ni `variantKey`: solo el repositorio de grupos los escribe.

## Alcance

- Solo productos con inventario que se venden por unidad («Producto con inventario», unidad «und»). La sección no aparece con unidad kg; packs, servicios y platos no tienen variantes.
- Una sola imagen por producto con variantes.
- No se puede quitar una opción guardada ni cambiar la combinación de una variante guardada: se separan las variantes y se arma de nuevo.
- Los reportes muestran cada variante con su nombre completo, no sumadas por modelo.

## Reglas

| Aspecto | Comportamiento |
| --- | --- |
| Límites | Hasta 3 opciones, 30 valores por opción y 100 variantes por producto; nombres de opción y de valor de 1 a 30 caracteres. Cubren ropa y calzado |
| Nombres repetidos | Ni opciones dentro del producto ni valores dentro de una opción, sin distinguir mayúsculas ni espacios de los bordes: «rojo» y «Rojo » son el mismo |
| Combinación | Cada variante tiene exactamente un valor de cada opción. Dos variantes no comparten combinación. No todas las combinaciones tienen que existir |
| Nombre completo | Nombre del producto, « - » y los valores separados por « / », en el orden de las opciones |
| Orden | Las variantes siguen el orden de las opciones y de los valores que escribió el usuario; 40, 41 y 42 no se ordenan solos. Los valores se reordenan con **Subir** y **Bajar** |
| Precio, precio de compra y código | Propios de cada variante. Precio de venta mayor que cero, hasta dos decimales: el exceso se rechaza, no se redondea |
| Código | Opcional; letras, números y guion bajo. No puede repetirse en otro producto o variante de la empresa, sin distinguir mayúsculas |
| Stock | Propio de cada variante. Se escribe solo al crear una variante nueva; después se corrige en Ajustes de stock |
| Agregar un valor | Crea las combinaciones con ese valor. Copian los precios de la variante más parecida, de preferencia visible, y empiezan con cantidad 0 y sin código |
| Agregar una opción a un producto guardado | Las variantes existentes reciben el valor elegido en «Las variantes actuales serán» y conservan stock, código y ventas; las demás combinaciones son nuevas y copian los precios de la variante de la que salen |
| Quitar un valor guardado | Elimina sus variantes; cada una debe poder eliminarse. Un valor que se queda sin variantes desaparece de la opción al guardar |
| Renombrar | Renombrar el producto, una opción o un valor reescribe el nombre completo de sus variantes. Las ventas anteriores muestran el nombre nuevo al consultarlas, como al renombrar cualquier producto. Los comprobantes ya enviados a SUNAT no cambian |
| Datos comunes | Categorías, descripción, destino de preparación y lista de modificadores de la ficha se aplican a todas las variantes. Sin cambios en el destino o en los modificadores, cada variante guardada conserva los suyos, y las nuevas y las vinculadas toman los del producto de la ficha |
| Producto de la ficha | Es la referencia de las variantes nuevas y vinculadas: una variante guardada o, al convertir, el producto que se convierte |
| Imagen | Cambiarla o quitarla en la ficha lo hace en todas las variantes. Si no se toca, cada una conserva la suya y el selector de venta muestra la de la variante elegida |
| Qué se puede vincular | Un producto con inventario, por unidad, de la misma empresa y que no sea ya una variante |
| Vincular | El producto toma la categoría, la descripción, el destino y los modificadores de la ficha, y conserva su imagen, precio, stock, código y ventas. Antes de guardar se avisa: «Los productos vinculados tomarán la categoría, la descripción y los modificadores de esta ficha» |
| Destino de preparación | Toda variante que queda visible y es nueva, vinculada, se desoculta o cambia de destino necesita un destino activo. Una variante guardada que ya era visible y conserva su destino no se revalida. Solo un administrador con restaurantes activo cambia el destino; un cajero que no lo cambia puede guardar |
| Ocultar una variante | Deja de ofrecerse en ventas y conserva stock y código. No se puede si forma parte de un pack |
| Ocultar el producto | Oculta todas sus variantes; no se puede si alguna está en un pack. **Desocultar** las muestra todas, también las que se habían ocultado una por una, y valida el destino |
| Eliminar una variante | Solo si no tiene ventas, su stock es 0, no está en un pack y no es la única. Si tiene ventas o stock se ofrece ocultarla |
| Eliminar el producto | Todas sus variantes deben cumplir esas condiciones, salvo la de ser la única. Si no, nada se elimina y se ofrece ocultar el producto, salvo que el impedimento sea un pack |
| Separar variantes | Las variantes, incluidas las ocultas, vuelven a ser productos sueltos con su nombre completo, stock, código y ventas, y el grupo se borra. Es la salida si se agrupó mal |
| Variante como producto suelto | Una variante no se edita, oculta ni elimina por las rutas de producto suelto: responden `409` con `ProductGrouped` sin escribir |
| Packs y ajustes de stock | Eligen una variante concreta por su nombre completo |
| Modificadores de una integración | Los asigna la integración por producto: cada variante conserva los suyos al guardar la ficha y una variante nueva empieza sin ellos hasta la siguiente sincronización. La API de integraciones no cambia: `productoId` identifica una variante |

## Productos

En Dashboard → Productos (administrador y cajero), un producto con variantes ocupa una fila:

- Nombre con «6 variantes», categorías, stock total y «—» en Código.
- Precio de venta «Desde S/ 189.00», sin «Desde» si todas cuestan igual; el precio de compra sigue la misma regla.
- Si alguna variante no tiene stock, se agrega «2 sin stock». Si ninguna tiene: «Sin stock».
- El contador del título, la paginación y el tamaño de página cuentan el producto como uno.
- La búsqueda lo encuentra por su nombre, por un valor («rojo») o por el código de una variante, y trae todas sus variantes, no solo las que coincidieron. Conserva los tres pasos de búsqueda de la lista de productos.
- «Mostrar solo productos sin stock» incluye los que tienen al menos una variante en cero.
- Sin «Mostrar ocultos», solo cuentan las variantes visibles; con él, la fila incluye las ocultas y se marca «Oculto» si todas lo están.
- Orden por nombre, por stock sumado o por la fecha de creación más reciente; el orden por stock y por fecha suma solo las variantes que coincidieron con la búsqueda y los filtros, mientras que la fila muestra el total de todas.
- Acciones: **Editar**, **Ocultar** o **Desocultar**, **Separar variantes** (con confirmación) y **Eliminar**. Si **Desocultar** falla por un destino inactivo, un administrador elige otro destino, que pasa a todas las variantes; a los demás se les pide que lo haga un administrador.
- Un grupo cuyo JSON de opciones no pasa el esquema se registra y sus productos se muestran sueltos: siguen siendo vendibles.

## Ficha de producto: sección «Variantes»

- Sin opciones: «Este producto no tiene tallas, colores ni otras variantes», con **Agregar opción**.
- Cada opción se edita con su nombre y sus valores; nada llega a la tabla hasta pulsar **Listo**. Enter en un valor agrega el siguiente y no guarda la ficha. Una opción sin guardar se puede **Quitar**; una guardada, no.
- Con opciones, los campos únicos de precio, cantidad y código se reemplazan por la tabla de variantes: combinación, precio de venta, precio de compra, cantidad y código. En el celular cada variante es una tarjeta con los mismos campos.
- **Aplicar venta a todas** y **Aplicar compra a todas** copian un precio de venta o de compra a todas las filas. No existe para cantidad ni código.
- La cantidad se escribe solo en las filas nuevas. Las guardadas y las vinculadas la muestran y se corrige en Ajustes de stock.
- Marcas de fila: «Nueva» (al editar un producto guardado o al convertir), «Este producto», «Vinculado» y «Oculta».
- Las combinaciones quitadas quedan en «3 combinaciones sin crear», con **Agregar**.
- Cada fila guardada tiene **Ocultar** o **Desocultar** y **Eliminar**. Una fila eliminada pasa a «Se eliminarán al guardar», con **Deshacer**.
- Contador «N variantes · máximo 100».
- Cerrar con cambios en las variantes pregunta «¿Descartar los cambios?», con **Descartar** y **Seguir editando**.

### Crear

Se llena la ficha como siempre (nombre, categoría, descripción, precio, cantidad y código) y se agregan opciones. La ficha genera todas las combinaciones. La primera toma la cantidad y el código escritos; las demás copian los precios y empiezan con cantidad 0 y sin código. Si se quita esa primera fila, la cantidad y el código pasan a la siguiente. Se corrige la tabla, se quitan las combinaciones que no se venden y se guarda.

### Convertir un producto existente

Al agregar opciones a un producto suelto, su fila se marca «Este producto» y conserva su id, stock, código, precio y ventas. «¿Qué combinación es el producto actual?» permite cambiar a qué combinación corresponde. Esa fila no se puede quitar, y un valor que usa no se puede quitar hasta elegir otra combinación.

### Vincular productos existentes

En una fila «Nueva», **Usar un producto existente** busca un producto vinculable. La fila toma su precio, stock y código y se marca «Vinculado». Al guardar deja de aparecer suelto.

## Nueva venta

- El buscador lee la lista agrupada, que nunca devuelve variantes ocultas. Un producto con variantes ocupa una fila: «Adidas F50 Club · 6 variantes · 14 und en stock», el precio menor con «desde» si los precios difieren y el botón **Elegir**.
- Si solo queda una variante visible, se agrega sin abrir el selector.
- **Con lector o código escrito:** el código de una variante la agrega directo, sin selector.
- El carrito muestra el nombre completo. El cobro, los totales, el carrito y el comprobante no cambian: reciben un producto.

### Selector de variante

Hoja inferior en el celular y diálogo en escritorio, como el de modificadores.

- Cabecera con el nombre del producto y la imagen de la variante elegida o de la primera visible. Un grupo de botones por opción, en el orden de la ficha.
- Un valor sin variantes visibles no se ofrece. Un valor sin variante para lo ya elegido aparece deshabilitado. Tocar un valor elegido lo libera. Si una opción tiene un solo valor, viene elegida.
- Con la combinación completa muestra precio y stock, y el botón dice **Agregar · S/ 189.00**. Sin completarla, dice «Elige talla» y está deshabilitado.
- Si la variante tiene modificadores por elegir, el botón dice **Continuar** y después se abre el selector de modificadores.
- Una variante en cero muestra «Sin stock» y se puede agregar; como con cualquier producto, el carrito la quita y avisa que no tiene stock.
- Al cerrar sin agregar se conservan la búsqueda y la lista, y el foco vuelve a la fila. Al agregar, el foco vuelve al buscador.

## Guardado y concurrencia

`saveProductGroup` corre en una transacción `ReadCommitted`:

1. Bloquea el grupo con `FOR UPDATE` y, ordenados por id, sus productos y los que se convierten o vinculan, siempre filtrando por `companyId`.
2. Lee stock, ventas, packs y los productos que ya usan alguno de los códigos.
3. `planProductGroupSave` decide si el guardado es válido y qué crear, actualizar y eliminar. Un rechazo deshace todo.
4. Valida los destinos, escribe el grupo (y siempre su `updatedAt`), los productos, las categorías, la imagen y los modificadores. Las actualizaciones nunca escriben `stock`.

| Regla | Razón |
| --- | --- |
| Editar envía el `updatedAt` visto al abrir la ficha; si cambió, se rechaza con `ProductGroupChanged`. Ocultar y desocultar el producto también cambian el `updatedAt` | Dos personas no se pisan: la segunda en guardar recibe el aviso |
| Toda variante guardada del grupo debe venir en la entrada o en la lista de eliminadas | Una variante omitida es una entrada inválida, nunca una eliminación silenciosa |
| Los ids del grupo y de las variantes nuevas los genera el cliente y son estables ante un reintento. Repetir un alta que sí se completó responde `ProductGroupExists` | Un doble toque o un reintento no duplica el producto |
| Una variante nueva con un id que ya existe se rechaza | Crear nunca actualiza |
| Dos grupos que vinculan el mismo producto: el segundo espera el bloqueo, lo ve con grupo y se rechaza | Un producto tiene un solo grupo |
| Una venta mientras se guarda: espera a la fila o termina antes, y su descuento se conserva | El guardado no escribe stock |
| Una venta de una variante que se está eliminando: si la venta confirma primero, la eliminación se rechaza por tener ventas; si no, la venta falla completa | Una variante con ventas nunca se elimina |
| El tiempo límite de la transacción es 20 s, configurable con `PRODUCT_GROUP_SAVE_TIMEOUT_MS` (documentada en `.env.example`) | Los 5 s por defecto de Prisma pueden no alcanzar para 100 variantes con modificadores |

Separar, ocultar, desocultar y eliminar el producto usan el mismo bloqueo del grupo y sus productos.

## Permisos

Los permisos de productos no cambian.

| Acción | Permiso |
| --- | --- |
| Crear | `products:create` |
| Editar, convertir o vincular | `products:update` |
| Separar variantes | `products:update` |
| Ocultar, desocultar o eliminar el producto | `products:delete` |
| Cambiar el destino de preparación | Administrador con restaurantes activo |
| Ver y vender | `products:read` |

Administrador y cajero pueden todo lo anterior salvo que solo el administrador cambia el destino; vendedor y mozo solo ven y venden. `companyId` y el rol salen siempre de la sesión.

## Cuando algo falla

| Situación | Qué ve el usuario | Qué puede hacer |
| --- | --- | --- |
| Guardado correcto | «Producto guardado con 6 variantes» | Seguir |
| Falta un precio o es cero | La fila marcada: «Escribe un precio mayor que cero» | Corregir; no se guardó nada |
| Código con caracteres no válidos | La fila marcada: «El código solo puede contener letras, números y guion bajo» | Corregir |
| Código repetido | La fila marcada: «Ya usas este código en Adidas F50 Club - Negro / 42» | Cambiarlo |
| Se superan los límites | «Serían 120 variantes; el máximo es 100», «Una opción admite hasta 30 valores» o «Un producto admite hasta 3 opciones» | Quitar valores u opciones |
| Otra persona guardó el producto mientras la ficha estaba abierta | «Este producto cambió mientras lo editabas. Recarga para ver la versión actual y vuelve a aplicar tus cambios», que se desplaza a la vista y toma el foco | **Recargar**; no se guardó nada |
| El producto que se vincula ya es variante de otro | La fila marcada: «Este producto ya es variante de Adidas F50 Pro» | Elegir otro |
| Una variante que se quiere eliminar tiene ventas o stock | «Rojo / 42 ya tiene ventas. Puedes ocultarla» o «… todavía tiene stock. Ajusta el stock a 0 o puedes ocultarla» | **Ocultar** |
| Una variante que se quiere eliminar está en un pack | «Rojo / 42 está en un pack. Quítala del pack primero» | Quitarla del pack |
| Un destino de preparación no está activo | La fila marcada con el aviso del destino | Un administrador elige otro destino |
| Se edita o elimina como producto suelto uno que ya es variante | «Este producto ahora es una variante de Adidas F50 Club. Recarga la lista» | Recargar |
| No hay conexión al guardar | «No se pudo guardar. Revisa tu conexión», con la ficha intacta | Guardar de nuevo; si el alta ya se había completado, responde «Este producto ya fue creado» y no lo duplica |
| La variante dejó de estar disponible antes de cobrar, o no hay stock | Lo mismo que con cualquier producto | Corregir el carrito |

## Observabilidad

| Evento | Nivel | Cuándo |
| --- | --- | --- |
| `product_group_saved` | info | Guardado confirmado, con cuántas variantes se crearon, actualizaron, vincularon y eliminaron |
| `product_group_rejected` | info | Guardado rechazado, con el tipo y cuántas filas se marcaron |
| `product_group_save_failed` | error | Falla inesperada del guardado o de separar, ocultar o eliminar, con la etapa |
| `product_group_hidden_changed`, `product_group_ungrouped`, `product_group_deleted` | info | Ocultar o desocultar, separar y eliminar el producto |
| `product_group_find_failed` | error | Falla al leer un producto con variantes para la ficha |
| `product_group_options_invalid` | error | Un JSON de opciones guardado que no pasa el esquema |
| `product_catalog_failed` | error | Falla de la lista agrupada |

No se registran nombres de productos, precios ni códigos.
