# Pedidos por cobrar

Cómo el ERP cobra en partes, con abonos y saldo, los pedidos que crea la integración externa y que no tienen sesión de mesa. Cubre la pantalla «Pedidos por cobrar», la pantalla de cobro con abonos, la emisión del comprobante, la anulación de un abono, el reporte del turno y lo que el ERP no permite hacer con esos pedidos.

Documentos relacionados: [`api-integraciones.md`](api-integraciones.md) (cómo la integración crea y revisa los pedidos), [`modificadores.md`](modificadores.md) (líneas con modificadores y descripción) y [`cobro-de-mesas.md`](cobro-de-mesas.md) (la pantalla de cobro que esta reutiliza).

El ERP no conoce el dominio de ningún cliente. Los ejemplos usan datos ficticios: el pedido «web-2042» de «Rosa Quispe», por S/ 978.00, creado por una integración llamada «Tienda Web».

## Qué es un pedido por cobrar

Un pedido está «por cobrar» si cumple todas estas condiciones:

- lo creó la integración (tiene referencia externa, `Order.externalRef`);
- no está anulado ni completado;
- no tiene sesión de mesa;
- no tiene comprobante emitido.

Es un solo predicado (`collectibleOrderWhere`, en `src/order/collectible.ts`) que usan la lista, el cobro, la emisión y la anulación de abonos. Razón: con un único predicado, lo que la lista muestra es exactamente lo que el servidor deja cobrar.

Hoy solo la integración crea pedidos sin sesión para cobrarlos después. Por eso ningún pedido creado en el ERP entra en esta pantalla: los históricos completados con estado de pago «Pendiente», los anulados, los de Nueva venta y los de sesiones quedan fuera, y nada que ya se cobró se puede volver a cobrar. El servidor rechaza el cobro de cualquier otro pedido con «Este pedido no está por cobrar». Los pedidos con sesión (mesa, Para llevar, Delivery) se siguen cobrando completos desde su sesión.

## Estados

El estado de pago visible se **deriva** del total y de los pagos vigentes, no se guarda. Razón: una revisión de la integración o la anulación de un abono cambian la relación entre total y pagado sin pasar por el cobro. La base guarda `paymentStatus` como `PENDING`, `PARTIAL` o `PAID`; «Pagado de más» y «Por emitir comprobante» solo existen derivados. El estado del pedido («Anulado», «Completado») va aparte.

| Estado | Significado | Qué se puede hacer |
| --- | --- | --- |
| «Pendiente» | Sin pagos vigentes y con saldo mayor que cero | Cobrar un abono o el total |
| «Pago parcial» | Con pagos vigentes y saldo mayor que cero | Cobrar otro abono o el saldo; anular un abono |
| «Pagado de más» | Lo pagado supera el total (una revisión bajó el total) | Nada se cobra ni se emite; solo anular un abono mal digitado |
| «Por emitir comprobante» | Lo pagado es igual al total y no hay comprobante, incluido un pedido creado con total S/ 0.00 | **Emitir comprobante**; anular un abono, si lo hay |
| «Pagado» | Pagos vigentes iguales al total, con comprobante emitido | Reimprimir. Sale de «Pedidos por cobrar» y aparece en Ventas |

Transiciones:

```text
creación total > 0 ─▶ Pendiente ─abono─▶ Pago parcial ─pago que salda─▶ Pagado (comprobante, pedido completado)
creación total = 0 ─▶ Por emitir comprobante ─Emitir comprobante─▶ Pagado
Pago parcial ─revisión─▶ Pago parcial | Pagado de más | Por emitir comprobante
Pago parcial ─anular abono─▶ Pendiente | Pago parcial | Por emitir comprobante
Pagado de más ─revisión o anular abono─▶ Pagado de más | Por emitir comprobante | Pago parcial
Por emitir comprobante ─revisión o anular abono─▶ Pago parcial | Pendiente | Pagado de más
```

«Pagado» es final: una revisión de la integración sobre un pedido con comprobante se rechaza (`409 PEDIDO_CON_COMPROBANTE`) y en el ERP no cambia nada.

**Saldo** = total − pagos vigentes. Un pago vigente es uno no anulado (`voidedAt` nulo). Ejemplo: total S/ 978.00 con abonos de 400.00 y 200.00 deja un saldo de S/ 378.00. Todo saldo, total de caja, resumen y reporte suma solo pagos vigentes (`currentPaymentWhere`, en `src/order/current-payments.ts`), y todo importe se calcula con `Prisma.Decimal`, nunca con `number`. Razón: con abonos de 100.10 y 200.20 sobre 978.00, el saldo debe ser exactamente 677.70 para que un pago de 677.70 salde el pedido.

## Pantalla «Pedidos por cobrar»

**Menú.** La entrada «Pedidos por cobrar» va en el menú principal, después de «Ventas», para quienes pueden cobrar (permiso `payments:create`: administrador, cajero y vendedor). Se muestra solo si la empresa es la configurada en `INTEGRATION_COMPANY_ID` o si tiene al menos un pedido por cobrar. Razón: la integración opera sobre una sola empresa y el ERP no crea otros pedidos sin sesión; sin esta regla, todos los demás negocios cargarían una entrada vacía para siempre. Se descartó mostrarla siempre a quienes cobran (entrada vacía en todos los restaurantes) y quitarla del menú (el founder decidió tenerla ahí).

**Resumen arriba de la lista.** Responde cuánto falta cobrar y cuánto entró que todavía no es venta. Solo cuentan pagos vigentes.

- «Saldo por cobrar S/ 3,450.00 · 7 pedidos»: suma y cuenta el saldo de los pedidos «Pendiente» y «Pago parcial». Los «Pagado de más» y «Por emitir comprobante» no suman ni cuentan, así que un saldo negativo nunca baja la cifra.
- «Abonos recibidos sin saldar S/ 1,200.00»: suma lo pagado en los pedidos «Pago parcial» y «Por emitir comprobante». Es dinero que se volverá venta al saldarse o al emitir.
- «Pagado de más S/ 50.00 · 1 pedido»: solo si hay alguno, aparte, con el texto auxiliar «Dinero recibido de más; no se volverá venta hasta resolverse».

**Lista.**

- En escritorio, columnas «Pedido» (la referencia completa, nunca truncada), «Cliente» («Sin cliente» si falta), «Vendedor» («Sin vendedor asignado» si falta), «Creado» (fecha en America/Lima), «Total», «Pagado», «Saldo» (cifras tabulares a la derecha) y «Estado» (texto e ícono).
- El saldo de un pedido «Por emitir comprobante» es «S/ 0.00»; el de un «Pagado de más» es «—», porque el monto ya va en su estado («Pagado de más: S/ 50.00»).
- Las filas no llevan la insignia de la integración, porque todos los pedidos de la lista son gestionados; la insignia va en el detalle.
- La referencia es un enlace al detalle; tocar el resto de la fila también lo abre. En el celular cada pedido es una tarjeta con referencia, cliente, saldo, estado y acción.
- Búsqueda por cliente (nombre o documento) o referencia; filtro «Todos», «Pendiente», «Pago parcial», «Pagado de más» y «Por emitir comprobante».
- Los más antiguos primero, porque son los que más esperan. 20 por página, con paginación en escritorio y **Cargar más** en el celular.

**Acción de cada fila.** «Pendiente» y «Pago parcial»: **Cobrar**. «Por emitir comprobante»: **Emitir comprobante**. «Pagado de más»: sin acción, con la línea «No cobrar · avisa al administrador».

**Estados de la pantalla.** Cargando: filas de espera con el resumen y la cabecera visibles. Vacía: «No hay pedidos por cobrar. Aquí aparecen los pedidos de Tienda Web pendientes de pago o de comprobante» (sin nombre configurado: «… los pedidos de la integración externa …»). Sin resultados: «No hay pedidos por cobrar que coincidan con «Quispe»», con **Limpiar búsqueda**. Error: «No se pudieron cargar los pedidos por cobrar», con **Reintentar**; nunca se muestra como lista vacía.

**Actualización.** La lista no cambia sola: bajo el resumen se lee «Actualizado a las 10:40», con **Actualizar**, y al volver del detalle o del cobro recarga conservando búsqueda, filtro y posición. Cobrar, emitir y anular releen y validan en el servidor, así que una lista desactualizada nunca registra sobre un saldo viejo. Razón: una suscripción en tiempo real recargaría la lista y su resumen en todos los clientes abiertos con cada venta del POS.

## Detalle del pedido

El detalle es el de todos los pedidos (`/dashboard/orders/<id>`), con estas reglas:

- **Identificador.** Un pedido sin comprobante se titula con su referencia completa: «Pedido web-2042». Con comprobante, con su tipo, serie y número, como siempre. Sin comprobante ni referencia: «Pedido del 10/12/2026 10:40».
- **Junto al identificador**, el estado de pago con texto e ícono. Si el pedido es gestionado, la insignia de la integración y, cuando una revisión cambió sus líneas, «Actualizado por Tienda Web el 12/12/2026 10:40» (`Order.revisedAt`).
- **Fechas.** «Creado» y, cuando está pagado, «Fecha de venta»: la del pago que salda o la de la emisión. La «Fecha de venta» solo se muestra en pedidos con referencia externa ya pagados; las demás ventas muestran su fecha como siempre.
- **Bloque «Pagos».** Cada pago con fecha y hora, medio, monto y quién lo cobró; debajo, «Total», «Pagado» y «Saldo». Un abono anulado sigue en la lista con la etiqueta «Anulado», «Anulado por Ana Torres el 12/12/2026 10:40 · Motivo: monto mal digitado» y su monto atenuado, sin sumar a «Pagado». Si el usuario que anuló se borró, la línea queda sin el nombre. Solo lo ven los roles con `payments:read` (administrador, cajero y vendedor); mozo, cocina y barra no ven pagos, saldos ni **Cobrar**.
- **Acción principal según el estado:** **Cobrar**, **Emitir comprobante** o, en «Pagado de más», el aviso completo: «La revisión dejó el total por debajo de lo pagado. No entregues dinero desde la caja: la devolución todavía no se registra en el ERP. Avisa al administrador».
- **Anular abono** aparece en cada abono vigente si quien mira es administrador o cajero, el pedido no está pagado y la caja de ese abono sigue abierta.
- **Abono de una caja ya cerrada:** sin **Anular abono**. Debajo del monto, «Caja cerrada: no se puede anular» y el enlace **¿El monto está mal?**, que abre: «La caja de este abono ya se cerró y no se puede corregir desde el ERP. Antes de cobrar el saldo, confirma con el cliente cuánto pagó. Si el monto está mal, no cobres el saldo y avisa al administrador».
- **Lo que no se ofrece:** un pedido gestionado nunca muestra **Anular venta** ni controles para editar líneas, cantidades, precios o descuentos. El texto auxiliar dice «Las líneas de este pedido las administra Tienda Web».

**Volver.** La flecha lleva a la pantalla de origen y conserva su búsqueda y posición: «Volver a Pedidos por cobrar», «Volver a Caja chica» (desde el reporte del turno o el aviso del cierre) o «Volver a Ventas». Sin origen conocido (enlace directo), lleva a una pantalla que el rol puede abrir: «Volver a Pedidos por cobrar» si el pedido está por cobrar y el rol cobra; si no, el administrador a Ventas, cajero y vendedor a Caja chica, el mozo a Mesas, y «Ir al inicio» si la empresa no tiene restaurante y el rol no tiene ninguno de esos destinos. Lo decide la función pura `resolveOrderDetailExit`.

**Pedido inexistente, de otra empresa o sin permiso.** «No encontramos este pedido», con el botón de la flecha según el rol. La respuesta es la misma para un pedido inexistente y para uno de otra empresa. Cocina y barra no tienen `orders:read`: llegan al detalle (el proxy deja pasar la ruta de un solo segmento bajo `/dashboard/orders/`) pero ven «No encontramos este pedido» con «Volver a Mesas», sin que el layout lea la caja, sus pedidos ni sus documentos. Razón: un enlace a un pedido compartido en cocina no debe mostrar la lista de ventas del turno.

## Pantalla de cobro

Reutiliza la pantalla de cobro de la mesa, con los mismos medios (efectivo, tarjeta, Yape / Plin y combinado) y las mismas reglas de [`cobro-de-mesas.md`](cobro-de-mesas.md), aplicadas al monto que se cobra en lugar del total. No ofrece «Cobro en caja». Razón: un solo flujo de cobro que mantener; la división de cuenta de una mesa solo tendrá que agregar la opción de abonar.

| Lugar | Abono (monto menor que el saldo) | Pago que salda |
| --- | --- | --- |
| Cabecera | «Pedido web-2042» · «Cobro del pedido» | Igual. Tras el pago: «Pedido pagado» |
| Flecha | «Volver a Pedidos por cobrar» si se entró desde la lista; «Volver al pedido» si se entró desde el detalle | Igual |
| Bloque de revisión | «Revisar pedido» · «Saldo pendiente» | Igual |
| Líneas | Como en el detalle: descripción, modificadores y cantidades | Igual |
| Resumen | «Total del pedido S/ 978.00», «Pagado S/ 400.00» y, en grande, «Saldo S/ 578.00» | Igual |
| Formulario | «Pago». Primer campo «Monto a cobrar · S/», precargado con el saldo | Igual |
| Medio de pago | Debajo del monto. El efectivo recibido cubre el monto y el vuelto se calcula sobre él; el combinado suma el monto y «Por asignar» queda en S/ 0.00 | Igual |
| «Comprobante» | Último bloque, contraído: «Comprobante: se emite con el pago que salda el pedido» | Se despliega hacia abajo con el tipo y los datos del cliente del pedido precargados |
| Vendedor | «Vendedor: Ana Torres» o «Sin vendedor asignado», sin cambio | Igual |
| Pie fijo | «Abono · Efectivo», «S/ 400.00» y «Saldo después del abono: S/ 178.00» | «Pago final · Yape / Plin», «S/ 578.00» y «Salda el pedido» |
| Botón | **Registrar abono · S/ 400.00** | **Confirmar pago · S/ 578.00** |

El pie muestra siempre el importe que se cobra ahora, nunca el total del pedido.

- En el celular se mantienen los dos pasos: «Revisar pedido», **Continuar al pago** y el formulario, con «Monto a cobrar» primero.
- Junto a «Monto a cobrar», una línea dice qué hará el pago: «Es un abono: no emite comprobante ni descuenta stock» o «Salda el pedido: se emitirá el comprobante y se descontará el stock». El cambio se anuncia a lectores de pantalla.
- Al desplegarse o contraerse «Comprobante» solo cambia lo que está debajo, nunca los controles de pago bajo el dedo. Lo escrito en «Comprobante» se conserva si el monto baja a un abono y vuelve al saldo.
- Si el pedido tiene abonos de cajas ya cerradas, sobre «Monto a cobrar» aparece un aviso que no bloquea: «Este pedido tiene abonos de cajas ya cerradas. Confirma con el cliente lo pagado antes de cobrar». Razón: que la confirmación no dependa de que el primer cajero avise.
- Sin caja abierta: «Abre la caja para cobrar», con un enlace a Caja chica, y la acción deshabilitada.
- Tras un abono, la pantalla «Abono registrado» con monto, medio y saldo restante; acción principal **Volver a Pedidos por cobrar**, secundaria **Ver pedido**. No se imprime nada.
- Tras el pago que salda, «Pago confirmado» con **Volver a Pedidos por cobrar** como acción principal e **Imprimir Comprobante** como secundaria.

**Modo emisión** («Por emitir comprobante»). La misma pantalla sin «Monto a cobrar» ni medio de pago; en el celular, un solo paso. El resumen muestra «Saldo S/ 0.00», «Comprobante» viene desplegado, el pie dice «Sin monto por cobrar» y el botón es **Emitir comprobante · S/ 978.00**, con el total del comprobante. Al terminar, «Comprobante emitido». Un pedido de total S/ 0.00 solo admite «Nota de venta»: «Boleta» y «Factura» aparecen deshabilitadas con «Un comprobante electrónico no puede ser de S/ 0.00».

## Reglas del cobro

| Aspecto | Regla | Razón |
| --- | --- | --- |
| Monto | Mayor que S/ 0.00 y no mayor que el saldo. Un monto menor que el saldo es un abono; igual al saldo, el pago que salda | Nunca se cobra de más ni dos veces el mismo saldo |
| Caja | Cada pago va a la caja abierta en el momento del cobro (en restaurantes, la abierta de la empresa; en el resto, la del usuario), no a la del día en que se creó el pedido. Sin caja abierta no se cobra ni se emite | El dinero cuenta en el turno en que entró |
| Comprobante | Se emite solo con el pago que lleva el saldo a cero, o con **Emitir comprobante** cuando el saldo ya es cero, en la misma transacción y por el total del pedido. El tipo y los datos del cliente se eligen ahí; la factura exige RUC | Un abono nunca emite comprobante (decidido por el founder y por el contrato) |
| Si el comprobante falla | El pago que salda, o la emisión, no se registra; el cajero vuelve con lo escrito intacto y el motivo | Nunca queda un pago sin su comprobante |
| Vendedor | El vendedor del pedido no cambia al cobrar. Un pedido sin vendedor sigue sin vendedor y aparece en «Ventas por vendedor» bajo «Sin vendedor asignado». Quién registró cada pago queda en ese pago | El vendedor lo fijó la integración; el cajero no lo reemplaza |
| Cliente | El cliente del pedido no cambia. Lo escrito como datos del comprobante va en el cliente del comprobante (`Document.customerId`), que el comprobante electrónico, la impresión y el PDF usan cuando existe. El formulario precarga el documento, el nombre y la dirección del cliente del pedido; si no cambian, o si la dirección queda vacía, el comprobante usa ese mismo cliente y no se crea otro | El cobro no debe cambiar el cliente que envió la integración. Se descartó sobrescribir `Order.customerId`, como hace el cobro de mesa |
| Stock | Se descuenta con el pago que salda o con la emisión, en la misma transacción que el comprobante. Un abono no mueve ni revisa stock | La venta existe al saldarse |
| Falta stock | El pago que salda, o la emisión, no se registra y los abonos siguen intactos. El cajero ve «No hay stock suficiente de Limonada (disponible 2, se necesitan 5). Registra un «Nuevo ajuste» de tipo «Incremento» en Movimientos de stock y vuelve a cobrar» (al emitir: «… y vuelve a emitir el comprobante»). Quien no puede mover stock ve «… Pide a un cajero o administrador que registre el ajuste» | Las líneas de un pedido gestionado no se editan, así que el ajuste de stock es la única salida |
| Venta | El pedido cuenta en Ventas y en el Dashboard solo al quedar pagado, por su total, con la fecha del pago que salda o de la emisión (`Order.paidAt`). Un pedido «Pago parcial» todavía no es venta | Decidido por el founder. Se descartó la fecha del primer pago (contaría el día del primer abono) y la de creación |
| Pedido saldado | Queda pagado, completado, con `paidAt` y en la caja del pago que salda o de la emisión | La venta y su utilidad caen en el turno donde se paga |
| Revisión con abonos | Se acepta; el saldo pasa a ser el nuevo total menos lo pagado | Contrato de la API |
| «Pagado de más» | No se cobra ni se emite; el cajero ve el aviso | No existe la devolución en el ERP (ver «Lo que el ERP no hace») |
| «Por emitir comprobante» | Se cierra con **Emitir comprobante** sin registrar un pago. Lo hacen los roles que cobran, con caja abierta; la venta cae en ese turno y esa fecha | Lo pagado ya cubre el total |
| Abonos | No imprimen constancia ni recibo y nunca emiten comprobante | Decidido por el founder; se reconsidera si los clientes lo piden |
| Aislamiento | Un pedido de otra empresa no aparece en la lista, y su detalle o su cobro responden como si no existiera | Aislamiento por `companyId` |

### Cuando el cobro no se registra

El servidor decide con lo que vio el cajero (total y saldo) y la primera condición que aplica gana:

| Orden | Situación | Qué ve el cajero |
| --- | --- | --- |
| 1 | El pedido ya está pagado / no está por cobrar | «Este pedido ya está pagado», con un enlace al comprobante / «Este pedido no está por cobrar» |
| 2 | Lo pagado supera el total | «Este pedido tiene pagado de más S/ 50.00 y no se puede cobrar», aunque la pantalla se abrió antes de la revisión |
| 3 | Saldo cero y monto mayor que cero | «Este pedido ya no tiene saldo. Emite su comprobante», con **Emitir comprobante** |
| 4 | El total cambió | «El total del pedido cambió a S/ 1,021.00. El saldo ahora es S/ 621.00». Si iba a saldar: «S/ 578.00 ahora sería un abono. Para saldar, cobra S/ 621.00», con **Usar el saldo S/ 621.00**. En emisión: «… Ahora tiene saldo S/ 43.00», con **Cobrar**. El monto escrito no cambia solo |
| 5 | Mismo total, otro saldo (otro cobro o una anulación) | «El saldo cambió a S/ 178.00» |
| 6 | Monto fuera de rango | «El monto debe ser mayor que S/ 0.00 y no mayor que el saldo (S/ 578.00)» |
| 7 | Falta el comprobante al saldar o emitir / total cero con boleta o factura | «Elige el comprobante para cerrar la venta» / «Un comprobante electrónico no puede ser de S/ 0.00» |
| 8 | Sin caja, medio de pago inválido, falta stock, no se pudo verificar el stock, falla el comprobante | «Abre la caja para cobrar», el mensaje del medio, el de stock, «No se pudo verificar el stock de un producto del pedido…» o «No se registró el pago: no se pudo generar el comprobante (motivo)» |

No hay versión del pedido: el total y el saldo vistos bastan para elegir el mensaje. Razón: la fecha de modificación del pedido cambia con cada abono y anulación, y compararla haría inalcanzable «El saldo cambió».

**Sin respuesta.** Cada intento de cobro lleva un identificador generado en el navegador (`collectionId`) que queda en sus pagos, con unicidad por pedido, intento y medio. Si el servidor no responde, la pantalla muestra «No sabemos si el pago se registró. Consulta antes de volver a cobrar», con **Consultar estado del pago**, y bloquea **Cobrar** y **Emitir comprobante** de ese pedido. Consultar o repetir con el mismo identificador devuelve lo registrado y nunca crea otro pago; la búsqueda va acotada al pedido y a la empresa. Una emisión no deja pago: su reenvío responde «ya pagado» con el comprobante, que la pantalla muestra como «Comprobante emitido» («No sabemos si el comprobante se emitió…», con **Consultar estado del comprobante**). Si el cajero cierra el navegador, el detalle muestra lo que quedó registrado.

**Sin conexión.** «No se pudo enviar. No se registró ningún pago ni comprobante»; reintentar es seguro. **Impresora.** Si falla tras saldar o emitir, el pago y el comprobante siguen confirmados y se reintenta con **Imprimir Comprobante**. **SUNAT.** El envío pendiente o fallido se ve en el comprobante, como en cualquier venta.

## Anular un abono

Corrige un abono mal registrado (se registraron S/ 150.00 y entraron S/ 115.00): se anula con motivo y se registra el correcto. No es una devolución.

| Regla | Razón |
| --- | --- |
| Solo administrador y cajero (permiso `payments:update`, el único permiso nuevo) | Que un vendedor no anule un abono para quedarse con el efectivo. Se descartó reusar `payments:create` (lo tiene el vendedor) y `orders:update` (lo tienen roles que no deben anular) |
| Motivo obligatorio, de 10 a 200 caracteres | Queda quién, cuándo y por qué |
| Solo mientras el pedido no esté «Pagado» y la caja del abono siga abierta | Un turno ya cuadrado no cambia. Se descartó que el administrador anule en cualquier caja |
| El abono no se borra: queda con la etiqueta «Anulado», quién, cuándo y el motivo, en el detalle y en «Abonos de pedidos por cobrar» del turno | Patrón de corrección: anular y registrar otro, conservando la traza |
| El abono anulado sale de los totales del turno y de lo pagado; el saldo se recalcula | Solo cuentan pagos vigentes |
| En un pedido «Pagado de más» funciona igual, pero solo para corregir un error de digitación; el dinero sigue en la caja | No existe la devolución |

El diálogo se titula «¿Anular el abono de S/ 150.00?», con el texto «El abono sale de los totales del turno y el saldo vuelve a S/ 728.00. No registra una devolución: úsalo solo para corregir un abono mal registrado» (en «Pagado de más»: «… y lo pagado baja a S/ 250.00. No registra una devolución ni saca dinero de la caja: úsalo solo para corregir un abono mal digitado»), el campo «Motivo» y los botones **Anular abono** y **Conservar abono**.

| Resultado | Qué ve el usuario |
| --- | --- |
| Éxito | El abono con «Anulado» y el aviso «Abono anulado · Saldo S/ 728.00» |
| Motivo corto, pedido ya pagado, abono ya anulado | El diálogo sigue abierto con «Escribe el motivo (al menos 10 caracteres)», «El pedido ya está pagado» o «Este abono ya fue anulado» |
| La caja del abono se cerró | El texto de «Caja cerrada» de arriba; el abono sigue vigente |
| Sin conexión | «No se pudo anular. El abono sigue vigente» |
| Sin respuesta | «No sabemos si el abono se anuló. Consulta antes de repetir», con **Consultar estado**; repetir nunca anula dos veces ni toca otro abono |

**Abono de una caja ya cerrada.** No se anula. El detalle y la pantalla de cobro avisan que se confirme lo pagado con el cliente, que no se cobre el saldo en disputa y que se avise al administrador. El cierre de ese turno ya mostró la diferencia de caja.

## Reporte del turno y cierre de caja

Cada turno cuadra por sí solo. Para una empresa que no usa la integración, ningún total cambia.

| Elemento del reporte | Qué suma |
| --- | --- |
| «Pago en efectivo», «Pagos con billetera digital», «Pagos con tarjeta» | Los pagos del turno de ventas pagadas y no anuladas, como siempre, más los pagos vigentes del turno de pedidos de la integración no anulados (abonos y pagos que saldan). Un abono anulado no suma |
| «Ingreso» | La suma de esos tres totales: el dinero que entró en el turno, no el total de las ventas |
| «Saldo final» y monto en caja | La fórmula de siempre (saldo inicial, ingresos y egresos), con «Ingreso» como ingreso. Una venta saldada en el turno suma lo cobrado en él, no su total: los abonos anteriores ya sumaron en su caja |
| Sección «Ventas» | Las ventas que quedaron pagadas en el turno, por su total. Una venta anulada se lista con «Venta anulada» y no suma. La fila de un pedido de la integración que tuvo abonos o se cerró por emisión agrega «Cobrado en este turno S/ X · Abonos anteriores S/ Y». Una venta saldada con un solo pago no muestra el agregado |
| Sección «Abonos de pedidos por cobrar» | Cada abono vigente del turno sobre un pedido que no quedó pagado en ese mismo turno, con pedido, cliente, medio, monto y el saldo que quedó. Los abonos de un pedido pagado en el mismo turno van solo en «Cobrado en este turno» de su venta. Todo abono anulado en el turno se lista aquí con «Anulado», quién, cuándo y el motivo, y no suma |
| «Utilidad» | La de las ventas de la sección «Ventas», como siempre. Los abonos no generan utilidad hasta que el pedido se paga |
| Comprobación | «Ingreso» = Σ «Cobrado en este turno» de las ventas no anuladas + Σ abonos vigentes de «Abonos de pedidos por cobrar» |

**Estabilidad.** Un abono se clasifica en el turno en que se registra y la clasificación no cambia después del cierre: un pedido queda pagado siempre en una caja abierta, un abono de una caja cerrada no se anula y un pedido gestionado no se anula. Así, el reporte de un turno cerrado muestra lo mismo después de saldar el pedido.

**Aviso de pedidos sin cobrar del cierre.** Sigue listando solo los pedidos de Para llevar y Delivery. Los pedidos por cobrar no entran, porque se espera que queden pendientes varios días.

**Lista de cajas.** La columna de la lista de cajas sigue sumando el total de los pedidos de cada caja: una caja con solo abonos muestra ahí S/ 0.00 y su «Ingreso» real en el reporte. Razón: cambiarla alteraría las cifras de las empresas sin la integración.

**Dashboard.** El efectivo esperado cuenta lo mismo que la caja, así que su diferencia coincide con el cierre. El desglose por medio de pago y la lista de ventas siguen siendo ventas (pedidos completados en el rango) y solo cuentan pagos vigentes: un abono sin saldar no es venta.

Ejemplo con «web-2042» (S/ 978.00):

- **Turno del 10/12/2026**, abono de S/ 400.00 en efectivo: «Pago en efectivo» e «Ingreso» suman S/ 400.00; «Ventas» no lista el pedido; «Abonos de pedidos por cobrar» lista «web-2042 · Rosa Quispe · Efectivo · S/ 400.00 · Saldo S/ 578.00». Comprobación: 400.00 = 0.00 + 400.00.
- **Turno del 20/12/2026**, saldo de S/ 578.00 por Yape: «Pagos con billetera digital» e «Ingreso» suman S/ 578.00; «Ventas» lista «web-2042 · Boleta B001-00001234 · S/ 978.00 · Cobrado en este turno S/ 578.00 · Abonos anteriores S/ 400.00». Comprobación: 578.00 = 578.00 + 0.00. La utilidad de la venta completa cuenta en este turno, y la venta aparece en Ventas y en el Dashboard con fecha 20/12/2026.
- **Emisión sin pago:** si todos los abonos son de turnos anteriores, la fila dice «Cobrado en este turno S/ 0.00 · Abonos anteriores S/ 400.00». Con un abono de S/ 400.00 por la mañana y una revisión que deja el total en S/ 400.00 por la tarde, emitido en el mismo turno: «Cobrado en este turno S/ 400.00 · Abonos anteriores S/ 0.00», el abono no aparece en «Abonos de pedidos por cobrar» y la comprobación da 400.00 = 400.00 + 0.00.

## Concurrencia

| Situación | Resultado | Razón |
| --- | --- | --- |
| Dos cajeros cobran el mismo saldo | Se serializan por el bloqueo del pedido; el segundo ve «Este pedido ya está pagado». Queda un solo pago y un solo comprobante | — |
| Una revisión de la API llega durante un cobro | Se serializan por el bloqueo del pedido: el cobro ve «El total cambió» (o «Pagado de más»), o la API recibe `409 PEDIDO_CON_COMPROBANTE` | — |
| Anulación de un abono y cobro a la vez | El cobro ve «El saldo cambió» y nunca salda sobre el saldo viejo; o la anulación ve «El pedido ya está pagado» | La anulación escribe siempre la fila del pedido, aunque su estado no cambie, para que el cobro que esperaba el bloqueo reintente con el saldo nuevo |
| Conflicto de serialización con otro pago de la empresa | Hasta tres intentos, transparentes para el cajero | El cobro y la emisión corren en aislamiento serializable, como el cobro de mesa, porque la numeración del comprobante depende de ello |

Regla para todo escritor de los pagos de un pedido que no corre en aislamiento serializable (hoy la anulación de un abono y la revisión de la API): escribe siempre la fila del pedido en su transacción. Razón: un cobro serializable solo falla y reintenta si la fila bloqueada fue modificada por una transacción confirmada después de empezar; sin esa escritura, leería el abono anulado como vigente. Se descartó correr todo en `ReadCommitted`, que repetiría números de comprobante.

## Pedidos gestionados por la integración en el ERP

| Aspecto | Regla |
| --- | --- |
| Editar | Ningún usuario agrega, quita o cambia líneas, cantidades, precios, descuentos, notas ni descripción de un pedido gestionado. Solo la integración, con una revisión |
| Cobrar | Con el flujo de este documento |
| Anular | Un pedido gestionado no se anula desde el ERP en ningún estado, ni pendiente ni pagado. La pantalla no ofrece **Anular venta** (tampoco en Ventas) y el servidor lo rechaza con «Este pedido lo administra Tienda Web y no se puede anular desde el ERP» (sin nombre configurado: «… una integración externa …»). Razón: decidido por el founder; la API no tiene forma de anular |
| Pedidos del ERP | Se anulan con la regla de siempre: una venta con comprobante, dentro de su ventana de tiempo |

Los bloqueos cierran dos riesgos: un cambio manual que la siguiente revisión pisaría sin aviso, y un pedido cobrado y facturado por líneas que la integración no reconoce.

## Quién ve y hace qué

| Rol | Puede | No puede |
| --- | --- | --- |
| Administrador | Ver «Pedidos por cobrar» con su resumen, pagos y saldos; cobrar abonos y saldos, emitir comprobantes y anular abonos | Editar o anular lo gestionado por la integración |
| Cajero | Lo mismo que el administrador, incluido anular abonos | Editar o anular lo gestionado; ver reportes de ventas |
| Vendedor | Ver «Pedidos por cobrar», pagos y saldos; cobrar abonos y saldos y emitir comprobantes | Anular abonos; mover stock |
| Mozo | — | Ver «Pedidos por cobrar», pagos o saldos; cobrar |
| Cocina y barra | — | Ver pedidos, pagos o saldos |

La ruta `/dashboard/pending_orders` (y su pantalla de cobro) exige `payments:create`; el mozo, cocina y barra van a Mesas.

## Lo que el ERP no hace

Límites actuales, cada uno con su consecuencia y el procedimiento mientras tanto:

| Qué no existe | Consecuencia y procedimiento |
| --- | --- |
| Devolver lo pagado de más y emitir su comprobante | Un pedido «Pagado de más» no se puede cobrar ni facturar, y si el cajero devuelve el dinero en mano esa salida no queda en el cierre. El cajero no entrega dinero y avisa al administrador |
| Devolver abonos | Un abono solo se anula si fue mal registrado y su caja sigue abierta |
| Corregir un abono cuya caja ya se cerró | Si se registró menos de lo recibido, el saldo queda por encima de lo real: cobrarlo hace pagar dos veces al cliente y no cobrarlo deja el pedido sin comprobante. Si se registró más, el negocio pierde la diferencia sin ligarla al pedido. El cajero no cobra el saldo en disputa y avisa al administrador |
| Anular un pedido gestionado | Un pedido abandonado queda en «Pedidos por cobrar» indefinidamente, y si tiene abonos ese dinero no se puede devolver desde el ERP |
| Corregir un comprobante emitido con datos equivocados en un pedido gestionado | Anular es la única vía a la nota de crédito o la baja en SUNAT, así que un comprobante con el RUC o el tipo equivocado no se corrige desde el ERP |
| Que el administrador tome control de lo gestionado cuando la integración se retire | Sus modificadores y pedidos pendientes quedan de solo lectura |
| Exigir identificar al comprador en una boleta de más de S/ 700.00 | La pantalla no lo exige, como en la mesa. Si el proveedor de facturación rechaza la boleta, el pago que salda no se registra y el cajero ve el motivo con lo escrito intacto |
| Comprobante por un abono | Decidido por el founder y por el contrato. En Perú suele exigirse un comprobante al recibir un anticipo: lo debe confirmar el contador antes de que la integración cobre adelantos de verdad |
| Cobrar abonos de una mesa, Para llevar o Delivery | Esas sesiones se cobran completas |
