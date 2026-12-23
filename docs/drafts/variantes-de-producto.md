# Variantes de producto: definición de producto

**Estado:** definición cerrada, sin implementar. 23/12/2026. Origen: pedido del founder de agregar variantes con el menor cambio posible, reutilizando las reglas de Yoyos. Hoy existen productos individuales con precio, stock y código propios, y modificadores ([`modificadores.md`](../modificadores.md)). El diseño técnico está en [`variantes-de-producto-technical.md`](variantes-de-producto-technical.md).

## Problema y situación

Una tienda de zapatillas registra hoy cada talla y color como un producto suelto: «Adidas F50 Club rojo 40», «Adidas F50 Club rojo 41», «Adidas F50 Club rojo 42». Crear un modelo en seis tallas y dos colores exige llenar doce veces la misma ficha. En caja, con un cliente esperando, el cajero busca «F50» y recorre doce filas casi iguales; si toca la vecina, el stock de dos tallas queda mal. Cuando sube el precio, hay que abrir doce fichas.

## Objetivo

El negocio registra el modelo una vez, con sus tallas y colores, y cada combinación conserva su precio, stock y código. En caja se busca el modelo y se elige la talla y el color. Hipótesis: bajan los ajustes de stock que corrigen una talla confundida; se notaría en menos pares de ajustes de incremento y decremento sobre tallas del mismo modelo.

## Roles y superficies

| Rol | Necesidad | Superficie |
| --- | --- | --- |
| Administrador | Crear el modelo con sus combinaciones y cambiar precios de una vez | Laptop, a veces el celular |
| Cajero | Vender la talla correcta rápido, con lector de código o buscando por nombre; también edita el catálogo | Terminal de caja |
| Vendedor | Ver qué tallas quedan y venderlas | Terminal o celular |

## Alcance de la primera versión

- Productos con inventario que se venden por unidad («Producto con inventario», unidad «und»).
- Crear un producto con variantes, convertir uno existente y vincular productos ya registrados como variantes, sin perder su stock ni sus ventas.
- Catálogo con una fila por producto con variantes.
- Selector de variante solo en **Nueva venta**.
- Disponible para todas las empresas, como sección opcional de la ficha.
- Venta directa al escanear el código de una variante.

Orden de construcción: guardar un producto con variantes; verlo agrupado en el catálogo; elegir la variante al vender; vincular existentes, ocultar, separar y eliminar.

## Fuera de esta versión

| Diferido | Qué lo desbloquea |
| --- | --- |
| Variantes en productos por kilo, platos, packs y servicios | Cuando un negocio lo pida. Para platos y bebidas ya existen los modificadores |
| Selector de variante en Mesas, Para llevar y Delivery | Cuando un restaurante use variantes. Mientras tanto, cada variante aparece ahí como un producto con su nombre completo |
| Subir una imagen distinta por variante | Cuando la tienda web tome las fotos de Lorito |
| Quitar una opción ya guardada, o cambiar la combinación de una variante guardada | Cuando ocurra con frecuencia. Mientras tanto se separan las variantes y se arma de nuevo |
| Reportes sumados por modelo | Cuando un negocio lo pida; hoy cada variante aparece con su nombre completo |
| Precios por volumen, varios almacenes y etiquetas con QR, que sí tiene Yoyos | Cuando un negocio lo pida |
| **Riesgo real.** Dos ventas simultáneas del último par desde Nueva venta | Es una falla que ya existe y no depende de las variantes, pero con stock de una o dos unidades por talla es más probable. Conviene cerrarla antes de conectar la tienda web |

## Flujo

### Crear

1. En Productos, **Agregar** → «Producto con inventario». Se escribe nombre, categoría, descripción, precio, cantidad y código como siempre.
2. En la sección «Variantes», **Agregar opción**: «Color», con los valores «Rojo» y «Negro». Después «Talla», con «40», «41» y «42».
3. La ficha genera las seis combinaciones. «Rojo / 40» toma la cantidad y el código escritos; las demás copian los precios y empiezan con cantidad 0 y sin código.
4. Se corrige precio, cantidad y código en la tabla, o en bloque con **Aplicar a todas**. Se quitan las combinaciones que no se venden.
5. **Agregar producto**.

### Convertir un producto existente

1. Se abre «Adidas F50 Club rojo 40» con **Editar**, se corrige el nombre a «Adidas F50 Club» y se agrega «Color» y «Talla».
2. La ficha pregunta qué combinación es el producto actual: «Rojo / 40». Conserva su stock, código, precio y ventas.
3. En la fila «Rojo / 41», marcada «Nueva», **Usar un producto existente** permite buscar «Adidas F50 Club rojo 41». La fila toma su precio, stock y código.
4. **Guardar cambios**. Los productos vinculados dejan de aparecer sueltos.

### Vender

1. El cajero busca «F50». Aparece una fila: «Adidas F50 Club · 6 variantes · 14 und en stock · desde S/ 189.00».
2. La toca, elige «Rojo» y «42», ve «S/ 189.00 · 2 und en stock» y pulsa **Agregar · S/ 189.00**.
3. El carrito muestra «Adidas F50 Club - Rojo / 42». El cobro sigue igual que hoy.

Caminos alternos:

- **Con lector:** al escanear el código de «Rojo / 42», se agrega directo, sin abrir el selector.
- **Con modificadores:** el botón dice **Continuar** y después se abre el selector de modificadores de siempre.

## Pantallas

**Productos** (Dashboard → Productos; administrador y cajero):

- Un producto con variantes ocupa una fila: nombre, «6 variantes», categorías, stock total, precio «Desde S/ 189.00» (sin «Desde» si todas cuestan igual), precio de compra con la misma regla y «—» en Código.
- Si alguna variante está en cero, el stock muestra además «2 sin stock». Si todas lo están: «Sin stock».
- El contador del título, la paginación y el tamaño de página cuentan un producto con variantes como uno.
- La búsqueda encuentra el producto por su nombre, por un valor («rojo») o por el código de una variante.
- «Mostrar solo productos sin stock» incluye los que tienen al menos una variante en cero.
- Acciones: **Editar**, **Ocultar** o **Desocultar**, **Separar variantes** y **Eliminar**.
- Vacío, cargando, sin resultados y error: los textos actuales.

**Ficha de producto, sección «Variantes»** (panel lateral actual, después de «Precios»):

- Sin opciones: «Este producto no tiene tallas, colores ni otras variantes», con **Agregar opción**. La sección no aparece si la unidad es kg.
- Cada opción tiene nombre y valores, con flechas **Subir** y **Bajar** de 44 × 44 px. Enter en un valor agrega el siguiente y no guarda la ficha.
- Con opciones, los campos únicos de precio, cantidad y código se reemplazan por la tabla de variantes: combinación, precio de venta, precio de compra, cantidad y código. En el celular cada variante es una tarjeta con los mismos campos.
- **Aplicar a todas** copia un precio de venta o de compra a todas las filas. No existe para cantidad ni código.
- La cantidad se escribe solo en filas «Nueva». En las guardadas se ve y se corrige en Ajustes de stock, igual que hoy.
- Las combinaciones quitadas quedan en «3 combinaciones sin crear», con **Agregar**.
- Cada fila guardada tiene **Ocultar** o **Desocultar** y **Eliminar**.
- Una sola imagen, categoría, descripción, destino de preparación y lista de modificadores para todas.
- Cerrar con cambios en las variantes pregunta «¿Descartar los cambios?», con **Descartar** y **Seguir editando**.

**Selector de variante** (Nueva venta): hoja inferior en el celular y diálogo en escritorio, como el de modificadores.

- Cabecera con el nombre y la imagen. Un grupo de botones por opción, en el orden de la ficha.
- Un valor sin ninguna variante para lo ya elegido aparece deshabilitado; tocar un valor elegido lo libera. Si una opción tiene un solo valor, viene elegida.
- Con la combinación completa muestra precio y stock. Sin completar, el botón dice «Elige talla» y está deshabilitado.
- Una variante en cero muestra «Sin stock» y se puede tocar; como cualquier producto hoy, el carrito la quita de inmediato y avisa que no tiene stock.
- Si solo queda una variante visible, se agrega sin abrir el selector.
- Al cerrar se conservan la búsqueda y la lista, y el foco vuelve a la fila.

## Reglas

| Aspecto | Comportamiento |
| --- | --- |
| Límites | Hasta 3 opciones, 30 valores por opción y 100 variantes por producto; nombres de 1 a 30 caracteres. Son los de Yoyos: cubren ropa y calzado |
| Nombres de opciones y valores | No se repiten dentro del producto o de la opción, sin distinguir mayúsculas ni espacios de los bordes: «rojo» y «Rojo » son el mismo |
| Combinación | Cada variante tiene un valor de cada opción. Dos variantes no comparten combinación. No todas tienen que existir |
| Nombre completo | Nombre del producto, « - » y los valores separados por « / »: «Adidas F50 Club - Rojo / 42». Es el que sale en carrito, ticket, comprobante, ajustes de stock, packs, exportación y reportes |
| Orden | Las variantes siguen el orden de las opciones y de los valores escrito por el usuario; 40, 41 y 42 no se ordenan solos |
| Precio, precio de compra y código | Propios de cada variante. Precio de venta mayor que cero |
| Código | Opcional; letras, números y guion bajo, como hoy. No puede repetirse en otro producto o variante de la empresa, sin distinguir mayúsculas |
| Stock | Propio de cada variante. Guardar la ficha nunca cambia el stock de una variante guardada: si se vende una unidad mientras la ficha está abierta, la venta se respeta |
| Agregar un valor | Crea las combinaciones con ese valor; copian los precios de la primera variante parecida y empiezan en cero y sin código |
| Agregar una opción a un producto con variantes | Las variantes existentes reciben el valor que se elija y conservan stock, código y ventas; las demás combinaciones son nuevas |
| Renombrar | Renombrar el producto, una opción o un valor actualiza el nombre completo de sus variantes. Las ventas anteriores muestran el nombre nuevo al consultarlas, como ocurre hoy al renombrar un producto. Los comprobantes ya enviados a SUNAT no cambian |
| Datos comunes al vincular | La categoría, descripción, destino y modificadores de la ficha reemplazan los del producto vinculado. Antes de guardar se avisa: «Los productos vinculados tomarán la categoría, la descripción y los modificadores de esta ficha». Conservan su imagen, precio, stock y código |
| Imagen | Cambiarla en la ficha la cambia en todas las variantes. Si no se toca, cada una conserva la suya y el selector muestra la de la variante elegida |
| Qué se puede vincular | Un producto con inventario, por unidad, de la misma empresa y que no sea ya una variante |
| Ocultar una variante | Deja de ofrecerse en ventas. Conserva stock y código. No se puede si forma parte de un pack, como hoy |
| Ocultar el producto | Oculta todas sus variantes. **Desocultar** las muestra todas, también las que se habían ocultado una por una |
| Eliminar una variante | Solo si no tiene ventas, su stock es 0, no está en un pack y no es la única. Si no cumple, se ofrece ocultarla |
| Eliminar un valor guardado | Elimina todas sus variantes; cada una debe cumplir las condiciones anteriores |
| Eliminar el producto | Todas sus variantes deben cumplirlas, salvo la de ser la única |
| Separar variantes | Las variantes vuelven a ser productos sueltos con su nombre completo, stock, código y ventas. Es la salida si se agrupó mal |
| Packs y ajustes de stock | Eligen una variante concreta por su nombre completo |
| Modificadores de una integración | Los asigna la integración por producto, así que cada variante conserva los suyos y una variante nueva empieza sin ellos hasta la siguiente sincronización |

## Cuando algo falla

| Situación | Qué ve el usuario | Qué puede hacer |
| --- | --- | --- |
| Guardado correcto | «Producto guardado con 6 variantes» | Seguir |
| Falta un precio o es cero | La fila marcada: «Escribe un precio mayor que cero» | Corregir; no se guardó nada |
| Código repetido | La fila marcada: «Ya usas este código en Adidas F50 Club - Negro / 42» | Cambiarlo |
| Se superan los límites | «Serían 120 variantes; el máximo es 100» | Quitar valores |
| Otra persona guardó el producto mientras la ficha estaba abierta | «Este producto cambió mientras lo editabas. Recarga para ver la versión actual y vuelve a aplicar tus cambios» | **Recargar**; no se guardó nada |
| El producto que se vincula ya es variante de otro | La fila marcada: «Este producto ya es variante de Adidas F50 Pro» | Elegir otro |
| Una variante se vendió antes de eliminarla | «Rojo / 42 ya tiene ventas. Puedes ocultarla» | **Ocultar** |
| Se edita como producto suelto uno que ya es variante | «Este producto ahora es una variante de Adidas F50 Club. Recarga la lista» | Recargar |
| No hay conexión al guardar | «No se pudo guardar. Revisa tu conexión», con la ficha intacta | **Reintentar** |
| No llegó respuesta | «Puede que el producto se haya guardado. Revisa la lista antes de repetir». Repetir un alta que sí se completó responde «Este producto ya fue creado» y no lo duplica | Revisar la lista |
| La variante dejó de estar disponible antes de cobrar, o no hay stock | Lo mismo que hoy con cualquier producto | Corregir el carrito |

## Quién ve y hace qué

Los permisos de productos no cambian.

| Rol | Puede |
| --- | --- |
| Administrador | Todo; es el único que cambia el destino de preparación |
| Cajero | Crear, editar, ocultar, separar, eliminar y vender |
| Vendedor | Ver y vender |
| Mozo | Ver las variantes como productos en sus pantallas |
| Cocina y bar | Nada nuevo |

## Información que se guarda

- De la empresa: el producto con variantes, su nombre, sus opciones y valores en orden, y la combinación de cada variante.
- La venta guarda lo mismo que hoy: el producto vendido, que es la variante, con cantidad y precio.
- Nada cambia en los productos existentes mientras nadie los convierta. No se agrupan solos.

## Vocabulario

- Producto con variantes: el modelo que agrupa combinaciones. En pantalla, «producto».
- Opción: lo que diferencia las variantes («Talla»). No es la opción de un modificador.
- Valor: cada posibilidad de una opción («42»).
- Variante: una combinación con precio, stock y código propios («Rojo / 42»).
- Modificador: algo que se agrega al vender y no tiene stock («Extra queso»).

## Decisiones cerradas

| Decisión | Por qué |
| --- | --- |
| Cada variante sigue siendo un producto | Ventas, stock, packs, comprobantes e integraciones siguen funcionando sin cambios |
| Una variante no es un modificador | El modificador no tiene stock |
| El stock de una variante guardada solo cambia con ventas y ajustes | Mantiene la regla actual y no pisa ventas simultáneas |
| La variante se elige solo en Nueva venta | Es la pantalla de una tienda. Mesas, Para llevar y Delivery no cambian: cada variante aparece como un producto suelto |
| Se activa para todas las empresas | Quien no usa variantes solo ve una sección opcional en la ficha |
| Los productos existentes no se agrupan solos | Adivinar la talla por el nombre mezclaría productos distintos |

## Criterios de aceptación

1. Se crea «Adidas F50 Club» a S/ 189.00, cantidad 3 y código F50R40, con Color (Rojo, Negro) y Talla (40, 41, 42): hay seis variantes, «Rojo / 40» tiene 3 unidades y F50R40, y las otras cinco 0 y sin código.
2. En Productos, ese producto ocupa una fila con «6 variantes» y stock 3; el contador sube en uno.
3. Se convierte «Adidas F50 Club rojo 40», con 4 unidades y 11 ventas: la variante conserva las 4 unidades y las 11 ventas.
4. Se vincula «Adidas F50 Club rojo 41», con 2 unidades: deja de aparecer suelto y el total sube en 2.
5. El cajero busca «F50», elige «Rojo» y «42» y cobra: baja solo el stock de «Rojo / 42» y el comprobante dice «Adidas F50 Club - Rojo / 42».
6. El cajero escanea F50R40: se agrega «Rojo / 40» sin abrir el selector.
7. Con la ficha abierta se vende una unidad de «Rojo / 40» y luego se guarda un precio nuevo: el stock queda en 2, no en 3.
8. Dos personas editan el mismo producto: la segunda en guardar recibe el aviso de cambio y no pisa a la primera.
9. Se intenta eliminar «Rojo / 40», con ventas: no se elimina y se ofrece ocultarla.
10. Un código repetido en una fila impide guardar todo y marca esa fila.
11. Se separan las variantes: quedan seis productos sueltos con su stock y sus ventas.
12. Un negocio sin variantes ve Productos y Nueva venta igual que antes, salvo la sección «Variantes» en la ficha.

## Decidido salvo objeción

- El nombre completo se escribe «Adidas F50 Club - Rojo / 42».
- Una sola imagen para el producto en esta versión; los productos vinculados conservan la suya.
- El código de una variante no puede repetirse en la empresa.
- **Desocultar** el producto muestra todas sus variantes.
- Una variante sin stock se puede tocar, pero el carrito la quita y avisa, igual que hoy con cualquier producto.
