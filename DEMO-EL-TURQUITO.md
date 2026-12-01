# Cómo mostrarle el CRM a El Turquito

Guía para preparar y dar la demo. Está escrita sin tecnicismos. Lo que dice cada pantalla es lo que se ve en el CRM.

## A. Antes de la demo: dejar todo listo (15 minutos)

1. **Revisar que la cuenta no esté bloqueada.** La cuenta «El Turquito» tenía la prueba gratis vencida desde el 27/11, así que **sus usuarios no podían ver ni cambiar nada**.
   - Entrá a **Cuentas → El Turquito → Prueba gratis** y tocá «Darle días más», o «Pasar a cuenta paga» si ya contrataron.
2. **Activar los módulos nuevos.** En la misma ficha, en **El plan**, tildá **Stock** y **Difusiones** y guardá. Son extras que no vienen en ningún plan, así que los activás vos cuando los contratan. Stock necesita Productos, y Difusiones necesita Clientes (se tildan solos).
3. **Conviene hacer la demo en una cuenta aparte**, para no dejar datos inventados en la cuenta real: en **Cuentas → Nueva cuenta** creá «El Turquito (demo)» con el plan Esencial y los dos extras. Anotá su número de cuenta.
4. **Cargar el catálogo y el stock de ejemplo.** Abrí el archivo `demo-el-turquito-429-productos.sql` (está en la carpeta de entrega), cambiá el número de la primera línea por el de la cuenta, pegalo en **Supabase → SQL Editor** y corrélo.
   - Carga los **429 productos** de su lista de precios con precio de 2026, con stock de ejemplo. **Las cantidades son inventadas**: hay algunos sin stock y otros con stock bajo para mostrar los avisos.
   - Se puede correr más de una vez sin duplicar nada.
5. **Probar el WhatsApp.** En el sandbox de Kapso, activá tu celular con el código (vence a los 15 minutos) y escribí «hola». Tiene que llegar una respuesta automática.
6. **Cuando El Turquito tenga su número propio**, vinculalo a su cuenta desde **Cuentas → su ficha → WhatsApp**. Hasta entonces los mensajes del sandbox caen en tu Cuenta principal.

## B. La demo, en 10 minutos

1. **Panel e inicio (1 min).** «Este es el tablero de su negocio: clientes, oportunidades, tareas y ventas en una pantalla».
2. **Productos (2 min).** Mostrá el catálogo con sus precios reales. Tocá **«Cargar desde un archivo»**: así cargan su lista nueva en minutos, con vista previa, descartando repetidos y precios viejos.
3. **Stock (3 min).** Es lo que más suele impresionar.
   - La pantalla muestra cuánto hay de cada producto, y los números rojos del menú son lo que hay que **reponer**.
   - Tocá **«Registrar»** en un producto: entra mercadería, sale algo roto o se hace un recuento. Antes de guardar dice cuánto va a quedar.
   - Volvé a una **venta** y agregá ese producto: el CRM avisa «Hay 17 unidades en stock». Cuando la venta se gana, **el stock se descuenta solo**.
4. **WhatsApp (2 min).** Desde tu celular escribí «hola» al número: contesta solo, y el cliente aparece en el CRM con su mensaje. Escribí **«BAJA»** y queda marcado «No enviar WhatsApp».
5. **Difusiones (2 min).** «Así le mandan una promoción a todos los clientes que aceptaron». Mostrá la **revisión previa**: a cuántos llega, a quién no (por qué) y cómo se ve el mensaje. Aclarales que **WhatsApp exige una plantilla aprobada por Meta** y que quien pide la baja nunca recibe.

## C. Las preguntas que van a hacer

- **«¿Cuánto cuesta?»** Dos facturas: Kapso (desde US$ 0 para probar, **US$ 25 por mes** para operar con clientes reales) y Meta, que cobra por mensaje entregado. Está explicado en `KAPSO.md`.
- **«¿Puedo mandar 2.000 mensajes de golpe?»** No al principio: Meta empieza en **250 personas por día** y sube solo si se manda bien y la gente no reporta. Lo contamos con honestidad.
- **«¿Puedo usar mi WhatsApp de siempre?»** El número que se conecta a la API **no puede seguir en la app común**. Opciones: un número nuevo (SIM prepaga), o la coexistencia si usan WhatsApp Business. Ver `KAPSO.md`.
- **«¿Mis datos son míos?»** Cada empresa es una cuenta aislada: los usuarios de otra empresa no ven nada suyo. Comparten el sistema, no los datos.

## D. Lo que NO prometer todavía

- **Que el stock refleje su inventario real.** Hasta que carguen un recuento, las cantidades son un ejemplo.
- **Envíos masivos el mismo día.** Hace falta un número de producción y una plantilla aprobada por Meta (hasta 24 horas).
- **Precios de mensajes para Bolivia.** Los de `KAPSO.md` son de Argentina: confirmarlos en la calculadora de Kapso.
