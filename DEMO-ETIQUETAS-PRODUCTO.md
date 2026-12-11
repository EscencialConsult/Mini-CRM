# Guion completo de la demo para El Turquito

Recorrido de punta a punta de todo lo que hoy tiene Dealflow, con lo nuevo (**etiquetas por producto** y **carga de productos con reglas**) integrado en su lugar. Dura unos 25 minutos; cada bloque se puede dar solo si falta tiempo (están marcados con su duración).
Complementa `DEMO-EL-TURQUITO.md` (preparación general y preguntas de precios) y `ESTADO-KAPSO.md` (estado del WhatsApp).

## Qué se muestra, en una línea

| Bloque | Idea que se lleva El Turquito |
|---|---|
| A. Panel | Todo su negocio en una pantalla |
| B. Productos | Catálogo con etiquetas; carga de la lista de precios con reglas claras |
| C. Stock | Saben qué hay, qué reponer, y el stock se descuenta solo |
| D. Landing con carrito | Venden desde una página con su stock y su número de WhatsApp |
| E. El pedido en el CRM | Cada pedido registra al cliente con etiquetas según lo que pidió |
| F. WhatsApp | Respuesta automática, bandeja de chats y baja de quien no quiere recibir |
| G. Difusiones | Promociones a quienes aceptaron, cuidando el número |
| H. Objetivos | Metas por vendedor y un puntaje que se ve como un edificio |

## Antes de empezar

> Todo en una **cuenta de demostración** («El Turquito (demo)»), no en la real.

- [ ] **Migración de etiquetas por producto aplicada en producción y sitio desplegado** (`20261211100000_etiquetas_por_producto.sql`). Si no, el bloque B y E no funcionan. *Estado al escribir esto: sin aplicar.*
- [ ] La cuenta no está bloqueada (prueba gratis vencida): Cuentas → su ficha → «Darle días más» o «Pasar a cuenta paga».
- [ ] Módulos de la cuenta: **Productos, Stock, Pedidos, Landings, Difusiones, Objetivos, Etiquetas** (Cuentas → su ficha → El plan). Stock necesita Productos y Difusiones necesita Clientes.
- [ ] Catálogo de ejemplo cargado (`demo-el-turquito-429-productos.sql`, con el número de cuenta en la primera línea). **Las cantidades de stock son inventadas**: hay algunos productos sin stock y otros con stock bajo, a propósito.
- [ ] Etiquetas «Lácteos», «Fiambres» y «Oferta», y **Leche** con Lácteos + Oferta, **Queso** con Lácteos + Fiambres. Un producto con stock en 0.
- [ ] Una **landing con Carrito** activo, productos elegidos, teléfono de WhatsApp en formato `549…` (con el 54 y el 9; si no, el chat no abre) y **publicada**. Hasta publicar, los visitantes no ven los cambios.
- [ ] Un **CSV chico** con columnas `Nombre;Precio;Rubro;Stock`, un precio en 0 y un nombre repetido, para que se vean los motivos de lo que no se carga.
- [ ] **WhatsApp**: escribí «hola» desde tu celular al número y confirmá que **contesta solo**. Según `ESTADO-KAPSO.md` (3/12), el número recibe mensajes pero **Kapso tenía los envíos pausados por facturación**: si sigue así, no salen ni la respuesta automática ni las difusiones. Verificalo antes y, si falla, mostrá F y G como diseño y avisalo.
- [ ] Si usás el sandbox de Kapso, activá tu celular con el código (vence a los 15 minutos). Hasta que el número de El Turquito esté vinculado a su cuenta (Cuentas → su ficha → WhatsApp), los mensajes caen en tu cuenta principal.
- [ ] Un celular para abrir la landing y para escribir al WhatsApp.
- [ ] Un objetivo cargado (por ejemplo, **10 ventas cerradas por semana**, peso 1) para que Objetivos no esté vacío.

---

## A. Panel (1 min)

- «Este es el tablero de su negocio: clientes, oportunidades, tareas y ventas en una pantalla.»
- Mostrá el menú: lo que ven depende de los **módulos** que contrataron y de lo que el administrador le habilita a cada vendedor.

## B. Productos (4 min)

**Catálogo y etiquetas**
- Productos → abrí «Leche»: nombre, precio de lista, códigos y **Etiquetas del producto** (Lácteos y Oferta). «Cada producto lleva sus etiquetas, hasta 10.»
- En el listado: columna **Etiquetas**, filtro **Etiqueta** y buscador que también encuentra por el nombre de una etiqueta.
- «Un producto en uso no se borra: se desactiva, y las ventas viejas lo conservan.»

**Cargar la lista de precios**
- **Cargar desde un archivo**. «Antes de subir nada, el sistema explica las reglas: qué columnas, cuándo una fila entra, cuándo se saltea y cuándo entra con aviso. No hace falta enseñarle el formato a nadie.»
- Subí el CSV. En la revisión mostrá:
  - **Etiquetas**: toma la columna «Rubro», dice cuáles ya existen y cuáles va a crear, y deja decidir si crear las nuevas y si sumarlas también a productos que ya existían (solo suma etiquetas; no pisa precio ni stock).
  - **No se cargan**: agrupado por motivo con cantidades y descargable para corregir.
  - **Avisos**: filas que entran con un dato dudoso (stock negativo, fecha ilegible, código de barras repetido).
  - Si el archivo trae precios muy bajos, avisa que parecen precios viejos.
- «No se guarda nada hasta que tocan el botón.» Confirmá y filtrá el listado por una etiqueta nueva.

## C. Stock (3 min) — *lo que más suele impresionar*

- Stock: cuánto hay de cada producto; los **números rojos del menú** son lo que hay que reponer.
- **Registrar** en un producto: entra mercadería, sale algo roto o se hace un recuento. Antes de guardar dice cuánto va a quedar.
- **Recuento desde un archivo**: el archivo manda, deja cada producto con la cantidad contada.
- Volvé a una **venta**, agregá ese producto: el CRM avisa «Hay 17 unidades en stock». Al ganarse la venta, **el stock se descuenta solo**.

## D. Landing con carrito (3 min)

- Landings → editor de la landing: pestaña **Carrito** (productos que ofrece, **teléfono de WhatsApp** y **mensaje** con vista previa) y pestaña **Seguimiento** (administrador responsable, etiquetas de campaña, tarea de seguimiento).
- «Se configura una vez y se publica.»
- Abrí la landing publicada **desde el celular**. «El producto sin stock no aparece. Y si alguien pide más de lo que hay, la página no deja confirmar.»
- Elegí Leche y Queso y confirmá: se abre WhatsApp con el pedido ya escrito (el cliente solo toca Enviar).

## E. El pedido en el CRM (3 min)

- Aparece en **Pedidos** (con aviso en la campana), con sus líneas y los precios del catálogo.
- Abrí el **cliente**: quedó creado con las **etiquetas de lo que pidió** (Lácteos, Oferta, Fiambres), más la etiqueta de la landing, una nota con el pedido y una tarea de seguimiento.
- Clientes → filtro **Etiqueta → Lácteos**. «Así saben a quién ofrecerle la próxima promo de lácteos.»
- Pasá el pedido a **Entregado**: se convierte en **venta** y el **stock baja solo**. Mostrá Ventas (por canal «Landing») y el número nuevo en Stock.
- Extra: en Clientes, el filtro **Última compra** encuentra a los que dejaron de comprar.

## F. WhatsApp (4 min)

- Menú **WhatsApp**: **Mensaje de bienvenida** (respuesta automática de la cuenta, con horario opcional) y su vista previa. «Se cambia desde acá, sin técnicos.»
- Desde el celular, escribí **«hola»** al número: a los 1–2 segundos llega «¡Hola! Recibimos tu mensaje. En breve te responde alguien del equipo.» y en el CRM aparece el cliente con una nota «Mensaje de WhatsApp».
- Mandá otro «hola»: se guardan los dos mensajes pero **una sola respuesta automática por persona cada 30 minutos**.
- Menú **Chats**: la bandeja de conversaciones dentro del CRM. Mostrá el **aviso de 24 horas** (WhatsApp solo permite texto libre dentro de las 24 h del último mensaje del cliente). Respondé desde ahí y mostrá que llega al celular.
- Escribí **«BAJA»**: responde «Listo, no te vamos a enviar más mensajes por este medio. Si querés volver a recibirlos, escribinos.» y el cliente queda con la etiqueta **«No enviar WhatsApp»**.

## G. Difusiones (2 min)

- «Así le mandan una promoción a todos los clientes que aceptaron.» Asistente de 3 pasos con **revisión previa**: a cuántos llega, a quién no (y por qué) y cómo se ve el mensaje.
- Reglas que cuidan el número: solo a clientes con la etiqueta **«Acepta WhatsApp»**; **nunca** a quien tiene «No enviar WhatsApp» o escribió BAJA/STOP; **una difusión cada 15 minutos** por empresa, hasta **50 personas por difusión** y **250 por día** (el tope inicial de Meta).
- WhatsApp exige una **plantilla aprobada por Meta** (hasta 24 horas). Pueden mandar los administradores y las vendedoras a las que se lo habilitan en Usuarios.

## H. Objetivos y puntaje (3 min)

- **Objetivos → Maqueta**: el vendedor se ve como un **edificio**; cada piso es un objetivo cumplido y suma puntos. Pasá el mouse: recuadro fijo arriba a la derecha con nombre y puntos; clic para abrir el detalle («Ventas cerradas · por semana», «0 de 10 · faltan 10»).
- Cambiá entre **Día, Semana y Mes**. En un período sin objetivos, la pantalla invita a «Cargar primer objetivo».
- **Metas**: se cargan por vendedor (ventas en cantidad o monto, clientes contactados, tareas completadas), con **peso de 1 a 5**.
- Puntaje de 0 a 100: promedio ponderado, cada meta con tope en 100 %. **Cumplió** (100), **Casi** (80 a 99), **No cumplió** (menos de 80). Lo que está en curso se muestra como provisional. Hay historial semana por semana y mes por mes.

---

## Preguntas probables

- **«¿Cuánto cuesta?»** Dos facturas: Kapso (US$ 0 para probar, **US$ 25 por mes** el plan Pro para operar con clientes reales) y Meta, que cobra por mensaje entregado (una difusión de marketing ronda US$ 0,06 por mensaje en Argentina; responder a quien escribió primero dentro de 24 h casi siempre es gratis). Detalle en `ESTADO-KAPSO.md` y `KAPSO.md`.
- **«¿Puedo mandar 2.000 mensajes de golpe?»** No al principio: Meta empieza en **250 personas por día** y sube sola si se manda bien y la gente no reporta.
- **«¿Puedo usar mi WhatsApp de siempre?»** El número de la API no puede seguir en la app común, salvo con **coexistencia** (WhatsApp Business). Si no, un número nuevo (SIM prepaga). Ver `KAPSO.md` y `CONECTAR-NUMERO.md`.
- **«¿Mis datos son míos?»** Cada empresa es una cuenta aislada: los usuarios de otra empresa no ven nada suyo.
- **«¿Se etiqueta el cliente por lo que pide?»** Sí, por cada producto del pedido, con las etiquetas que ese producto tenga. Se suman a las que ya tenía y nunca se le quita ninguna.
- **«¿Y los pedidos que carga mi gente a mano?»** No etiquetan: lo decide la persona. Los de prueba tampoco.
- **«Cambié las etiquetas de un producto, ¿se actualizan los clientes viejos?»** No, solo los pedidos nuevos.
- **«¿Puedo separar por rubro?»** Sí, de dos formas que se pueden combinar: etiquetas por producto (más fino) o una landing por rubro con su propia etiqueta en Seguimiento.
- **«¿Qué pasa si borro una etiqueta?»** Se quita de los productos y de los clientes; no se borra ninguno. El diálogo avisa de cuántos.

## Lo que NO prometer todavía

- **Que el stock refleje su inventario real**: hasta que carguen un recuento, las cantidades son un ejemplo.
- **Reserva de stock**: no hay. Dos pedidos simultáneos pueden llevarse la última unidad y el stock puede quedar en negativo. El stock se descuenta al **entregar**, no al pedir.
- **Envíos masivos el mismo día**: hace falta número de producción, plantilla aprobada por Meta y los envíos de Kapso habilitados (facturación al día).
- **Que el cliente quede unificado cuando escribe después por WhatsApp**: no está verificado si se une al cliente que creó la landing o se crea otro.
- **Precios de mensajes para Bolivia**: los de `KAPSO.md` son de Argentina; confirmarlos en la calculadora de Kapso.
- **Nombre visible «Escencial» en WhatsApp**: a la fecha Meta no lo había aprobado.

## Reglas de la carga de archivos (resumen)

| | |
|---|---|
| Obligatorio | Nombre (hasta 80 caracteres, sin repetir) y precio mayor a 0 |
| Opcional | Etiquetas (hasta 10 por producto, 40 caracteres cada una, separadas con `\|`), código de barras, código interno, vigencia, stock, mínimo |
| También se acepta como etiquetas | «Categoría», «Rubro», «Tags» |
| Se saltea | Falta nombre o precio, precio 0 o negativo, ya existe (mismo código de barras, código o nombre) sin pedir actualizar el precio, precio con fecha anterior a la elegida o menor al mínimo elegido |
| Se carga con aviso | Stock o mínimo que no sirven, vigencia ilegible, mismo código de barras en dos productos nuevos |
| Límites | 5.000 filas y 3 MB por archivo; separador `;`, `,` o tabulación |
