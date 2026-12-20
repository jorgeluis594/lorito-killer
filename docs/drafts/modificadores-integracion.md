# Modificadores genéricos y pedidos de integraciones en el ERP: definición de producto

**Estado:** definición lista para implementar. Fecha: 20/12/2026. La revisión r3 (producto y UX/UI) la aprobó sin bloqueos.

- Las respuestas del founder del 20/12/2026 están aplicadas y registradas en «Decisiones cerradas».
- La pregunta sobre cómo corregir un abono y las dos objeciones aceptadas las decidió la revisión; están en «Preguntas decididas por la revisión», con quién decidió y por qué.
- La memoria del repositorio no está inicializada, así que los hechos y decisiones de esta definición no se registraron en ella.

Esta definición cubre el comportamiento del ERP que el contrato aprobado deja abierto:

- el catálogo de modificadores;
- la sección «Modificadores» de la ficha de producto;
- el selector de modificadores al vender;
- cómo se ven las líneas con modificadores y descripción en cada superficie;
- el cobro con abonos de un pedido existente fuera de una sesión de mesa;
- qué pueden hacer los usuarios con lo que gestiona la integración.

El modelo, la identidad de la línea, la regla de precio y la API están cerrados en [`docs/modificadores.md`](../modificadores.md), [`docs/api-integraciones.md`](../api-integraciones.md) y [`docs/api-integraciones.openapi.yaml`](../api-integraciones.openapi.yaml) (PR #128) y aquí no se reabren. Complementa [`docs/cobro-de-mesas.md`](../cobro-de-mesas.md). La memoria del repositorio no está inicializada: lo que no está en un documento se verificó en la aplicación o se marca como supuesto.

El ERP no conoce el dominio de ningún cliente. Esta definición habla solo de productos, modificadores, opciones, costos e integraciones. Los ejemplos usan datos ficticios: un restaurante con «Hamburguesa clásica», «Limonada» y «Combo familiar», y una integración ficticia llamada «Tienda Web» que vende esos mismos productos.

## Problema y situación

Un viernes a las 9 pm el mozo toma dos hamburguesas «bien cocidas, con extra queso y ají» y lo escribe en la nota del plato. La nota no tiene costo. El cajero cobra 25.00 por hamburguesa aunque la carta dice que el extra queso cuesta 3.00, y la cocina lee «bien cosida xq» en la comanda.

Por otro lado, una aplicación externa del mismo negocio crea pedidos en el ERP por la API. Un cliente encarga combos para un evento por S/ 978.00, deja un adelanto de S/ 400.00 y vuelve diez días después a pagar el resto. Hoy ese pedido no aparece en ninguna pantalla: Mesas, Para llevar y Delivery listan sesiones, y Ventas lista pedidos pagados. El único cobro de un pedido existente es el de la mesa, que cobra la cuenta completa de una vez y reemplaza al vendedor por el cajero. El adelanto se anota en un cuaderno, no entra en el cierre de caja, y al final del día la caja tiene S/ 400.00 que el sistema no explica.

## Objetivo

El administrador define una vez los modificadores con su costo y los asigna a los productos. Cada línea vendida muestra lo elegido de la misma forma en el carrito, la comanda, el detalle del pedido, el ticket y el comprobante. El cajero encuentra los pedidos por cobrar, registra abonos en la caja abierta y emite el comprobante con el pago que salda el pedido, sin perder al vendedor ni al cliente. Cada turno de caja cuadra por sí solo.

Hipótesis: si funciona, los extras con costo dejan de escribirse en la nota y los cierres de caja dejan de tener diferencias por adelantos anotados aparte. Se notaría en dos cosas: aparecen líneas con modificadores en lugar de notas como «extra queso», y los abonos quedan registrados en el turno en que entró el dinero.

## Roles y superficies

| Rol | Necesidad | Superficie |
| --- | --- | --- |
| Administrador o cajero que configura la carta antes del servicio | Crear «Extra queso +3.00» o «Punto de cocción» con sus opciones y asignarlos a los platos | Laptop o terminal de caja: Configuraciones y ficha de producto |
| Mozo que toma el pedido de la mesa 4 desde el celular | Elegir el punto y los extras de un plato sin escribir | Celular o tablet en mano |
| Cajero en Nueva venta con cola en la caja | Agregar un producto con sus modificadores al carrito y cobrarlo | Terminal de caja |
| Cocina que lee la comanda con las manos ocupadas | Distinguir lo elegido de la nota libre | Comanda impresa |
| Cajero que recibe un adelanto o el saldo de un pedido de la integración | Encontrar el pedido, ver cuánto falta y cobrar lo que el cliente entrega | Terminal de caja con impresora |
| Cajero que cierra el turno | Que lo recibido en abonos y saldos cuadre con el efectivo y los medios de pago | Terminal de caja: Caja chica |
| Dueño que revisa el negocio desde su casa | Saber cuánto falta cobrar, cuánto entró en abonos y qué ya es venta | Celular o laptop: «Pedidos por cobrar», Ventas y Dashboard |

## Alcance de la primera versión

1. **Catálogo de modificadores** en Configuraciones: crear, editar y desactivar los modificadores del ERP, cada uno con costo propio o con opciones con costo, y con mínimo y máximo. Los gestionados por la integración se listan de solo lectura con su insignia.
2. **Sección «Modificadores» de la ficha de producto** (producto, pack y servicio): asignar, quitar y ordenar los modificadores del ERP. Las asignaciones gestionadas se ven bloqueadas.
3. **Selector de modificadores** al agregar un producto en Nueva venta, Mesas, Para llevar y Delivery, con la edición de una línea no enviada.
4. **Cómo se ven las líneas** con modificadores, descripción y nota en:
   - el carrito, el borrador de mesa, la ronda y la cuenta;
   - la pantalla de cobro y el detalle del pedido;
   - la comanda, la precuenta, el ticket, el PDF y el comprobante electrónico.
5. **Cobro de un pedido existente sin sesión de mesa:**
   - la pantalla nueva «Pedidos por cobrar»;
   - la pantalla de cobro con abonos y saldo en la caja abierta;
   - los estados «Pago parcial», «Pagado de más» y «Por emitir comprobante»;
   - la anulación de un abono mal registrado;
   - los abonos en el cierre de caja por medio de pago;
   - el comprobante con el pago que salda;
   - el vendedor y el cliente del pedido, que se conservan.
6. **Lo gestionado por la integración en el ERP:** qué se ve, qué se cobra, y qué no se edita ni se anula.

Quedan fuera de este corte, con su punto de encuentro definido:

- **El contrato de la API**, que está cerrado. Aquí solo se describe lo que el usuario del ERP ve de lo que la API escribe.
- **La cancelación de una sesión de mesa** (`docs/TODO-cancelar-sesion-mesa.md`), que es otra tarea. Los pedidos con sesión se siguen cobrando como hoy, con «siempre la cuenta completa».
- **El cobro en partes de una mesa** (división de cuenta), que es otra tarea. La pantalla de cobro de esta definición reutiliza la de la mesa, así que esa tarea solo tiene que agregar la opción de abonar en una mesa.

Orden de entrega:

1. Catálogo y ficha de producto.
2. Líneas con modificadores en todas las superficies de lectura: detalle, ticket, comprobante y comanda.
3. «Pedidos por cobrar», abonos, comprobante con el pago que salda y reporte del turno.
4. Selector en Nueva venta, Mesas, Para llevar y Delivery.

Los cortes 2 y 3 hacen falta antes de que la integración venda de verdad: sin ellos, un pedido de la API no se puede cobrar.

## Fuera de esta versión

| Qué | Hasta cuándo |
| --- | --- |
| Asignar un modificador a varios productos desde el catálogo | Hasta que un negocio necesite asignar el mismo modificador a más de 20 productos y lo pida. Mientras tanto, se asigna desde la ficha de cada producto |
| Modificadores que descuentan stock o tienen unidad | Decidido en el contrato: si hace falta, será un producto agregado a la línea |
| Reportes por modificador u opción («cuántos extra queso se vendieron») | Hasta que el dueño lo pida. El Dashboard sigue agrupando por producto |
| Pantalla de cocina con las líneas por preparar | No existe hoy. Cuando exista, mostrará los modificadores igual que la comanda |
| Que el administrador «tome control» de lo que gestionaba la integración cuando esta se retira | Hasta que se retire una integración. Mientras tanto, lo gestionado queda de solo lectura. **Riesgo real:** si la integración deja de existir, sus modificadores y sus pedidos pendientes no se pueden corregir desde el ERP. Conviene crear la tarea antes del retiro |
| Devolver lo pagado de más cuando una revisión deja el total por debajo de lo pagado, y emitir su comprobante | Otra tarea, por decisión del founder. **Riesgo real:** mientras no exista, un pedido «Pagado de más» no se puede cobrar ni facturar, y si el cajero devuelve el dinero en mano esa salida no queda en el cierre |
| Anular un pedido gestionado por la integración | Hasta que la API tenga una forma de anular, por decisión del founder. **Riesgo real:** un pedido abandonado queda en «Pedidos por cobrar» indefinidamente, y si tiene abonos, ese dinero no se puede devolver desde el ERP |
| Corregir un comprobante emitido con datos equivocados en un pedido gestionado | Va con la anulación de pedidos gestionados. **Riesgo real:** hoy anular es la única vía a la nota de crédito o la baja en SUNAT. Un comprobante de un pedido gestionado con el RUC o el tipo equivocado (boleta en lugar de factura) no se puede corregir desde el ERP. Para llevar y Delivery ya tienen la misma limitación |
| Devolver abonos | Otra tarea, por decisión del founder |
| Corregir un abono mal registrado cuya caja ya se cerró | La tarea de devoluciones y ajustes de pagos, que es el punto de encuentro: agregará un ajuste en la caja abierta ligado al abono, sin reabrir el turno cerrado. **Riesgo real:** se dispara cuando el error se descubre después del cierre, lo más probable porque el abono no imprime constancia. Si se registró menos de lo recibido (S/ 115.00 por S/ 150.00), el saldo queda S/ 35.00 por encima: cobrarlo hace pagar dos veces al cliente, y no cobrarlo deja el pedido en «Pago parcial» sin poder emitir el comprobante. Si se registró más de lo recibido, el negocio pierde la diferencia sin ligarla al pedido. Mientras tanto, el cajero no cobra el saldo en disputa y avisa al administrador; el detalle del abono muestra el aviso de «Caja cerrada». El cierre de ese turno ya mostró la diferencia de caja y queda como referencia |
| Boleta de más de S/ 700.00 sin identificar al comprador | Hoy la pantalla de cobro de la mesa no lo exige y esta definición mantiene ese comportamiento. **Riesgo conocido:** los pedidos de la integración (eventos, encargos) superan ese monto con más frecuencia. Si el proveedor de facturación rechaza la boleta, el pago que salda no se registra y el cajero ve el motivo con lo escrito intacto, como en «Cuando algo falla». La regla, si hace falta, es una tarea aparte para todas las pantallas de cobro |
| Constancia o recibo impreso del abono | No se imprime nada, por decisión del founder. Se reconsidera si los clientes lo piden |
| Cobrar abonos de una mesa, Para llevar o Delivery | Lo trae la tarea de división de cuenta, sobre la misma pantalla de cobro |
| Nombre del producto copiado en el comprobante (hoy se lee vivo) | Riesgo ya registrado en `docs/modificadores.md` §10. Es otra tarea |
| Abonos sin comprobante | Decidido por el founder y por el contrato. **Riesgo tributario por confirmar:** en Perú suele exigirse un comprobante al recibir un anticipo. Debe confirmarlo el contador antes de que la integración cobre adelantos de verdad. Si lo exige, el comprobante del anticipo es una tarea nueva y esta definición no cambia |

## Flujo

### Configurar un modificador y asignarlo

1. El administrador entra a Configuraciones → «Modificadores» y pulsa **Nuevo modificador**.
2. Escribe «Extra queso», deja seleccionado «Costo único», escribe 3.00 en «Costo», elige «Opcional» y pulsa **Crear modificador**.
3. Abre la ficha de «Hamburguesa clásica» en Productos y va a la sección «Modificadores». Pulsa **Agregar modificador**, marca «Punto de cocción» y «Extra queso», y pulsa **Agregar 2**. Los ordena con las flechas y pulsa **Guardar producto**.

### Vender con modificadores

1. El mozo toca «Hamburguesa clásica» en la mesa 4. El producto tiene modificadores para elegir, así que se abre el selector.
2. Elige «Bien cocido» en «Punto de cocción» (obligatorio), marca «Extra queso» y «Ají» en «Salsas», sube la cantidad a 2 y pulsa **Agregar 2 · S/ 59.00**.
3. La línea aparece en el borrador con sus modificadores. **Enviar a cocina** envía la ronda como hoy. La comanda sale con los modificadores en sublíneas y la nota como «Obs:».
4. Si toca otra vez el producto y elige «Jugoso» sin extras, se crea otra línea. Si elige lo mismo en otro orden, se suma a la existente, salvo en los platos (`DISH`), que nunca se fusionan. Si la línea que se suma trae una nota distinta, el selector lo avisa antes de agregar (ver «Notas al sumar líneas»).

### Cobrar un pedido por abonos

1. El cajero abre «Pedidos por cobrar», busca «Rosa Quispe» y pulsa **Cobrar** en el pedido «web-1001»: Total S/ 978.00, Pagado S/ 0.00, Saldo S/ 978.00.
2. La pantalla de cobro carga el saldo en «Monto a cobrar». El cajero lo cambia a 400.00, elige «Efectivo», escribe 400.00 en «Efectivo recibido» y pulsa **Registrar abono · S/ 400.00**.
3. El abono queda en la caja abierta y el pedido pasa a «Pago parcial» con Saldo S/ 578.00. No se imprime nada ni se emite comprobante.
4. Diez días después, con otra caja abierta, el cajero pulsa **Cobrar** en el mismo pedido. El monto es el saldo, S/ 578.00. Como cubre el saldo, la sección «Comprobante» se activa con el cliente del pedido precargado. Elige «Yape / Plin», escribe el código de operación, elige «Boleta» y pulsa **Confirmar pago · S/ 578.00**.
5. El pago queda en la caja abierta ese día, se emite la boleta por S/ 978.00 y el pedido pasa a «Pagado». La pantalla «Pago confirmado» ofrece **Volver a Pedidos por cobrar** como acción principal e **Imprimir Comprobante** como secundaria.

Caminos alternativos:

- **No hay caja abierta:** la pantalla muestra «Abre la caja para cobrar», con un enlace a Caja chica, y la acción de cobro queda deshabilitada.
- **La integración cambió el total mientras el cajero cobraba:** el pago no se registra. Ver «Cuando algo falla».
- **Otro cajero cobró antes:** aparece «El saldo cambió a S/ 178.00. Revisa y vuelve a cobrar», o «Este pedido ya está pagado» con un enlace a su comprobante.
- **Falta stock al saldar:** el pago que salda no se registra y se indica cómo ajustar el stock. Ver «Reglas → Stock».
- **Sin respuesta:** aparece «No sabemos si el pago se registró. Consulta antes de volver a cobrar», con **Consultar estado del pago**. El cobro de ese pedido queda bloqueado hasta consultarlo.
- **Abono mal digitado:** se registraron S/ 150.00 y entraron S/ 115.00. El cajero abre el detalle, pulsa **Anular abono** en ese abono, escribe el motivo y registra uno nuevo de S/ 115.00.
- **Revisión que baja el total por debajo de lo pagado:** el pedido queda «Pagado de más: S/ 50.00». No se puede cobrar ni emitir comprobante; la devolución queda para otra tarea.
- **Revisión que deja el total igual a lo pagado, o pedido creado con total S/ 0.00:** el pedido queda «Por emitir comprobante» y se cierra con **Emitir comprobante**, sin registrar un pago.

## Pantallas

### Catálogo de modificadores

- Está en Configuración → «Modificadores»: la entrada del menú de usuario se llama «Configuración» y la página se titula «Configuraciones», como hoy. Lo ven quienes pueden crear y editar productos: administrador y cajero. Las demás opciones de Configuraciones no cambian.
- En la cabecera: el título «Modificadores», el texto auxiliar «Opciones y extras que se eligen al vender un producto» y la acción principal **Nuevo modificador**.
- Hay búsqueda por nombre y un filtro «Activos» (por defecto), «Inactivos» o «Todos». El filtro «Origen» («Todos», «Del ERP» o «De la integración») aparece solo si existe al menos un modificador gestionado.
- Es una lista apilada en todos los anchos, porque el área de Configuraciones tiene un ancho máximo de 672 px. Cada fila muestra:
  - el nombre, en negrita;
  - el costo o las opciones: «S/ 3.00» o «3 opciones: S/ 0.00 a S/ 1.50»;
  - la elección: «Opcional», «Siempre incluido», «Obligatorio · elige 1», «Opcional · hasta 2» u «Opcional · sin límite»;
  - cuántos productos lo tienen: «En 4 productos»;
  - el estado: «Activo» o «Inactivo», con texto.
- Se muestran 20 filas y luego **Cargar más** (valor inicial, ajustable). El orden es alfabético; el orden de venta se define en cada producto.
- Cada modificador gestionado lleva la insignia «Gestionado por Tienda Web», con el nombre configurado de la integración. Si no hay nombre configurado, la insignia dice «Lo administra una integración externa». Esos textos los fija el contrato (`docs/modificadores.md` §3 y §8). La insignia lleva texto e ícono de candado, así que no depende solo del color.
- Los importes llevan el signo en el monto, nunca en el nombre: «+ S/ 3.00», «− S/ 2.00», «S/ 0.00». La misma notación vale en todas las pantallas.
- Estados de la pantalla:
  - Sin modificadores: «Aún no hay modificadores. Crea el primero para ofrecer extras u opciones al vender», con **Nuevo modificador**.
  - Cargando: filas de espera con la cabecera visible.
  - Sin resultados para la búsqueda o el filtro: «No hay modificadores que coincidan con «queso»», con **Limpiar filtros**.
  - Error al cargar: «No se pudo cargar el catálogo de modificadores», con **Reintentar**. Nunca se muestra como una lista vacía.
- Al volver desde el panel se conservan la búsqueda, el filtro y las filas cargadas.

### Panel de modificador (crear y editar)

- Es un panel lateral derecho (`Sheet`) con la composición de la ficha de producto (`docs/design/product-drawer.md`): cabecera y pie fijos, cuerpo desplazable. Se abre con **Nuevo modificador** o al tocar una fila.
- Campos:
  - **«Nombre»**: obligatorio, máximo 100 caracteres (el mismo límite que la API). Es único entre los modificadores activos del ERP, para que dos «Salsas» no se confundan en la ficha.
  - **«Tipo»**: dos opciones excluyentes. «Costo único»: el modificador se elige o no, como «Extra queso». «Con opciones»: se elige entre opciones, como «Punto de cocción».
  - **Con «Costo único»**:
    - «Costo · S/»: admite cero y negativos, con dos decimales.
    - «Elección»: «Opcional» o «Siempre incluido». «Siempre incluido» significa que toda venta del producto lo lleva y suma su costo.
    - El resumen del catálogo muestra «Opcional» o «Siempre incluido».
  - **Con «Con opciones»**:
    - Una lista de opciones, cada una con «Nombre» (máximo 100) y «Costo · S/», flechas para ordenarlas y **Desactivar opción**. **Agregar opción** añade una fila. Hacen falta al menos dos opciones activas.
    - Debajo van «Mínimo» (0 = opcional) y «Máximo» (vacío = sin límite), con el resumen en texto: «Obligatorio · elige 1», «Opcional · hasta 2».
  - **«Activo»**: un interruptor. Desactivar el modificador lo saca del selector y del buscador de la ficha de producto. Sus asignaciones se conservan y vuelven a valer si se reactiva.
- La acción principal es **Crear modificador** o **Guardar cambios**. **Cancelar** cierra el panel; si hay cambios, pregunta «¿Descartar los cambios?», con **Descartar cambios** y **Seguir editando**.
- No hay borrado:
  - Una opción desactivada queda en la lista con la etiqueta «Inactiva» y **Reactivar**, y sigue en las ventas pasadas.
  - Pasar de «Costo único» a «Con opciones», o al revés, desactiva lo anterior sin borrarlo. Antes de guardar, el panel avisa «Las ventas anteriores conservan lo que se eligió».
- Errores junto al campo:
  - «Escribe un nombre»
  - «Ya hay un modificador con ese nombre»
- En la ficha, un producto no puede tener dos modificadores con el mismo nombre, aunque uno sea gestionado: al agregar «Salsas» del ERP a un producto que ya tiene «Salsas» de la integración, el buscador lo marca con «Este producto ya tiene un modificador llamado «Salsas». Cambia el nombre de uno de los dos» y no lo agrega.
  - «El costo debe tener como máximo dos decimales»
  - «Agrega al menos dos opciones»
  - «Ya hay una opción con ese nombre»
  - «El mínimo no puede ser mayor que el máximo»
  - «El máximo no puede superar las 3 opciones activas»
  - «El mínimo (2) no puede superar las opciones activas (1). Baja el mínimo o reactiva una opción»: aparece al desactivar una opción, así un producto no puede quedar imposible de vender.
- Un modificador gestionado abre el mismo panel en modo lectura: campos deshabilitados, sin acciones de guardar ni desactivar, y el aviso «Este modificador lo administra Tienda Web. Los cambios se hacen en esa aplicación». Sin nombre configurado, el aviso dice «Este modificador lo administra una integración externa. Los cambios se hacen en esa aplicación». El pie solo ofrece **Cerrar**.

### Ficha de producto, sección «Modificadores»

- Se agrega a las tres variantes del panel de producto (producto, pack y servicio), después de los datos generales y antes de las imágenes, con un encabezado de sección de 16 px.
- Muestra los modificadores asignados en el orden en que se ofrecen al vender. Cada fila tiene:
  - el nombre;
  - el resumen de costo: «+ S/ 3.00» u «Opciones: Jugoso, Término medio, Bien cocido»;
  - el resumen de elección: «Obligatorio · elige 1»;
  - las flechas **Subir** y **Bajar**, de 44 × 44 px y con nombre accesible;
  - **Quitar**.
- **Agregar modificador** abre un buscador de los modificadores activos del ERP que el producto todavía no tiene. Se pueden marcar varios y se confirma con **Agregar 2**. Si no queda ninguno disponible: «No hay modificadores disponibles. Créalos en Configuración → Modificadores», con un enlace.
- Las asignaciones gestionadas por la integración aparecen primero, en el orden que manda la integración, con la insignia y un candado, y sin flechas ni **Quitar**. Las del ERP van después y se ordenan entre ellas.
- Una asignación a un modificador inactivo se muestra con la etiqueta «Inactivo» y el texto «No se ofrece al vender mientras esté inactivo».
- Sin asignaciones: «Este producto se vende sin modificadores», con **Agregar modificador**.
- Los cambios se guardan con **Guardar producto**, junto con el resto de la ficha. Cerrar con cambios pide la confirmación de descarte que el panel ya tiene.
- Si los costos negativos que el producto puede recibir dejan su precio por debajo de cero, aparece un aviso que no impide guardar: «Con estos modificadores el precio podría quedar negativo y esa venta se rechazará». Por ejemplo, un precio de S/ 5.00 con «Sin papas» a «− S/ 8.00». La regla se aplica al vender.

### Selector de modificadores (Nueva venta, Mesas, Para llevar y Delivery)

- **Cuándo se abre:** al tocar un producto que tiene al menos un modificador activo para elegir.
  - Si todos sus modificadores activos son «Siempre incluido», el producto se agrega directamente con ellos, sin abrir el selector.
  - Sin modificadores, el producto se agrega como hoy.
- **Formato:** en el celular es una hoja inferior; en escritorio, un diálogo. La cabecera muestra el nombre del producto y su precio base: «Hamburguesa clásica · S/ 25.00».
- **Si las opciones no se pueden mostrar:** mientras cargan, filas de espera con la cabecera visible y «Cargando opciones…». Si fallan o no hay conexión: «No se pudieron cargar las opciones de Hamburguesa clásica», con **Reintentar** y **Cancelar**. El producto nunca se agrega sin sus modificadores obligatorios.
- **Productos por peso (kg):** el contador de cantidad del producto se reemplaza por el mismo campo de kilos que hoy usa Nueva venta. El costo de los modificadores se suma al precio por kilo, como cualquier precio unitario, y el selector lo muestra así: «+ S/ 4.00 / kg». 0.500 kg de un producto de S/ 40.00 el kilo con ese extra cuesta S/ 22.00. Cuando un producto por peso solo tiene «Siempre incluido», se agrega directo y pide los kilos como hoy.
- **Grupos:** uno por modificador, en el orden de la ficha. El título del grupo lleva el resumen de elección («Obligatorio · elige 1»).
  - Un modificador con máximo 1 se elige con botones de radio. Si además es opcional (mínimo 0), la primera opción es «Ninguna» y viene marcada, así lo elegido por error se puede quitar.
  - Un modificador con máximo mayor que 1 o sin límite se elige con casillas.
  - Un modificador de «Costo único» es una casilla.
  - Una casilla marcada muestra un contador de cantidad (− 1 +), con un máximo de 10 por opción (valor inicial, ajustable).
  - Cada opción muestra su costo si es distinto de cero: «+ S/ 1.50», «− S/ 2.00».
  - Los «Siempre incluido» aparecen marcados y deshabilitados.
  - Cada fila de opción y cada botón de los contadores mide al menos 44 px de alto.
- **Nota:** «Nota para cocina o barra» (opcional, máximo 200 caracteres, el mismo nombre que ya usa el borrador de mesa) y el contador de cantidad del producto. En Nueva venta no hay campo de nota, porque esa venta no genera comanda.
- **Pie fijo:** siempre visible aunque el cuerpo se desplace. Lleva la acción principal **Agregar 2 · S/ 59.00**, con el total calculado según lo elegido; con cantidad 1, **Agregar · S/ 29.50**.
  - Si falta un obligatorio, al pulsar se marca el grupo con «Elige 1 opción», el foco pasa al grupo y el error se anuncia a los lectores de pantalla.
  - Al llegar al máximo, las casillas restantes se deshabilitan con «Máximo 2».
- **Editar una línea no enviada:** las líneas de productos con modificadores llevan en el carrito y en el borrador de la mesa un botón **Editar opciones** (ícono de lápiz, 44 × 44 px). Abre el selector con lo elegido y el botón principal pasa a **Actualizar línea**. El botón **+** de una línea suma una unidad de esa misma línea sin abrir el selector. En el borrador de la mesa, el campo de nota que ya tiene la línea se mantiene y es la misma nota que la del selector.
- Una línea ya enviada a cocina no se edita. Se anula con su motivo, como hoy.

### Notas al sumar líneas

Las líneas se suman cuando coinciden el producto y lo elegido (contrato cerrado), y la nota no forma parte de esa identidad. Los platos (`DISH`), que son la mayoría en un restaurante, nunca se suman. Para el resto, ninguna nota de una línea no enviada se pierde sin aviso:

- Si la línea que se agrega o se actualiza se sumaría a una existente y las dos tienen notas distintas, el selector lo avisa encima del botón: «Se sumará a la línea igual que ya tiene la nota «bien helada». La nota quedará: «bien helada · sin hielo»». La nota resultante une las dos con « · ».
- Si la nota unida pasa de 200 caracteres, **Agregar** queda deshabilitado con «La nota unida supera 200 caracteres. Acórtala». Lo escrito se conserva.
- Si solo una de las dos tiene nota, la línea sumada conserva esa nota, sin aviso.
- En el borrador de la mesa, al sumar desde la grilla con **+**, la nota de la línea existente no cambia.
- El aviso solo aparece entre líneas no enviadas, y nunca promete «La nota quedará: …» sobre una línea ya enviada.
- **Entre rondas:** si una ronda posterior envía una línea igual a otra ya enviada, el pedido las suma (contrato cerrado). La comanda de cada ronda imprime su propia nota, así que cocina la ve. La cuenta, la precuenta y el detalle del pedido muestran la nota de la línea enviada primero, porque el contrato descarta la segunda en ese caso.

### Líneas con modificadores en cada superficie

| Superficie | Cómo se ve la línea |
| --- | --- |
| Carrito de Nueva venta, borrador de mesa, ronda enviada y cuenta de la mesa | Nombre del producto y precio unitario final. Debajo, en texto auxiliar, una sublínea por modificador precedida de «·»: «· Punto de cocción: Bien cocido», «· Extra queso», «· Extra queso ×2», «· Salsas: Mayonesa, Ají». El costo va a la derecha de la sublínea solo si la línea toma su precio del catálogo y el costo es distinto de cero («+ S/ 3.00», «− S/ 2.00»). Después va la nota como «Obs: sin cebolla». La insignia de cantidad de un producto en la grilla suma todas sus líneas |
| Pantalla de cobro y detalle del pedido | Igual que el carrito. Si la línea tiene descripción, va justo debajo del nombre, con el texto normal: «Evento del sábado · Entrega 15:00». En el detalle, la nota se muestra como «Obs:» porque es una vista interna |
| Comanda impresa | Cantidad y producto. Debajo, una sublínea por modificador precedida de «·», con la cantidad siempre visible cuando es mayor que 1: «· Punto de cocción: Bien cocido», «· Extra queso ×2», «· Sin papas». Después, la nota como «Obs:». Nunca lleva signos, costos ni la descripción. Los pedidos de la integración no pasan por cocina |
| Precuenta | Igual que el ticket |
| Ticket térmico y PDF | Nombre del producto y, si la hay, la descripción. Debajo, sublíneas indentadas precedidas de «·», con el costo a la derecha solo si la línea toma su precio del catálogo y el costo es distinto de cero: «· Extra queso   + S/ 3.00», «· Sin papas   − S/ 2.00», «· Extra queso ×2   + S/ 6.00». La nota no sale |
| Comprobante electrónico | Un solo ítem por línea, con el texto «Hamburguesa clásica · Punto de cocción: Bien cocido · Extra queso · Salsas: Ají», la cantidad y el precio unitario final. Los modificadores no generan ítems propios. Si el texto supera el límite que fije la arquitectura (el más seguro conocido del proveedor de facturación, por confirmar con él), se acorta al final con «…» solo en el comprobante electrónico. El ticket y el detalle del pedido muestran el texto completo |

Las sublíneas siguen el orden de los modificadores en la ficha del producto y, dentro de cada uno, el orden de sus opciones. Una línea cuyo precio fijó la integración usa la misma notación, pero no muestra costos de modificadores en ninguna superficie, porque no suman al precio.

### Pedidos por cobrar

**Qué entra.** Un pedido está «por cobrar» si cumple todas estas condiciones:

- lo creó la integración (tiene referencia externa);
- no está anulado ni completado;
- no tiene sesión de mesa;
- no tiene comprobante emitido;
- su estado de pago es «Pendiente», «Pago parcial», «Pagado de más» o «Por emitir comprobante».

Hoy la integración es la única que crea pedidos sin sesión para cobrarlos después. Así quedan fuera todos los pedidos que ya existen al desplegar: los históricos completados cuyo estado de pago quedó «Pendiente» sin pagos, los anulados, los de Nueva venta y los de sesiones. Ninguna empresa ve ventas viejas como deudas, y nada que ya se cobró se puede volver a cobrar. Si el ERP llega a crear pedidos para cobrar después, se sumarán a esta pantalla con su propia regla.

**Menú.**

- La entrada «Pedidos por cobrar» va en el menú principal, después de «Ventas», para quienes pueden cobrar: administrador, cajero y vendedor.
- Se muestra solo si la empresa es la empresa configurada de la integración o si tiene al menos un pedido por cobrar. Los demás negocios no ven una entrada vacía.

**Resumen arriba de la lista.** Responde al dueño cuánto falta cobrar y cuánto entró que todavía no es venta, sin sumar filas. Solo cuentan abonos no anulados.

- «Saldo por cobrar S/ 3,450.00 · 7 pedidos»: suma el saldo de los pedidos «Pendiente» y «Pago parcial», y los cuenta. Los «Pagado de más» y los «Por emitir comprobante» no suman ni cuentan, así que un saldo negativo nunca baja la cifra.
- «Abonos recibidos sin saldar S/ 1,200.00»: suma lo pagado en los pedidos «Pago parcial» y «Por emitir comprobante». Es dinero que se volverá venta al saldarse o al emitir.
- «Pagado de más S/ 50.00 · 1 pedido»: aparece solo si hay alguno, aparte, con el texto auxiliar «Dinero recibido de más; no se volverá venta hasta resolverse». Así el dueño no lo lee como venta futura.

**Lista.**

- En escritorio, columnas:
  - «Pedido»: la referencia completa, por ejemplo «web-1001», nunca truncada;
  - «Cliente»: «Sin cliente» si falta;
  - «Vendedor»: «Sin vendedor asignado» si falta, el mismo texto del reporte de vendedores;
  - «Creado»: fecha en America/Lima;
  - «Total», «Pagado» y «Saldo»: cifras tabulares alineadas a la derecha. En un pedido «Por emitir comprobante» el saldo es «S/ 0.00»; en un «Pagado de más» es «—», porque el monto ya va en su estado;
  - «Estado»: con texto e ícono.
- Los estados posibles son «Pendiente», «Pago parcial», «Pagado de más: S/ 50.00» y «Por emitir comprobante». Las filas no llevan la insignia de la integración, porque todos los pedidos de la lista son gestionados. La insignia se muestra en el detalle.
- La referencia («web-1001») es un enlace al detalle con nombre accesible. Tocar el resto de la fila también abre el detalle, como atajo.
- En el celular, cada pedido es una tarjeta con referencia, cliente, saldo, estado y acción.
- La búsqueda acepta cliente (nombre o documento) o referencia del pedido.
- El filtro ofrece «Todos», «Pendiente», «Pago parcial», «Pagado de más» y «Por emitir comprobante».
- Los más antiguos van primero, porque son los que más tiempo llevan esperando.
- Se muestran 20 por página, con paginación en escritorio y **Cargar más** en el celular (valor inicial, ajustable).

**Acción de cada fila.**

- «Pendiente» y «Pago parcial»: **Cobrar**, que abre la pantalla de cobro con el monto editable.
- «Por emitir comprobante»: **Emitir comprobante**, que abre la misma pantalla en modo emisión.
- «Pagado de más»: sin acción de cobro. La fila muestra la línea corta «No cobrar · avisa al administrador». El texto completo va en el detalle: «La revisión dejó el total por debajo de lo pagado. No entregues dinero desde la caja: la devolución todavía no se registra en el ERP. Avisa al administrador».
- Tocar el resto de la fila abre el detalle del pedido.

**Estados de la pantalla.**

- Cargando: filas de espera, con el resumen y la cabecera visibles.
- Sin pedidos: «No hay pedidos por cobrar. Aquí aparecen los pedidos de Tienda Web pendientes de pago o de comprobante». Sin nombre configurado: «… los pedidos de la integración externa pendientes de pago o de comprobante».
- Sin resultados: «No hay pedidos por cobrar que coincidan con «Quispe»», con **Limpiar búsqueda**.
- Error al cargar: «No se pudieron cargar los pedidos por cobrar», con **Reintentar**. Nunca se muestra como una lista vacía.

Al volver del detalle o del cobro se conservan la búsqueda, el filtro y la posición, y la lista y el resumen se recargan. Mientras la pantalla está abierta no cambia sola: bajo el resumen se lee «Actualizado a las 10:40», con **Actualizar**. Cobrar o emitir siempre usa los datos del momento, así que una lista desactualizada nunca cobra un saldo viejo.

### Detalle de un pedido por cobrar

- **Cabecera:**
  - Para un pedido sin comprobante, el identificador es la referencia completa: «Pedido web-1001».
  - Para un pedido con comprobante, es el tipo y la serie y número, como hoy.
  - El texto «documento no encontrado» desaparece en todos los casos. Si un pedido sin comprobante no tiene referencia, se identifica por su fecha de creación: «Pedido del 10/12/2026 10:40».
- **Junto al identificador:** el estado de pago con texto e ícono. Si el pedido es gestionado, la insignia de la integración y «Actualizado por Tienda Web el 12/12/2026 10:40» cuando una revisión cambió sus líneas.
- **Fechas:** «Creado» (10/12/2026) y, cuando está pagado, «Fecha de venta», que es la del pago que salda o de la emisión (20/12/2026). En Ventas, la fila de este pedido muestra la fecha de venta. Las ventas que no pasaron por «Pedidos por cobrar» muestran su fecha como hoy.
- **Bloque «Pagos»:** reemplaza a la tabla actual «Método de pago / Monto».
  - Cada pago muestra fecha y hora, medio, monto y quién lo cobró. Debajo van «Total S/ 978.00», «Pagado S/ 400.00» y «Saldo S/ 578.00».
  - Un abono anulado sigue en la lista con la etiqueta de texto «Anulado» y la línea «Anulado por Ana Torres el 12/12/2026 10:40 · Motivo: monto mal digitado». Su monto se muestra atenuado y no suma a «Pagado».
  - Lo ven solo los roles que pueden ver pagos: administrador, cajero y vendedor. Mozo, cocina y barra no ven pagos, saldos ni la acción **Cobrar** aunque abran el enlace.
- **Acción principal según el estado:**
  - «Pendiente» y «Pago parcial»: **Cobrar**.
  - «Por emitir comprobante»: **Emitir comprobante**.
  - «Pagado de más»: el texto completo del aviso en lugar de una acción.
- **Anular abono:** cada abono vigente lleva **Anular abono** si quien mira es administrador o cajero, el pedido no está pagado y la caja de ese abono sigue abierta.
- **Abono de una caja ya cerrada:** no lleva **Anular abono**. Debajo del monto se lee «Caja cerrada: no se puede anular» y el enlace **¿El monto está mal?**, que abre el aviso: «La caja de este abono ya se cerró y no se puede corregir desde el ERP. Antes de cobrar el saldo, confirma con el cliente cuánto pagó. Si el monto está mal, no cobres el saldo y avisa al administrador». Lo ven administrador, cajero y vendedor.
- **Lo que no se ofrece:** un pedido gestionado nunca muestra **Anular venta** ni controles para editar líneas, cantidades, precios o descuentos. El texto auxiliar dice «Las líneas de este pedido las administra Tienda Web».
- **Volver:** la flecha lleva a la pantalla de origen y conserva su búsqueda y posición:
  - desde «Pedidos por cobrar»: «Volver a Pedidos por cobrar»;
  - desde Caja chica (el reporte del turno, su sección «Abonos de pedidos por cobrar» o el aviso del cierre): «Volver a Caja chica»;
  - desde Ventas (solo el administrador la abre): «Volver a Ventas».
- **Enlace directo, sin origen conocido:** la flecha lleva a un destino que el rol puede abrir.
  - Si el pedido está por cobrar y el rol puede cobrar (administrador, cajero, vendedor): «Volver a Pedidos por cobrar».
  - Si no: el administrador va a «Volver a Ventas»; el cajero y el vendedor, a «Volver a Caja chica»; el mozo, a «Volver a Mesas».
  - Cocina y barra no tienen permiso para ver pedidos: al abrir el enlace de cualquier pedido ven «No encontramos este pedido» con «Volver a Mesas», la misma respuesta que un pedido inexistente.
  - Si la empresa no tiene la función de restaurante y el rol no tiene ninguno de esos destinos: «Ir al inicio».
- **Pedido inexistente o de otra empresa:** «No encontramos este pedido», con el mismo botón que la flecha según el rol («Volver a Pedidos por cobrar», «Volver a Ventas», «Volver a Caja chica», «Volver a Mesas» o «Ir al inicio»). La respuesta es la misma en los dos casos y reemplaza al texto actual «No se encontro el pedido».

### Anular abono

- Abre un diálogo con el título «¿Anular el abono de S/ 150.00?» y el texto «El abono sale de los totales del turno y el saldo vuelve a S/ 728.00. No registra una devolución: úsalo solo para corregir un abono mal registrado».
- Tiene un campo «Motivo», obligatorio, de al menos 10 caracteres. Si no llega: «Escribe el motivo (al menos 10 caracteres)».
- Los botones son **Anular abono** y **Conservar abono**.
- En un pedido «Pagado de más» funciona igual, pero sirve solo para corregir un error de digitación, no para devolver dinero, porque el dinero sigue en la caja. El texto del diálogo es: «El abono sale de los totales del turno y lo pagado baja a S/ 250.00. No registra una devolución ni saca dinero de la caja: úsalo solo para corregir un abono mal digitado».

### Cobro de un pedido sin sesión

Reutiliza la pantalla de cobro de la mesa, con los mismos medios (efectivo, tarjeta, Yape / Plin y combinado) y las mismas reglas de [`cobro-de-mesas.md`](../cobro-de-mesas.md). Las reglas se aplican al monto que se cobra en lugar del total de la cuenta. No ofrece «Cobro en caja» (la solicitud desde la mesa). Cada importe visible queda definido así:

| Lugar | Abono (monto menor que el saldo) | Pago que salda |
| --- | --- | --- |
| Cabecera: título y subtítulo | «Pedido web-1001» · «Cobro del pedido» | Igual. Tras el pago: «Pedido pagado» |
| Flecha de volver | Vuelve al origen: «Volver a Pedidos por cobrar» si se entró con **Cobrar** desde la lista, «Volver al pedido» si se entró desde el detalle. Tras el resultado: «Volver a Pedidos por cobrar» | Igual |
| Bloque de revisión: título y etiqueta a la derecha | «Revisar pedido» · «Saldo pendiente» (en lugar de «Cuenta completa») | Igual |
| Líneas | Como en el detalle del pedido: descripción, modificadores y cantidades | Igual |
| Resumen bajo las líneas | «Total del pedido S/ 978.00», «Pagado S/ 400.00» y, en grande, «Saldo S/ 578.00» (en lugar de «Total a cobrar») | Igual |
| Título del formulario | «Pago» (en lugar de «Comprobante y pago») | Igual |
| «Monto a cobrar · S/» | Primer campo del formulario, precargado con el saldo, valor 400.00 | 578.00 |
| Medio de pago | Debajo del monto. Efectivo: «Efectivo recibido» cubre el monto a cobrar y el vuelto se calcula sobre ese monto. Combinado: los medios suman el monto a cobrar y «Por asignar» queda en S/ 0.00 | Igual |
| Sección «Comprobante» | Último bloque del formulario, contraído y con la altura de una fila: «Comprobante: se emite con el pago que salda el pedido» | Se despliega hacia abajo con el tipo (nota de venta, boleta o factura) y los datos del cliente del pedido precargados |
| Vendedor | «Vendedor: Ana Torres» o «Sin vendedor asignado», sin cambio al cobrar | Igual |
| Pie fijo: rótulo e importe grande | «Abono · Efectivo» y «S/ 400.00», con la línea «Saldo después del abono: S/ 178.00» | «Pago final · Yape / Plin» y «S/ 578.00», con la línea «Salda el pedido» |
| Botón | **Registrar abono · S/ 400.00** | **Confirmar pago · S/ 578.00**, el mismo texto que en la mesa |

Comportamiento de la pantalla:

- En el celular se mantienen los dos pasos de hoy: «Revisar pedido», luego **Continuar al pago**, luego el formulario. «Monto a cobrar» es lo primero del segundo paso.
- Si el pedido tiene abonos de cajas ya cerradas, sobre «Monto a cobrar» aparece un aviso que no bloquea: «Este pedido tiene abonos de cajas ya cerradas. Confirma con el cliente lo pagado antes de cobrar». Así el procedimiento provisional de «Abono de una caja ya cerrada» no depende de que el primer cajero avise.
- Junto a «Monto a cobrar», una línea de texto dice qué hará el pago: «Es un abono: no emite comprobante ni descuenta stock» o «Salda el pedido: se emitirá el comprobante y se descontará el stock». Cuando cambia, el cambio se anuncia a los lectores de pantalla.
- La sección «Comprobante» va al final, debajo del medio de pago. Al desplegarse o contraerse mientras se escribe el monto, solo cambia lo que está debajo, nunca los controles de pago que el cajero tiene bajo el dedo.
- Lo escrito en «Comprobante» (tipo, RUC, razón social) se conserva si el monto baja a un abono y vuelve a subir al saldo.
- Después de un abono aparece la pantalla «Abono registrado», con el monto, el medio y el saldo restante. La acción principal es **Volver a Pedidos por cobrar** y la secundaria **Ver pedido**. No se imprime nada.
- Después del pago que salda aparece la pantalla «Pago confirmado» actual. La acción principal es **Volver a Pedidos por cobrar**, que reemplaza a «Liberar mesa», y la secundaria es **Imprimir Comprobante**.

**Modo emisión («Por emitir comprobante»).**

- Es la misma pantalla sin «Monto a cobrar» ni medio de pago. En el celular es un solo paso: las líneas y el resumen arriba, y «Comprobante» debajo.
- El resumen muestra «Total del pedido S/ 978.00», «Pagado S/ 978.00» y «Saldo S/ 0.00».
- La sección «Comprobante» viene desplegada.
- El pie muestra «Sin monto por cobrar» y el botón **Emitir comprobante · S/ 978.00**, con el total del comprobante.
- Al terminar aparece «Comprobante emitido», con **Volver a Pedidos por cobrar** como acción principal e **Imprimir Comprobante** como secundaria.
- Un pedido creado con total S/ 0.00 y sin pagos solo admite «Nota de venta». «Boleta» y «Factura» aparecen deshabilitadas con «Un comprobante electrónico no puede ser de S/ 0.00».

### Reporte del turno y cierre de caja

El aviso de pedidos sin cobrar del cierre sigue listando solo los pedidos de Para llevar y Delivery, como hoy. Los pedidos por cobrar no entran en ese aviso, porque se espera que queden pendientes varios días.

Cada turno cuadra por sí solo con estas reglas:

| Elemento del reporte | Qué suma |
| --- | --- |
| «Pago en efectivo», «Pagos con billetera digital», «Pagos con tarjeta» | Lo que suman hoy (los pagos del turno de ventas pagadas y no anuladas; los pagos de una venta anulada siguen fuera), más dos agregados de esta definición: los abonos vigentes registrados en el turno sobre pedidos por cobrar, y los pagos que saldan un pedido por cobrar. Un abono anulado no suma. Para una empresa que no usa la integración, ningún total cambia |
| «Ingreso» | La suma de esos tres totales. Es el dinero que entró en el turno y cuenta, no el total de las ventas |
| «Saldo final» y monto en caja | Se calculan con la fórmula actual (saldo inicial, ingresos y egresos), tomando como ingreso el «Ingreso» de esta tabla |
| Sección «Ventas» | Las ventas que quedaron pagadas en el turno, por su total, como hoy. Una venta anulada se sigue listando con la insignia «Venta anulada», como hoy, y no suma. La fila de un pedido por cobrar que se pagó en el turno agrega «Cobrado en este turno S/ X · Abonos anteriores S/ Y». «Cobrado en este turno» es la suma de los pagos vigentes de ese pedido registrados en este turno, abonos incluidos. «Abonos anteriores» es la suma de sus pagos vigentes de turnos anteriores. Una venta sin abonos no muestra ese agregado y cuenta su total como cobrado en el turno |
| Sección nueva «Abonos de pedidos por cobrar» | Cada abono vigente registrado en el turno sobre un pedido por cobrar que no quedó pagado en ese mismo turno, con pedido, cliente, medio, monto y el saldo que quedó. Los abonos vigentes de un pedido que se pagó en el mismo turno no se listan aquí: ya van en «Cobrado en este turno» de su fila de «Ventas». Todo abono anulado en el turno se lista aquí con la etiqueta «Anulado», quién, cuándo y el motivo, y no suma, aunque su pedido se haya pagado en el mismo turno |
| Momento de la clasificación | Un abono se clasifica en el turno en que se registra y queda fijo cuando ese turno se cierra. Que el pedido se pague en un turno posterior no cambia el reporte del turno cerrado: el abono sigue en su sección «Abonos de pedidos por cobrar» y en sus totales |
| «Utilidad» | La de las ventas de la sección «Ventas», por su total, como hoy. Los abonos no generan utilidad hasta que el pedido se paga |
| Comprobación | «Ingreso» = Σ «Cobrado en este turno» de las ventas no anuladas de «Ventas» + Σ abonos vigentes de «Abonos de pedidos por cobrar». Las ventas anuladas y los abonos anulados quedan fuera de los dos lados, así que la comprobación se cumple también con una venta anulada en el turno |

Ejemplo con el pedido «web-1001» (S/ 978.00):

- **Turno del 10/12/2026**, abono de S/ 400.00 en efectivo:
  - «Pago en efectivo» suma S/ 400.00 e «Ingreso» suma S/ 400.00.
  - «Ventas» no lista el pedido.
  - «Abonos de pedidos por cobrar» lista «web-1001 · Rosa Quispe · Efectivo · S/ 400.00 · Saldo S/ 578.00».
  - La comprobación da 400.00 = 0.00 + 400.00.
- **Turno del 20/12/2026**, saldo de S/ 578.00 por Yape:
  - «Pagos con billetera digital» suma S/ 578.00 e «Ingreso» suma S/ 578.00.
  - «Ventas» lista «web-1001 · Boleta B001-00001234 · S/ 978.00 · Cobrado en este turno S/ 578.00 · Abonos anteriores S/ 400.00».
  - La comprobación da 578.00 = 578.00 + 0.00.
  - La utilidad de la venta completa cuenta en este turno.
  - La venta de S/ 978.00 aparece en Ventas y en el Dashboard con fecha 20/12/2026.
- Los dos turnos juntos suman S/ 978.00 de ingreso, igual al total vendido.

En modo emisión no entra dinero en el momento de emitir. La venta aparece en «Ventas» del turno abierto y su agregado sale de la regla de arriba:

- Si todos los abonos son de turnos anteriores: «Cobrado en este turno S/ 0.00 · Abonos anteriores S/ 400.00».
- Si hubo un abono en el mismo turno (un abono de S/ 400.00 por la mañana y, por la tarde, una revisión que deja el total en S/ 400.00): «Cobrado en este turno S/ 400.00 · Abonos anteriores S/ 0.00». Ese abono no aparece en «Abonos de pedidos por cobrar» y la comprobación da 400.00 = 400.00 + 0.00.

## Reglas

### Catálogo y asignación

| Aspecto | Comportamiento |
| --- | --- |
| Costo | Cero, positivo o negativo, con dos decimales. «Sin papas» con «− S/ 2.00» es válido |
| Precio negativo | En una venta del ERP, el precio unitario resultante no puede ser negativo. Si lo es, la venta se rechaza con «El precio de Hamburguesa clásica no puede quedar negativo con estos modificadores» |
| Elección | El mínimo y el máximo cuentan opciones distintas. Las veces que se elige una opción van en su cantidad: «Extra queso ×2» es una elección con cantidad 2, con un máximo de 10 por opción (valor inicial, ajustable) |
| «Siempre incluido» | Un modificador de costo único con mínimo 1. Toda venta del producto lo lleva y suma su costo |
| Desactivar | No se borra nada. Lo inactivo no se ofrece al vender y las ventas pasadas conservan su copia. Desactivar una opción no puede dejar el mínimo por encima de las opciones activas |
| Edición del catálogo | Un cambio de nombre o de costo vale para las ventas siguientes. Las líneas ya enviadas, cobradas o con comprobante no cambian |
| Precio al enviar | El precio de cada línea lo fija el servidor al enviarla, con los costos vigentes. En Nueva venta, si ese precio difiere del que el cajero ve en el carrito, la venta no se registra (ver «Cuando algo falla»). En una ronda de mesa el precio queda fijado al enviarla, sin aviso al mozo, que no maneja dinero; el cajero lo ve en la cuenta y en la precuenta |
| Opción desactivada en una línea no enviada | Al enviar, la línea se rechaza con «La opción «Ají» ya no está disponible. Edita la línea». La línea queda marcada y el resto de la ronda o del carrito, intacto |
| Lo gestionado | Los modificadores, opciones y asignaciones gestionados por la integración no se crean, editan, desactivan, asignan ni quitan desde el ERP. El servidor lo rechaza aunque se intente fuera de la pantalla, con «Lo administra una integración externa (Tienda Web)», el texto del contrato |
| Producto que solo vende la integración | El administrador puede ocultarlo de Nueva venta con la opción de ocultar que ya existe |
| Tipos de producto | Los modificadores se asignan a cualquier tipo. Los platos siguen sin sumar líneas |

### Líneas

| Aspecto | Comportamiento |
| --- | --- |
| Identidad | Una línea es el producto más lo elegido. Otra elección es otra línea; la misma elección en otro orden se suma |
| Nota | Convive con los modificadores y no cambia el precio ni la identidad. Sale en la comanda como «Obs:» y nunca va al comprobante. Al sumar líneas con notas distintas, se unen con aviso (ver «Notas al sumar líneas») |
| Descripción | Texto de la integración que sale en el ticket, el PDF, el comprobante, la pantalla de cobro y el detalle. No sale en la comanda. El ERP no la escribe |
| Qué se copia | El nombre y el costo de cada modificador elegido quedan fijos en la línea al vender |

### Cobro sin sesión

| Aspecto | Comportamiento |
| --- | --- |
| Qué se cobra aquí | Solo los pedidos «por cobrar» definidos en «Pantallas». El servidor rechaza el cobro de cualquier otro pedido con «Este pedido no está por cobrar». Los pedidos con sesión (mesa, Para llevar, Delivery) se siguen cobrando completos desde su sesión |
| Monto | Mayor que S/ 0.00 y no mayor que el saldo. Saldo = total − pagos no anulados. Ejemplo: total S/ 978.00 con abonos de 400.00 y 200.00 deja un saldo de S/ 378.00 |
| Caja | Cada pago va a la caja abierta de la empresa en el momento del cobro, no a la del día en que se creó el pedido. Sin caja abierta no se cobra ni se emite |
| Comprobante | Se emite solo con el pago que lleva el saldo a cero, o con **Emitir comprobante** cuando el saldo ya es cero, en la misma operación y por el total del pedido. Un abono nunca emite comprobante. El tipo y los datos del cliente se eligen en ese momento. La factura exige RUC, como hoy |
| Si el comprobante no se puede generar | El pago que salda no se registra, como hoy en la mesa. El cajero vuelve a la pantalla con lo escrito intacto y el motivo |
| Vendedor | El vendedor del pedido no cambia al cobrar. Si el pedido no tiene vendedor, sigue sin vendedor: no se asigna al cajero. En «Ventas por vendedor» aparece bajo «Sin vendedor asignado», como hoy. Quién registró cada pago queda en ese pago |
| Cliente | El cliente del pedido no cambia al cobrar. Lo que el cajero escribe como datos del comprobante queda en el comprobante y no modifica al cliente del pedido |
| Stock | Se descuenta con el pago que salda o con **Emitir comprobante**, como hoy al cobrar. Los abonos no mueven ni revisan stock |
| Falta stock al saldar o al emitir | El pago que salda, o la emisión, no se registra y los abonos anteriores siguen intactos. Al saldar, el cajero ve «No hay stock suficiente de Limonada (disponible 2, se necesitan 5). Registra un «Nuevo ajuste» de tipo «Incremento» en Movimientos de stock y vuelve a cobrar». Al emitir, el final dice «… y vuelve a emitir el comprobante». Al vendedor, que no puede mover stock, se le muestra «… Pide a un cajero o administrador que registre el ajuste». La salida manual es «Nuevo ajuste» con «Incremento» en Movimientos de stock, que administrador y cajero ya pueden hacer. Las líneas del pedido gestionado no se pueden editar, así que esa es la única salida |
| Caja del abono | Cada abono cuenta en el cierre del turno en que se cobró, por su medio de pago |
| Venta | El pedido cuenta en Ventas y en el Dashboard solo al quedar pagado, por su total, con la fecha del pago que salda o de la emisión. Un pedido «Pago parcial» todavía no es venta |
| Revisión de la integración con abonos | Se acepta (contrato cerrado). El saldo pasa a ser el nuevo total menos lo pagado |
| Total por debajo de lo pagado | La revisión se acepta. El pedido queda «Pagado de más: S/ 50.00» (pagado S/ 400.00, nuevo total S/ 350.00). No se cobra ni se emite comprobante, y el cajero ve el aviso. La devolución y su comprobante son otra tarea |
| Total igual a lo pagado, o pedido creado con total S/ 0.00 | El pedido queda «Por emitir comprobante». Se cierra con **Emitir comprobante** sin registrar un pago. Pueden hacerlo administrador, cajero y vendedor (los que pueden cobrar), con una caja abierta. La venta cae en ese turno y en esa fecha |
| Anular abono | Lo hacen administrador o cajero, con un motivo de al menos 10 caracteres. Solo mientras el pedido no esté «Pagado» y la caja del abono siga abierta. El abono anulado sale de los totales de su turno y del pagado, y el saldo se recalcula. El vendedor puede registrar abonos pero no anularlos: así se cierra el riesgo de que anule un abono para quedarse con el efectivo. Un abono de una caja ya cerrada no se anula: el detalle muestra el aviso de «Caja cerrada» y la corrección queda para la tarea de devoluciones y ajustes (ver «Fuera de esta versión») |
| Abonos | No se imprime constancia ni recibo, y nunca se emite comprobante por un abono |
| Revisión después del comprobante | La integración la recibe rechazada (contrato cerrado). En el ERP no cambia nada |
| Aislamiento | Un pedido de otra empresa no aparece en «Pedidos por cobrar», y su detalle o su pantalla de cobro responden como si no existiera |

### Pedidos y líneas gestionados por la integración

| Aspecto | Comportamiento |
| --- | --- |
| Editar | Ningún usuario agrega, quita o cambia líneas, cantidades, precios, descuentos, notas ni descripción de un pedido gestionado. Solo la integración puede hacerlo, con una revisión |
| Cobrar | Con el flujo de esta definición, como cualquier pedido por cobrar |
| Anular | Un pedido gestionado no se anula desde el ERP en ningún estado, ni pendiente ni pagado. La pantalla no ofrece **Anular venta** y el servidor lo rechaza con «Este pedido lo administra Tienda Web y no se puede anular desde el ERP». Como la API no tiene forma de anular, hoy no se puede anular de ninguna manera |
| Anular pedidos del ERP | Sigue la regla actual: una venta con comprobante, dentro de su ventana de tiempo |

## Estados

Estado de pago de un pedido por cobrar. El estado del pedido («Anulado», «Completado») va aparte, y un pedido anulado o completado nunca está por cobrar.

| Estado | Significado | Qué lo dispara | Qué se puede hacer | Qué ve cada rol |
| --- | --- | --- | --- | --- |
| «Pendiente» | Sin pagos vigentes y con saldo | Crear el pedido con total mayor que cero, o anular su único abono | Cobrar un abono o el total | Quien cobra lo ve en «Pedidos por cobrar». Cocina, barra y mozo no lo ven |
| «Pago parcial» | Con pagos vigentes y saldo mayor que cero | Un abono menor que el saldo | Cobrar otro abono o el saldo. Anular un abono | Igual que «Pendiente», con lo pagado y el saldo |
| «Pagado de más» | Lo pagado supera el total | Una revisión que baja el total por debajo de lo pagado | No se cobra ni se emite. Solo anular un abono mal digitado | En la lista con «Pagado de más: S/ 50.00» y el aviso |
| «Por emitir comprobante» | Lo pagado es igual al total y no hay comprobante | Una revisión que deja el total igual a lo pagado, crear un pedido con total S/ 0.00, o anular un abono que deja lo pagado igual al total | **Emitir comprobante**. Anular un abono, si lo hay | En la lista con «Por emitir comprobante» y **Emitir comprobante** |
| «Pagado» | Pagos vigentes iguales al total, con comprobante emitido | El pago que salda o **Emitir comprobante** | Lo de hoy: reimprimir. Anular la venta solo si el pedido no es gestionado y está dentro de su ventana | Aparece en Ventas, ya no en «Pedidos por cobrar» |

Transiciones:

| Desde | Hacia | Qué la dispara |
| --- | --- | --- |
| Creación con total mayor que cero | «Pendiente» | — |
| Creación con total S/ 0.00 | «Por emitir comprobante» | — |
| «Pendiente» | «Pago parcial» | Un abono |
| «Pendiente» | «Pagado» | Cobro del total |
| «Pago parcial» | «Pago parcial» | Otro abono, una revisión que cambia el total sin bajarlo hasta lo pagado, o anular un abono sin vaciar lo pagado |
| «Pago parcial» | «Pagado» | El pago que salda |
| «Pago parcial» | «Pagado de más» | Una revisión que baja el total por debajo de lo pagado |
| «Pago parcial» | «Por emitir comprobante» | Una revisión que deja el total igual a lo pagado |
| «Pago parcial» | «Pendiente» | Anular el único abono vigente |
| «Pagado de más» | «Pagado de más» | Otra revisión que deja el total todavía por debajo de lo pagado, o anular un abono sin bajar lo pagado hasta el total |
| «Pagado de más» | «Por emitir comprobante» | Una revisión que iguala el total a lo pagado, o anular un abono que deja lo pagado igual al total |
| «Pagado de más» | «Pago parcial» | Una revisión que sube el total por encima de lo pagado, o anular un abono que deja lo pagado por debajo del total |
| «Por emitir comprobante» | «Pagado» | **Emitir comprobante** |
| «Por emitir comprobante» | «Pago parcial» o «Pendiente» | Una revisión que sube el total, o anular un abono |
| «Por emitir comprobante» | «Pagado de más» | Una revisión que baja el total |

«Pagado» es final para este flujo: una revisión después del comprobante se rechaza. Un pedido gestionado nunca pasa a «Anulado» desde el ERP.

**Lo que ya existía.** Los pedidos actuales conservan su estado y no entran en «Pedidos por cobrar», porque no los creó la integración. Ningún pedido existente pasa a «Pago parcial», «Pagado de más» ni «Por emitir comprobante». Los completados históricos con estado de pago «Pendiente» siguen contando como venta en Ventas, como hoy.

## Cuando algo falla

| Situación | Qué ve el usuario | Qué puede hacer |
| --- | --- | --- |
| Guardar un modificador: éxito | Aviso «Modificador guardado» y el panel se cierra sobre la fila actualizada | — |
| Guardar un modificador: rechazo (nombre repetido, mínimo mayor que el máximo, mínimo mayor que las opciones activas, gestionado por la integración) | El panel sigue abierto con lo escrito, el campo marcado y el motivo | Corregir y guardar |
| Guardar un modificador: sin conexión | «No se pudo guardar. Revisa la conexión y vuelve a intentar», con el panel intacto | **Guardar cambios** otra vez, sin riesgo |
| Guardar un modificador: sin respuesta | «No sabemos si se guardó. Recarga el catálogo antes de repetir», con **Recargar** | Verificar en la lista. Repetir el guardado con el mismo contenido no crea duplicados |
| Otro usuario cambió el modificador mientras estaba abierto | Al guardar: «Este modificador cambió mientras lo editabas. Recarga para ver la versión actual y vuelve a aplicar tus cambios». No se guarda nada | **Recargar**, que pide confirmación si hay cambios sin guardar |
| Guardar un producto con asignaciones: un modificador pasó a inactivo o a gestionado entretanto | El producto no se guarda. La fila queda marcada con «Este modificador ya no se puede asignar» | Quitarlo y guardar |
| Enviar una ronda o una venta con modificadores: rechazo (opción inactiva, mínimo incumplido, precio negativo) | La línea queda marcada con el motivo; la ronda o el carrito siguen intactos | Editar la línea y reenviar |
| Nueva venta: el precio del servidor difiere del carrito (un costo cambió después de agregar la línea) | La venta no se registra. La línea muestra su precio nuevo con la etiqueta «Precio actualizado» y el aviso dice «El precio de Hamburguesa clásica cambió. El total ahora es S/ 62.00 (antes S/ 59.00). Revisa y vuelve a cobrar». El medio de pago y los montos escritos se conservan | Revisar el monto recibido y confirmar otra vez |
| Registrar un abono o cobrar el saldo: éxito | «Abono registrado · Saldo S/ 578.00», o «Pago confirmado» con el comprobante | Volver a la lista o imprimir el comprobante si se saldó |
| Cobro: rechazo por total cambiado | «El total del pedido cambió a S/ 1,021.00. El saldo ahora es S/ 621.00». «Monto a cobrar» conserva lo escrito. Si el cajero iba a saldar, el aviso agrega «S/ 578.00 ahora sería un abono. Para saldar, cobra S/ 621.00» y ofrece **Usar el saldo S/ 621.00**. Si el total bajó y el abono escrito supera el nuevo saldo (abono de S/ 400.00, saldo nuevo S/ 300.00), aparece además el error del campo, «El monto debe ser mayor que S/ 0.00 y no mayor que el saldo (S/ 300.00)», y se ofrece **Usar el saldo S/ 300.00**. Nada se cambia solo | Elegir el monto y confirmar otra vez |
| Cobro: rechazo por saldo cambiado u otro cobro | «El saldo cambió a S/ 178.00», o «Este pedido ya está pagado» con un enlace al comprobante | Ajustar el monto o salir |
| Cobro de un pedido «Pagado de más» o «Por emitir comprobante» desde una pantalla abierta antes de la revisión | «Este pedido tiene pagado de más S/ 50.00 y no se puede cobrar», o «Este pedido ya no tiene saldo. Emite su comprobante», con **Emitir comprobante**. No se registra nada | Volver a la lista o emitir |
| Cobro o emisión: falta stock | El mensaje de «Reglas → Falta stock al saldar o al emitir», con el formulario intacto | Registrar el ajuste de stock y cobrar o emitir otra vez |
| Anular un pedido gestionado fuera de la pantalla | El servidor lo rechaza con «Este pedido lo administra Tienda Web y no se puede anular desde el ERP» y nada cambia | — |
| Cobro: monto mayor que el saldo o igual a cero | Junto a «Monto a cobrar»: «El monto debe ser mayor que S/ 0.00 y no mayor que el saldo (S/ 578.00)» | Corregir |
| Cobro o emisión: sin caja abierta, o la caja se cerró entretanto | «Abre la caja para cobrar», con un enlace a Caja chica y el formulario intacto | Abrir la caja y volver a intentar |
| Cobro o emisión: no se pudo generar el comprobante | «No se registró el pago: no se pudo generar el comprobante (motivo)», o «No se emitió el comprobante (motivo)». No queda ningún pago ni comprobante registrado | Corregir los datos del cliente e intentar otra vez |
| Cobro o emisión: sin conexión | «No se pudo enviar. No se registró ningún pago ni comprobante» | Reintentar sin riesgo |
| Cobro o emisión: sin respuesta | «No sabemos si el pago se registró. Consulta antes de volver a cobrar», con **Consultar estado del pago**. En emisión: «No sabemos si el comprobante se emitió. Consulta antes de volver a emitir», con **Consultar estado del comprobante**. El cobro y la emisión quedan bloqueados para ese pedido | Consultar. Si se registró, se muestra el resultado. Si no, se puede repetir. Repetir nunca crea dos pagos ni dos comprobantes |
| Emitir comprobante: éxito | «Comprobante emitido», con **Volver a Pedidos por cobrar** e **Imprimir Comprobante** | — |
| Emitir comprobante: rechazo por revisión entretanto | «El total del pedido cambió a S/ 1,021.00. Ahora tiene saldo S/ 43.00», con **Cobrar** | Cobrar el saldo |
| Anular abono: éxito | El abono queda con la etiqueta «Anulado», quién, cuándo y el motivo. El saldo se actualiza con el aviso «Abono anulado · Saldo S/ 728.00» | Registrar el abono correcto |
| Anular abono: rechazo (motivo corto, pedido ya pagado, abono ya anulado) | El diálogo sigue abierto con el motivo escrito y la razón: «Escribe el motivo (al menos 10 caracteres)», «El pedido ya está pagado» o «Este abono ya fue anulado» | Corregir o cerrar |
| Anular abono: la caja del abono se cerró (mientras el diálogo estaba abierto, o un intento fuera de la pantalla) | «La caja de este abono ya se cerró y no se puede corregir desde el ERP. Antes de cobrar el saldo, confirma con el cliente cuánto pagó. Si el monto está mal, no cobres el saldo y avisa al administrador». El abono sigue vigente | Avisar al administrador. La corrección llega con la tarea de devoluciones y ajustes |
| Anular abono: sin conexión | «No se pudo anular. El abono sigue vigente», con el diálogo intacto | Reintentar sin riesgo |
| Anular abono: sin respuesta | «No sabemos si el abono se anuló. Consulta antes de repetir», con **Consultar estado**. **Anular abono** queda bloqueado para ese abono | Consultar. Repetir nunca anula dos veces ni toca otro abono |
| El cajero cierra el navegador con un cobro sin respuesta | Al abrir otra vez el pedido, el detalle muestra lo que quedó registrado | Seguir desde el saldo real |
| La impresora de caja falla tras el pago que salda o la emisión | El pago o el comprobante siguen confirmados. «No se pudo imprimir; puedes reintentar con «Imprimir Comprobante»» | Reimprimir |
| Envío del comprobante a SUNAT pendiente o fallido | El pago y el comprobante quedan registrados. El comprobante muestra su envío pendiente, como hoy | Lo de hoy |
| Una revisión de la integración llega mientras el cajero mira el detalle | La pantalla no cambia sin aviso. Al cobrar o emitir se aplica la fila de rechazo por total cambiado | Revisar y volver a intentar |

## Quién ve y hace qué

| Rol | Puede ver | Puede hacer | No puede |
| --- | --- | --- | --- |
| Administrador | Catálogo, ficha, «Pedidos por cobrar» con su resumen, pagos y saldos, reportes | Crear y editar modificadores del ERP y asignarlos. Cobrar abonos y saldos, emitir comprobantes y anular abonos | Editar o anular lo gestionado por la integración |
| Cajero | Catálogo, ficha, «Pedidos por cobrar» con su resumen, pagos y saldos, reporte de su turno | Lo mismo que el administrador en modificadores y cobro, incluido anular abonos | Editar o anular lo gestionado. Ver reportes de ventas (como hoy) |
| Vendedor | Lo elegido en cada línea, «Pedidos por cobrar» con su resumen, pagos y saldos | Vender con modificadores. Cobrar abonos y saldos y emitir comprobantes (ya puede cobrar hoy) | Crear o editar modificadores (solo lee productos). Anular abonos. Mover stock |
| Mozo | Lo elegido en cada línea | Vender con modificadores en mesas | Ver «Pedidos por cobrar», pagos o saldos. Cobrar. Configurar |
| Cocina y barra | Modificadores y nota en la comanda | Lo de hoy | Ver costos, precios, pagos, saldos o la descripción |

Cada bloqueo cierra un riesgo concreto:

- **El bloqueo de lo gestionado** evita dos cosas: un cambio manual que la siguiente sincronización pisaría sin aviso, y un pedido cobrado y facturado por líneas que la integración no reconoce.
- **Restringir «Anular abono» a administrador y cajero, solo con la caja abierta,** evita que un vendedor anule un abono para quedarse con el efectivo y que se modifique un turno ya cuadrado.

## Información que se guarda

| Información | Tipo |
| --- | --- |
| Nombre y costo de cada modificador y opción elegidos en una línea | Copiado al vender. No cambia si el catálogo cambia |
| Descripción y nota de la línea | Copiadas. La descripción solo la escribe la integración |
| Catálogo de modificadores, opciones, orden y asignaciones | Dato de la empresa, siempre vigente para las ventas siguientes |
| Cada abono: monto, medio, caja, quién lo cobró y cuándo | Copiado en el pago. No cambia |
| Anulación de un abono: quién, cuándo y motivo | Se guarda en el abono, que no se borra |
| Vendedor y cliente del pedido | Se conservan al cobrar, también vacíos |
| Datos del cliente escritos en el comprobante | Quedan en el comprobante. No modifican al cliente del pedido |
| Nombre de la integración en la insignia | Siempre vigente (configuración del ERP) |
| Búsqueda y filtros de «Pedidos por cobrar» y del catálogo | Solo durante la navegación. No se guardan |

**Lo que ya existía al desplegar:**

- Los pedidos y las líneas actuales quedan sin modificadores ni descripción y se ven como hoy.
- Ningún pedido existente entra en «Pedidos por cobrar», porque esa pantalla solo lista pedidos creados por la integración.
- Las empresas que no son la de la integración no ven la entrada del menú.
- Los productos quedan sin modificadores asignados, y los borradores de mesa abiertos se leen sin modificadores.
- Los comprobantes emitidos no se tocan.
- Los reportes de turnos ya cerrados se siguen viendo como se cerraron, también después de que se salde un pedido que tuvo abonos en ellos.

Supuesto: hay negocios operando en producción. Por eso el despliegue es aditivo y no cambia ningún total, estado ni flujo para quien no usa modificadores ni la integración. Sí cambian, para todas las empresas y todos los pedidos, estas mejoras del detalle del pedido:

- la cabecera ya no dice «documento no encontrado», y el texto de pedido inexistente pasa a «No encontramos este pedido»;
- el bloque «Pagos» reemplaza a la tabla «Método de pago / Monto», con la misma información;
- mozo, cocina y barra dejan de ver pagos y saldos en el detalle;
- la flecha «Volver» depende del origen y del rol.

La «Fecha de venta» del detalle y de la fila en Ventas solo se muestra en pedidos que pasaron por «Pedidos por cobrar». Las demás ventas muestran su fecha como hoy.

## Vocabulario

- **Modificador** («Modificador»): lo que se elige al vender un producto y puede sumar o restar al precio: «Extra queso», «Punto de cocción».
- **Opción** («Opción»): cada alternativa de un modificador con opciones: «Bien cocido».
- **Costo** («Costo»): lo que un modificador u opción suma al precio del producto, o resta si es negativo.
- **Costo único** («Costo único»): un modificador sin opciones, que se elige o no.
- **Siempre incluido** («Siempre incluido»): un modificador de costo único que toda venta del producto lleva.
- **Nota** («Nota para cocina o barra» en pantalla, «Obs:» en la comanda): texto libre sin costo que nunca va al comprobante.
- **Descripción:** texto de la línea que envía la integración y que sale en el comprobante. Es distinta de la nota.
- **Gestionado:** lo que crea y administra la integración. Se muestra con «Gestionado por <nombre>» o «Lo administra una integración externa», textos del contrato.
- **Abono** («Abono»): un pago menor que el saldo de un pedido. No emite comprobante. El adelanto es el primer abono y no lleva un nombre aparte.
- **Saldo** («Saldo»): lo que falta cobrar, es decir, el total menos los pagos no anulados.
- **Pedidos por cobrar** («Pedidos por cobrar»): los pedidos de la integración sin sesión, sin comprobante, no anulados ni completados, en «Pendiente», «Pago parcial», «Pagado de más» o «Por emitir comprobante».
- **Pago parcial** («Pago parcial»): pedido con abonos y saldo pendiente.
- **Pagado de más** («Pagado de más: S/ X»): pedido cuya revisión dejó el total por debajo de lo pagado.
- **Por emitir comprobante** («Por emitir comprobante»): pedido con saldo cero y sin comprobante.
- **Anular abono** («Anular abono»): corrige un abono mal registrado. No es una devolución.
- **Ingreso** («Ingreso» en el reporte del turno): el dinero que entró en el turno por los pagos que cuentan (sin ventas anuladas ni abonos anulados). No es el total de las ventas.

## Decisiones cerradas

| Decisión | Por qué |
| --- | --- |
| El modelo, la identidad de la línea, la regla de precio y la API son los de `docs/modificadores.md` y `docs/api-integraciones.md` | Aprobados por el founder (PR #128) |
| Los modificadores son reutilizables y se asignan desde la ficha de producto | Contrato cerrado. Un cambio de costo se hace en un solo lugar |
| Lo gestionado por la integración se bloquea en el servidor, no solo en la pantalla, con los textos «Gestionado por <nombre>» y «Lo administra una integración externa» | Decidido por el founder en el contrato. Evita sobrescrituras silenciosas |
| El pedido de la integración se cobra y factura con el flujo del ERP, en la caja abierta del día | Contrato cerrado |
| Un abono no emite comprobante. El comprobante se emite con el pago que salda | Contrato cerrado |
| El cobro conserva el vendedor y el cliente del pedido | Contrato cerrado (`docs/modificadores.md` §7.4) |
| La nota libre se mantiene, no va al comprobante y no cambia el precio ni la identidad de la línea | Contrato cerrado |
| Los modificadores no generan ítems propios en el comprobante | Un ítem aparte descuadraría el comprobante |
| La pantalla de cobro sin sesión reutiliza la de la mesa | Un solo flujo de cobro que mantener. La división de cuenta solo agrega |
| Sin textos, insignias ni datos propios del dominio de ningún cliente | El ERP solo conoce productos, modificadores, opciones, costos e integraciones |
| Entran en este trabajo: el selector de modificadores al vender (POS, mesas y rondas), las líneas con modificadores en el carrito y el borrador, la comanda con modificadores, el catálogo y la ficha | Decidido por el founder, 20/12/2026 |
| Pantalla nueva «Pedidos por cobrar» en el menú, con cliente, total, pagado y saldo, búsqueda por cliente o referencia, y **Cobrar** con monto editable | Decidido por el founder, 20/12/2026 |
| Cada abono cuenta en el cierre del turno en que se cobró, por medio de pago. La venta cuenta en Ventas y en el Dashboard solo al saldarse, con la fecha del pago que salda | Decidido por el founder, 20/12/2026 |
| El abono no imprime nada: queda registrado en el pedido y en la caja | Decidido por el founder, 20/12/2026 |
| Los pedidos gestionados por la integración no se anulan desde el ERP: la pantalla no lo ofrece y el servidor lo rechaza. La devolución de abonos queda fuera | Decidido por el founder, 20/12/2026. La API no tiene ruta de anulación |
| Una revisión que deja el total por debajo de lo pagado se acepta. El pedido queda «Pagado de más» y no se cobra ni se factura. La devolución y su comprobante son otra tarea | Decidido por el founder, 20/12/2026 |
| Se mantienen los límites conservadores del contrato (nombre 100, descripción 200, 100 líneas). El ERP acorta el texto del ítem del comprobante al límite más seguro conocido, por confirmar con el proveedor de facturación | Decidido por el founder, 20/12/2026 |

## Criterios de aceptación

Catálogo y ficha:

1. El administrador crea «Extra queso» con «Costo único» de S/ 3.00 y «Opcional»: el catálogo lo lista con «+ S/ 3.00», «Opcional» y «En 0 productos».
2. El administrador crea «Salsas» con «Mayonesa» a S/ 1.00 y «Ají» a S/ 1.50, mínimo 0 y máximo 2: el catálogo muestra «2 opciones: S/ 1.00 a S/ 1.50» y «Opcional · hasta 2».
3. El administrador intenta guardar «Punto de cocción» con una sola opción: el panel sigue abierto con «Agrega al menos dos opciones» junto a la lista, y lo escrito sigue intacto.
4. «Salsas» tiene mínimo 2 y dos opciones activas. Al desactivar «Ají», el panel muestra «El mínimo (2) no puede superar las opciones activas (1). Baja el mínimo o reactiva una opción» y no guarda.
5. Un segundo modificador activo llamado «Salsas» se rechaza con «Ya hay un modificador con ese nombre».
6. El administrador cambia «Extra queso» a «Con opciones», con «Simple» a S/ 3.00 y «Doble» a S/ 5.00: una venta de ayer con «Extra queso» a S/ 3.00 sigue mostrando «Extra queso» y S/ 3.00 en su detalle y su comprobante.
7. Con la integración configurada como «Tienda Web», el catálogo muestra «Tamaño de bebida» con la insignia «Gestionado por Tienda Web». Al abrirlo, todos los campos están deshabilitados y el panel no ofrece guardar ni desactivar. Sin nombre configurado, la insignia dice «Lo administra una integración externa».
8. Un cajero intenta, fuera de la pantalla, editar el costo de un modificador gestionado: el servidor lo rechaza con «Lo administra una integración externa (Tienda Web)» y nada cambia.
9. En la ficha de «Hamburguesa clásica», el administrador agrega «Punto de cocción» y «Extra queso», sube «Extra queso» al primer lugar y pulsa **Guardar producto**: al reabrir la ficha, el orden es «Extra queso» y luego «Punto de cocción».
10. «Limonada» tiene «Tamaño de bebida» asignado por la integración: la ficha muestra esa asignación primero, con candado, sin **Quitar** ni flechas.
11. El administrador desactiva «Salsas»: deja de aparecer en el buscador de **Agregar modificador** y en el selector. La ficha de «Hamburguesa clásica» la muestra con «Inactivo». Al reactivarla se vuelve a ofrecer sin reasignarla.
12. Un producto de S/ 5.00 con «Sin papas» a «− S/ 8.00» muestra el aviso de precio negativo en la ficha. Venderlo con «Sin papas» se rechaza con «El precio de … no puede quedar negativo con estos modificadores», y el carrito queda intacto.

Selector y líneas:

13. El mozo agrega 2 «Hamburguesa clásica» con «Bien cocido», «Extra queso» y «Ají» y la nota «sin cebolla»: el borrador muestra el precio unitario S/ 29.50, las sublíneas con «+ S/ 3.00» y «+ S/ 1.50», y «Obs: sin cebolla». La comanda imprime «· Punto de cocción: Bien cocido», «· Extra queso» y «· Salsas: Ají», sin importes, y la nota como «Obs:».
14. Una segunda hamburguesa con «Jugoso» crea otra línea. En «Limonada», que no es plato, la misma elección en otro orden se suma a la primera línea.
15. En la mesa 4 hay «Limonada · Tamaño: Grande» con la nota «bien helada». El mozo agrega otra igual con la nota «sin hielo»: antes de agregar, el selector muestra «Se sumará a la línea igual que ya tiene la nota «bien helada». La nota quedará: «bien helada · sin hielo»». La línea queda con cantidad 2 y esa nota.
16. Un producto cuyo único modificador activo es «Cubiertos» (siempre incluido, S/ 0.50) se agrega con un toque, sin abrir el selector, y la línea muestra «· Cubiertos   + S/ 0.50». En un producto con otros modificadores, «Cubiertos» aparece marcado y deshabilitado.
17. En «Salsas» con máximo 1 y mínimo 0, el mozo marca «Ají» y luego «Ninguna»: la línea se agrega sin salsas.
18. Mientras una línea con «Ají» está en el borrador, el administrador desactiva «Ají». Al enviar la ronda, la línea queda marcada con «La opción «Ají» ya no está disponible. Edita la línea» y el resto del borrador sigue intacto.
19. En Nueva venta, el cajero agrega «Hamburguesa clásica» con «Extra queso» (total S/ 59.00). El administrador sube «Extra queso» a S/ 4.50 y el cajero cobra: la venta no se registra, la línea muestra «Precio actualizado», el aviso dice «El total ahora es S/ 62.00 (antes S/ 59.00)», y el medio de pago y el efectivo recibido se conservan.
20. El ticket de una venta del ERP con «Extra queso» a S/ 3.00 y «Punto de cocción: Jugoso» a S/ 0.00 muestra «· Extra queso   + S/ 3.00» y «· Punto de cocción: Jugoso» sin importe. El comprobante electrónico tiene un solo ítem: «Hamburguesa clásica · Punto de cocción: Jugoso · Extra queso».
21. El comprobante de un pedido de la integración con la descripción «Evento del sábado · Entrega 15:00» y los modificadores «Tamaño de bebida: Grande» y «Postre extra» muestra un solo ítem: «Combo familiar · Evento del sábado · Entrega 15:00 · Tamaño de bebida: Grande · Postre extra», con el precio que fijó la integración y sin importes por modificador.
22. Un pedido con una descripción de 200 caracteres y cinco modificadores emite un comprobante cuyo ítem termina en «…» y no supera el límite fijado por la arquitectura. El ticket y el detalle del pedido muestran el texto completo.

Pedidos por cobrar, cobro y caja:

23. Al desplegar, una empresa que no es la de la integración no ve «Pedidos por cobrar» en el menú. Sus pedidos completados históricos con estado de pago «Pendiente» y sin pagos no aparecen en ninguna lista de cobro, y cobrarlos fuera de la pantalla se rechaza con «Este pedido no está por cobrar».
24. «Pedidos por cobrar» lista el pedido «web-1001» de «Rosa Quispe» con Total S/ 978.00, Pagado S/ 0.00, Saldo S/ 978.00, «Pendiente» y «Sin vendedor asignado», sin insignia en la fila. El resumen muestra «Saldo por cobrar S/ 978.00 · 1 pedido». Un mozo no ve la entrada, y si abre el enlace del detalle no ve pagos, saldo ni **Cobrar**.
25. Un pedido de otra empresa no aparece en la lista, y su detalle responde «No encontramos este pedido», igual que un pedido inexistente.
26. El detalle de «web-1001» se titula «Pedido web-1001», nunca «documento no encontrado», y su flecha vuelve a «Pedidos por cobrar» con la búsqueda conservada.
27. Durante un abono de S/ 400.00 sobre un saldo de S/ 578.00, la pantalla de cobro muestra «Saldo S/ 578.00» en el resumen, «Abono · Efectivo», «S/ 400.00» y «Saldo después del abono: S/ 178.00» en el pie, y el botón **Registrar abono · S/ 400.00**. S/ 978.00 no aparece como importe a cobrar en ningún lugar.
28. El cajero registra un abono de S/ 400.00 en efectivo con S/ 500.00 recibidos: ve «Vuelto S/ 100.00», el pedido pasa a «Pago parcial» con Saldo S/ 578.00, el pago queda en la caja abierta, no se emite comprobante y no se envía nada a la impresora.
29. El cajero intenta registrar S/ 600.00 sobre un saldo de S/ 578.00: «Monto a cobrar» muestra «El monto debe ser mayor que S/ 0.00 y no mayor que el saldo (S/ 578.00)» y no se registra nada.
30. El cajero elige «Factura», escribe el RUC y baja el monto a 300.00: la sección «Comprobante» se contrae sin mover el medio de pago. Al volver a 578.00, la sección reaparece con la factura y el RUC escritos.
31. Diez días después, con otra caja abierta, el cajero cobra el saldo de S/ 578.00 con boleta y Yape: se emite una boleta por S/ 978.00, el pedido pasa a «Pagado» y sale de la lista, el pago queda en la caja abierta ese día, y el vendedor y el cliente del pedido no cambian. El pedido sin vendedor sigue «Sin vendedor asignado».
32. El cajero tiene abierta la pantalla con un saldo de S/ 578.00 y la integración sube el total a S/ 1,021.00. Al pulsar **Confirmar pago · S/ 578.00** ve «El total del pedido cambió a S/ 1,021.00. El saldo ahora es S/ 621.00» y «S/ 578.00 ahora sería un abono. Para saldar, cobra S/ 621.00», con **Usar el saldo S/ 621.00**. No se registra ningún pago y «Monto a cobrar» sigue en 578.00.
33. Dos cajeros cobran el mismo saldo a la vez: el primero lo salda y el segundo ve «Este pedido ya está pagado», con un enlace al comprobante. Queda un solo pago y un solo comprobante.
34. El cobro de un abono queda sin respuesta: la pantalla muestra «No sabemos si el pago se registró…» y bloquea el cobro. **Consultar estado del pago** muestra el abono registrado y no permite registrarlo de nuevo.
35. El cajero cobra el saldo con factura y un RUC que no se puede validar: no se registra el pago, el formulario conserva lo escrito y el campo RUC muestra el motivo.
36. Sin caja abierta, la pantalla de cobro muestra «Abre la caja para cobrar» y la acción de cobro está deshabilitada.
37. El pedido lleva 5 «Limonada» y hay 2 en stock: el abono de S/ 100.00 se registra sin revisar stock. Al saldar, el pago no se registra y el cajero ve «No hay stock suficiente de Limonada (disponible 2, se necesitan 5). Registra un «Nuevo ajuste» de tipo «Incremento» en Movimientos de stock y vuelve a cobrar». Tras un ajuste de «Incremento» de 3, el cobro se completa y el stock baja en 5.
38. En el detalle de un pedido gestionado no hay controles para editar líneas, cantidades, precios ni descuentos, ni **Anular venta**, tampoco cuando ya está pagado. Un intento de anularlo fuera de la pantalla responde «Este pedido lo administra Tienda Web y no se puede anular desde el ERP» y el pedido sigue igual.
39. Turno del 10/12/2026: un abono de S/ 400.00 en efectivo suma S/ 400.00 a «Pago en efectivo» y a «Ingreso», y aparece en «Abonos de pedidos por cobrar» con «Saldo S/ 578.00». No aparece en «Ventas» del turno, en Ventas ni en el Dashboard. Después de saldarse el 20/12/2026, filtrar Ventas y el Dashboard por el 10/12/2026 sigue sin listar la venta.
40. Turno del 20/12/2026: el saldo de S/ 578.00 por Yape suma S/ 578.00 a «Pagos con billetera digital» y a «Ingreso». La sección «Ventas» lista «web-1001» por S/ 978.00 con «Cobrado en este turno S/ 578.00 · Abonos anteriores S/ 400.00». La venta aparece una sola vez en Ventas y en el Dashboard, con fecha 20/12/2026. En cada turno, «Ingreso» es igual a lo cobrado en «Ventas» más los abonos vigentes. Al reabrir después el reporte del turno cerrado del 10/12/2026, muestra el mismo «Ingreso» de S/ 400.00 y la misma fila del abono en «Abonos de pedidos por cobrar».
41. Al cerrar la caja con un pedido «Pago parcial», el aviso de pedidos sin cobrar no lo lista. Solo lista los de Para llevar y Delivery, como hoy.
42. En un turno con una venta de Nueva venta de S/ 80.00 en efectivo que luego se anula y un abono de S/ 400.00 en efectivo: «Pago en efectivo» e «Ingreso» suman S/ 400.00, la venta aparece en «Ventas» con «Venta anulada» y no suma, y la comprobación da 400.00 = 0.00 + 400.00. Una empresa sin la integración ve exactamente los mismos totales de cierre que antes del despliegue.
43. Un cajero abre una venta saldada desde el reporte de su turno en Caja chica: la flecha del detalle dice «Volver a Caja chica» y vuelve al reporte. Un vendedor que abre por enlace directo un pedido ya pagado ve «Volver a Caja chica», nunca «Volver a Ventas». Un mozo que abre el enlace de un pedido inexistente ve «No encontramos este pedido» con «Volver a Mesas».
44. Un abono de S/ 400.00 por la mañana y una revisión por la tarde que deja el total en S/ 400.00, emitido en el mismo turno: la fila de «Ventas» dice «Cobrado en este turno S/ 400.00 · Abonos anteriores S/ 0.00», el abono no aparece en «Abonos de pedidos por cobrar» e «Ingreso» suma S/ 400.00 una sola vez.

Estados especiales y anulación de abonos:

45. Con S/ 400.00 pagados, la integración envía una revisión con total S/ 350.00: se acepta, y la lista muestra «Pagado de más: S/ 50.00» sin **Cobrar** y con el aviso de no entregar dinero. Un intento de cobro desde una pantalla abierta antes responde «Este pedido tiene pagado de más S/ 50.00 y no se puede cobrar».
46. Una revisión posterior de ese pedido con total S/ 500.00 lo devuelve a «Pago parcial» con Saldo S/ 100.00.
47. Con S/ 400.00 pagados en un turno anterior, una revisión con total S/ 400.00 deja el pedido «Por emitir comprobante», con **Emitir comprobante**. Con caja abierta, el cajero elige «Boleta» y emite: se emite una boleta por S/ 400.00 sin registrar un pago, el stock se descuenta, el pedido pasa a «Pagado» y sale de la lista. El reporte del turno abierto lista la venta con «Cobrado en este turno S/ 0.00 · Abonos anteriores S/ 400.00», y la fecha de venta es la de la emisión.
48. Un pedido creado por la integración con total S/ 0.00 aparece como «Por emitir comprobante». En modo emisión, «Boleta» y «Factura» están deshabilitadas con «Un comprobante electrónico no puede ser de S/ 0.00», y se cierra con «Nota de venta».
49. Un abono de S/ 150.00 se registró cuando entraron S/ 115.00. Con la caja abierta, el cajero pulsa **Anular abono**, escribe «monto mal digitado» y confirma. El abono queda con la etiqueta «Anulado», «Anulado por …», la fecha y el motivo, en el detalle y en «Abonos de pedidos por cobrar» del turno. Sale de «Pago en efectivo» y de «Ingreso», y el saldo se recalcula. Luego el cajero registra el abono de S/ 115.00.
50. Un vendedor no ve **Anular abono**, y un intento fuera de la pantalla se rechaza.
51. Un abono de S/ 115.00 cuya caja ya se cerró no muestra **Anular abono**: muestra «Caja cerrada: no se puede anular» y **¿El monto está mal?**, que abre «La caja de este abono ya se cerró y no se puede corregir desde el ERP. Antes de cobrar el saldo, confirma con el cliente cuánto pagó. Si el monto está mal, no cobres el saldo y avisa al administrador». Un intento de anularlo fuera de la pantalla responde lo mismo y el abono sigue vigente.
52. Con un motivo de 5 caracteres, **Anular abono** responde «Escribe el motivo (al menos 10 caracteres)» y el abono sigue vigente.
53. Un pedido «Por emitir comprobante» lleva 5 «Limonada» y hay 2 en stock: **Emitir comprobante** no emite nada y el cajero ve «No hay stock suficiente de Limonada (disponible 2, se necesitan 5). Registra un «Nuevo ajuste» de tipo «Incremento» en Movimientos de stock y vuelve a emitir el comprobante».
54. «Pedidos por cobrar» tiene un «Pago parcial» con saldo S/ 578.00 y pagado S/ 400.00, un «Por emitir comprobante» con pagado S/ 400.00 y un «Pagado de más» con S/ 50.00 de más. El resumen muestra «Saldo por cobrar S/ 578.00 · 1 pedido», «Abonos recibidos sin saldar S/ 800.00» y «Pagado de más S/ 50.00 · 1 pedido». La columna «Saldo» muestra S/ 578.00, S/ 0.00 y «—».
55. Un cajero pulsa **Cobrar** en un pedido con un abono de una caja ya cerrada: la pantalla de cobro muestra «Este pedido tiene abonos de cajas ya cerradas. Confirma con el cliente lo pagado antes de cobrar» y deja cobrar.
56. Un usuario de cocina abre el enlace de un pedido existente: ve «No encontramos este pedido» con «Volver a Mesas».

## Preguntas decididas por la revisión

Estas decisiones las tomó la puerta de revisión del flujo de implementación, no el founder. Se conservan hasta que el founder apruebe el pull request final.

1. **¿Cómo se corrige un abono registrado por error (se registraron S/ 150.00 y entraron S/ 115.00)?**
   - **Respuesta:** opción (1), **Anular abono**, con agregados:
     - el motivo es obligatorio, de al menos 10 caracteres;
     - solo pueden hacerlo administrador y cajero;
     - solo mientras el pedido no esté «Pagado» y la caja del abono siga abierta;
     - el abono anulado queda visible con la etiqueta de texto «Anulado», quién, cuándo y por qué, también en «Abonos de pedidos por cobrar» del turno;
     - tiene sus cuatro resultados y sus criterios de aceptación;
     - en un pedido «Pagado de más» corrige un error de digitación, no sirve para devolver dinero.
   - **Quién lo decidió:** el revisor de producto y el revisor de UX/UI de la ronda 1, de acuerdo entre ellos, consolidado por el coordinador. Las rondas 2 y 3 lo confirmaron.
   - **Razón:** es el patrón de corrección de la guía: anular y registrar otro, conservando quién, cuándo y por qué. No toca turnos ya cerrados ni devoluciones, que el founder dejó fuera. Excluir al vendedor cierra el riesgo de que anule un abono para quedarse con el efectivo.
   - **Caso que la decisión deja fuera, cerrado en la ronda 2 (revisor de producto):** un abono mal registrado que se descubre con su caja ya cerrada no se anula. El detalle y la pantalla de cobro avisan que se confirme lo pagado y no se cobre el saldo en disputa, y que se avise al administrador. El riesgo queda en «Fuera de esta versión», con la tarea de devoluciones y ajustes como punto de encuentro.
   - **Alternativas descartadas:** (2) que solo el administrador anule, en cualquier caja, porque cambia el cierre de turnos ya cuadrados; (3) no permitir corrección, porque deja una diferencia de caja, justo el problema que esta definición resuelve.

2. **¿La entrada «Pedidos por cobrar» se muestra en el menú de todas las empresas?** (objeción a una decisión de rutina)
   - **Respuesta:** no. Aparece solo en la empresa configurada de la integración o cuando la empresa tiene al menos un pedido por cobrar. Se mantiene la decisión del founder de tener la pantalla en el menú.
   - **Quién lo decidió:** el revisor de producto y el revisor de UX/UI de la ronda 1, de acuerdo entre ellos, consolidado por el coordinador.
   - **Razón:** la integración opera sobre una sola empresa y el ERP no crea otros pedidos sin sesión. Sin esta regla, todos los demás negocios cargarían una entrada vacía para siempre en el menú de cajeros y vendedores, contra el principio 3 de PRODUCT.md.
   - **Alternativas descartadas:** mostrarla siempre a quienes pueden cobrar (deja una entrada vacía en todos los restaurantes); quitarla del menú y llegar solo por enlace (contradice la decisión del founder).

3. **¿El selector se abre para un producto cuyos únicos modificadores activos son «Siempre incluido»?** (objeción a una decisión de rutina)
   - **Respuesta:** no. El producto se agrega directamente con esos modificadores, sin abrir el selector.
   - **Quién lo decidió:** el revisor de producto y el revisor de UX/UI de la ronda 1, de acuerdo entre ellos, consolidado por el coordinador.
   - **Razón:** no hay nada que elegir, y abrir el selector suma un toque en cada venta de ese producto durante el servicio.
   - **Alternativa descartada:** abrir el selector para cualquier producto con un modificador activo, como dice el contrato en general (`docs/modificadores.md` §8). Mostraría un diálogo sin decisiones.

**Sugerencias de la revisión que no se aplicaron:**

- **Unificar en un solo texto la insignia y el rechazo de lo gestionado** (UX/UI r1, S13). El contrato cerrado fija esos textos («Gestionado por <nombre>», «Lo administra una integración externa», `docs/modificadores.md` §3 y §8), así que se conservan.
- **Alinear la consulta de abonos del borrador técnico con la regla de producto** (producto r3, nota 2). No se aplica aquí porque es una nota para el borrador técnico. La regla de producto, que es la correcta, ya dice que los abonos vigentes de un pedido pagado en el mismo turno no se listan en «Abonos de pedidos por cobrar».

## Diferidos con riesgo real

Detallados en «Fuera de esta versión». El founder decide si pide su tarea; no se crean sin que lo pida.

- Corregir un abono mal registrado cuya caja ya se cerró: riesgo de cobro doble o de un pedido que no se puede saldar. Punto de encuentro: la tarea de devoluciones y ajustes.
- Devolver lo pagado de más y emitir su comprobante: el pedido «Pagado de más» no se cobra ni se factura, y una devolución en mano no queda en el cierre.
- Anular un pedido gestionado y corregir su comprobante: un pedido abandonado queda por cobrar para siempre, y un comprobante con RUC o tipo equivocado no tiene nota de crédito desde el ERP.
- Que el administrador tome control de lo gestionado cuando la integración se retire.
- Abonos sin comprobante: riesgo tributario que debe confirmar el contador.
- Boleta de más de S/ 700.00 sin identificar al comprador: posible rechazo del proveedor de facturación, sin pago registrado.

## Decisiones de rutina aceptadas por la revisión

Se presentaron como «Decidido salvo objeción». La revisión las aceptó, con las dos objeciones de arriba ya incorporadas.

- El catálogo de modificadores vive en Configuración → «Modificadores», como lista apilada con orden alfabético, y lo usan administrador y cajero.
- El nombre de un modificador es único entre los activos del ERP.
- Un modificador «Con opciones» necesita al menos dos opciones activas, y desactivar una opción no puede dejar el mínimo por encima de las activas.
- La cantidad por opción tiene un máximo de 10 (valor inicial, ajustable).
- Desactivar un modificador conserva sus asignaciones.
- La asignación se hace solo desde la ficha de producto y se guarda con **Guardar producto**. Las asignaciones gestionadas van primero y bloqueadas.
- El aviso de precio negativo en la ficha no impide guardar; la regla se aplica al vender.
- El selector se abre cuando hay algo que elegir. Un modificador opcional de elección única ofrece «Ninguna». El pie con la acción queda fijo.
- Editar una línea no enviada se hace con el botón **Editar opciones**, no tocando la línea.
- La nota del selector se llama «Nota para cocina o barra», como en el borrador de mesa, y no existe en Nueva venta.
- Al sumar líneas con notas distintas, las notas se unen con « · » y se avisa antes de agregar.
- En todas las superficies, los modificadores van en sublíneas con «·» y el signo va en el importe, nunca en el nombre. La comanda siempre muestra la cantidad cuando es mayor que 1 y nunca muestra costos.
- El texto del ítem del comprobante se acorta con «…» solo en el comprobante electrónico.
- «Pedidos por cobrar» lista solo pedidos creados por la integración, sin sesión ni comprobante y no anulados ni completados. Los más antiguos van primero, 20 por página, con un resumen de saldo por cobrar y abonos sin saldar.
- El identificador de un pedido sin comprobante es su referencia completa: «Pedido web-1001».
- En el detalle, el bloque «Pagos» reemplaza a la tabla «Método de pago / Monto» y solo lo ven los roles que pueden ver pagos.
- La pantalla de cobro pone «Monto a cobrar» primero y «Comprobante» al final. El pie muestra el importe que se cobra ahora, nunca el total del pedido.
- Los botones son **Registrar abono · S/ X** y **Confirmar pago · S/ X**, y en duda se usa **Consultar estado del pago**, como en la mesa.
- Si la integración cambia el total durante un cobro, el monto escrito no cambia solo: se ofrece **Usar el saldo**.
- Cada pago va a la caja abierta en el momento del cobro.
- En el reporte del turno, los totales por medio de pago e «Ingreso» suman lo de hoy (sin las ventas anuladas) más los abonos vigentes y los pagos que saldan pedidos por cobrar.
- La flecha del detalle vuelve al origen (Pedidos por cobrar, Caja chica o Ventas). Por enlace directo, cada rol va a una pantalla que puede abrir.
- Un abono de una caja cerrada no se anula: el detalle avisa que no se cobre el saldo en disputa y se avise al administrador.
- La boleta de más de S/ 700.00 sigue como hoy, sin exigir datos del comprador.
- «Pedidos por cobrar» no se actualiza sola: muestra la hora de carga y **Actualizar**. Sus filas no llevan la insignia de la integración.
- La sección «Ventas» del reporte muestra «Cobrado en este turno» y «Abonos anteriores», y la nueva sección «Abonos de pedidos por cobrar» lista los abonos del turno.
- La utilidad de una venta cuenta en el turno donde se paga.
- El stock se descuenta al saldar o al emitir, nunca con los abonos. Si falta stock, la salida es un «Nuevo ajuste» de tipo «Incremento» en Movimientos de stock.
- «Por emitir comprobante» se cierra con **Emitir comprobante**, sin pago. Requiere caja abierta, lo hacen los roles que pueden cobrar, y la venta cae en ese turno y esa fecha. Un pedido de S/ 0.00 solo se cierra con «Nota de venta».
- Un pedido sin vendedor sigue sin vendedor al cobrar.
- El aviso de pedidos sin cobrar del cierre de caja sigue listando solo Para llevar y Delivery.
- Los pedidos gestionados no admiten ninguna edición desde el ERP.
- Se resuelven en la arquitectura: el límite exacto de caracteres del ítem del comprobante, cómo se calcula el aviso de precio negativo, cómo se detecta un cambio concurrente en el panel de modificador y cómo Nueva venta compara su total con el del servidor.
- El resumen de «Pedidos por cobrar» separa el saldo por cobrar, los abonos sin saldar y lo pagado de más.
- Un abono queda clasificado en el turno en que se registra; un turno cerrado no cambia cuando el pedido se salda después.
- La pantalla de cobro avisa cuando el pedido tiene abonos de cajas ya cerradas.
- Un producto no puede tener dos modificadores con el mismo nombre, aunque uno sea gestionado.
