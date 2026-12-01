# Kapso y WhatsApp: cómo funciona, qué límites hay y cuánto cuesta

Escrito el 1/12/2026 para quien administra el CRM, sin tecnicismos. Los precios y reglas cambian: antes de pagar, confirmalos en las páginas de la sección «Fuentes».

## 1. Qué es Kapso y para qué lo usamos

WhatsApp no deja que un programa mande mensajes desde cualquier número. Hay que pasar por la **API oficial de Meta** (la empresa dueña de WhatsApp). **Kapso es el intermediario** que nos da acceso a esa API: recibe los mensajes de los clientes y se los pasa al CRM, y manda por WhatsApp lo que el CRM le pide.

Con eso el CRM hace tres cosas:

1. **Contesta solo** cuando un cliente escribe, y guarda al cliente y su mensaje como nota.
2. **Marca la baja** si el cliente escribe «BAJA» o «STOP».
3. **Envía mensajes masivos** (módulo «Difusiones») a quienes aceptaron recibirlos.

## 2. Qué pasó en la prueba

- **El CRM funciona.** El 1/12 a las 14:06 (hora Argentina) llegó un mensaje de prueba, el CRM creó al cliente, guardó la nota y contestó **una sola vez**.
- **Después no llegó nada más porque el número que usamos es el «sandbox»** de Kapso: un número de prueba compartido (+56 9 2040 3095). Solo acepta mensajes de celulares que **se registraron antes** en el sandbox con un código que **vence a los 15 minutos**. Si el celular no está activado, Kapso ni se entera del mensaje.
- **El sandbox no sirve para envíos masivos:** no manda plantillas (los mensajes aprobados por Meta que hacen falta para escribirle primero a alguien).

## 3. Los dos topes de envío: el de Kapso y el de Meta

Son dos límites distintos, y **el que de verdad frena es el de Meta**.

### El tope de Kapso (lo que incluye cada plan)

| Plan | Precio por mes | Mensajes incluidos por mes | Números de WhatsApp |
|---|---|---|---|
| Free | US$ 0 | 2.000 | 1 |
| Pro | US$ 25 | 100.000 | 3 (después US$ 10 cada uno) |
| Platform | US$ 299 | 1.000.000 | 50 (después US$ 5 cada uno) |
| Enterprise | A medida | A medida | A medida |

- **Cuentan todos los mensajes**, los que manda el CRM y los que escriben los clientes. Un «hola» y su respuesta gastan **2**. Las confirmaciones de lectura no cuentan.
- Los mensajes incluidos **no se acumulan** de un mes al otro.
- **Kapso no aclara qué pasa si se pasan de los 2.000 del plan Free** (si corta o cobra). No lo dejemos al azar: con clientes reales conviene Pro.
- Aparte hay un tope de velocidad de la conexión (100 pedidos por minuto en Free, 2.000 en Pro). No molesta en el uso normal.

### El tope de Meta (lo que WhatsApp te deja mandar)

Meta limita **a cuántas personas distintas le podés escribir primero por día**. Los números son estos, según la página oficial de Meta:

- **Un negocio nuevo, sin verificar, empieza en 250 personas por día.**
- Puede subir a **2.000**, después a **10.000** y a **100.000** por día, **solo si manda mensajes de buena calidad** (que la gente no los reporte ni los bloquee) y cumple las condiciones de Meta.
- Desde octubre de 2025 el límite es **de toda la cuenta comercial de Meta, no de cada número**. Varios números de la misma empresa comparten el mismo tope.
- **Lo que el cliente te escribe primero no cuenta** para el tope. Contestarle sí se puede siempre durante 24 horas.
- Si mandan muchos mensajes y la gente los reporta, **Meta baja el límite y puede pausar las plantillas**.

**La verificación del negocio** (mandar a Meta los papeles de la empresa): ayuda a subir los topes, pero las fuentes no coinciden en si alcanza sola para llegar a 2.000. Meta dice que se sube por un camino de «escalado» (mandar bien y seguido). Lo más probable es que **hagan falta las dos cosas**: verificar y portarse bien. Para saber en qué nivel está una cuenta hay que mirar en «WhatsApp Manager → Herramientas de la cuenta → Límites de mensajería». **Kapso puede enviar los documentos a Meta por vos** (hasta 3 archivos de 5 MB, 3 intentos).

**En la práctica:** al principio no podés mandar «2.000 mensajes masivos» aunque tengas el plan de Kapso. Se empieza con tandas chicas de **hasta 250 personas por día**, se cuida la calidad y se va subiendo. Por eso el CRM limita cada difusión a 500 personas y 1.000 por día por cuenta.

## 4. El número nuevo: tiene que estar libre de WhatsApp

Para conectar un número a la API oficial, **ese número no puede quedar funcionando en la app de WhatsApp**: un número solo puede estar en una plataforma a la vez.

- **Tu número personal:** al conectarlo, **dejás de usarlo en tu celular**. Volver atrás es un trámite con soporte. **No lo recomiendo.**
- **Un número nuevo (SIM prepaga o línea fija):** que **nunca haya tenido WhatsApp, o que borres la cuenta de WhatsApp antes**. Tiene que poder recibir un código por SMS o llamada para verificarlo.
- **Si querés seguir usando el número en el celular** hay una opción, la «coexistencia», pero exige la app **WhatsApp Business** (no la común), es menos estable y a veces Meta rechaza el número. Kapso no aclara si funciona igual en todos los países.
- **Sin comprar nada:** Kapso regala **un número de EE.UU.** en el plan Free («Instant setup»), uno por persona, que se libera si pasan 30 días sin mensajes reales. Sirve para probar de verdad sin tocar ningún celular.

Cada **empresa cliente** (por ejemplo El Turquito) conecta **su propio** número desde un link que genera el CRM. Eso no le saca nada a tu cuenta.

## 5. Cuánto pagar para no tener problemas

Hay **dos facturas distintas**: la de **Kapso** (la plataforma) y la de **Meta** (cada mensaje). Meta cobra **por mensaje entregado**; Kapso no le suma recargo.

### Lo que cobra Meta (ejemplos con precios de Argentina, para otros países cambian)

| Tipo de mensaje | Para qué | Costo por mensaje |
|---|---|---|
| Marketing | Promociones, difusiones | US$ 0,0618 |
| Utilidad | Aviso de pedido, envío | US$ 0,026 |
| Respuestas del bot | Lo que contesta el CRM | Gratis hasta 1.000 por número y por mes, después US$ 0,026 |
| Lo que escribe el cliente | Mensajes entrantes | Gratis |

Ejemplo: una difusión de **500 clientes** cuesta unos **US$ 31** a Meta. Una de 1.000, unos US$ 62. Esa plata la paga **la empresa** (con su tarjeta cargada en Meta), salvo que se pacte que la paga el CRM con créditos de Kapso, y ese cambio no tiene vuelta atrás.

### Qué plan elegir según el momento

| Momento | Qué hacer | Costo de Kapso |
|---|---|---|
| **Probar y mostrar el CRM** | Plan Free + sandbox + número de EE.UU. gratis | US$ 0 |
| **Primera empresa real**, difusiones chicas (hasta 250 por día) | **Plan Pro**: no te quedás sin mensajes ni te preguntás qué pasa al pasarte | **US$ 25 por mes** |
| **Varias empresas** (cada una con su número) | Pro: US$ 25 + US$ 10 por cada número después del 3.º. Con 10 empresas: US$ 95 por mes | US$ 25 a US$ 95 por mes |
| **Más de 30 números** o links de alta con tu marca | Plan Platform | US$ 299 por mes |

**Mi recomendación:** empezar con Free para probar, y **pasar a Pro cuando conecte la primera empresa real**. Es el plan que da margen sin gastar de más. A eso se suma lo que cobra Meta por los mensajes, que paga cada empresa.

### Cómo evitar problemas con Meta (sale gratis)

1. **Mandar solo a quien aceptó** (el CRM ya exige la etiqueta «Acepta WhatsApp» y respeta las bajas).
2. Que cada mensaje tenga una forma de pedir la baja («Respondé BAJA para no recibir más»).
3. **Empezar de a poco** y subir de a poco.
4. **Verificar el negocio** en Meta cuando se pueda, para tener más margen.
5. Mirar la **calidad del número** (verde, amarillo, rojo) y frenar si baja.

## 6. Alternativas

- **Quedarse en el sandbox:** gratis, sirve para probar la respuesta automática y las bajas. No sirve para envíos masivos.
- **Número de EE.UU. de Kapso (gratis):** para probar envíos masivos sin arriesgar ningún celular. No es un número local, así que no sirve para atender clientes.
- **SIM nueva dedicada** (con conexión dedicada): la opción normal para un negocio que atiende solo por API.
- **Coexistencia:** si el negocio quiere seguir contestando desde el celular con WhatsApp Business. Menos estable.
- **Sin API oficial** (listas de difusión de la app común): no pasa por el CRM, tiene topes muy bajos y se arriesga el bloqueo del número. No lo recomiendo.

## 7. Qué hacer ahora

1. **Probar la respuesta automática:** en Kapso, «Sandbox», registrá el celular, mandá el código de 6 caracteres al número del sandbox **antes de que venza** y escribí «hola». Avisá y se revisa en el CRM.
2. **Para envíos masivos:** conectar un número de producción (el de EE.UU. gratis, o una SIM nueva), crear una plantilla de marketing en Kapso y esperar la aprobación de Meta (hasta 24 horas).
3. **Cuando entre la primera empresa real:** pasar a **Pro**, y que ella conecte su número con el link de alta.

## 8. Lo que todavía no está confirmado

- Qué pasa con los mensajes del plan Free de Kapso al pasar los 2.000.
- Si se puede conectar un número que **hoy está en la app común de WhatsApp** sin borrarlo antes: confirmarlo con soporte de Kapso (dev@kap.so, contestan en español).
- Los precios de Meta para **Bolivia** (los de arriba son de Argentina): confirmarlos en la calculadora de Kapso.
- Si la verificación del negocio alcanza sola para pasar de 250 a 2.000 por día.

## Fuentes

- [Precios de Kapso](https://kapso.com/pricing) y [calculadora de costos](https://kapso.com/whatsapp-api-pricing-calculator)
- [Qué cobra Meta, según Kapso](https://kapso.com/guides/whatsapp-pricing/how-pricing-works/what-meta-charges-for)
- [Límites de mensajería, Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits)
- [Conectar un número en Kapso](https://docs.kapso.ai/docs/how-to/whatsapp/connect-whatsapp)
- [Límites de velocidad de la API de Kapso](https://docs.kapso.ai/api/rate-limits.md)
- Otras fuentes consultadas sobre cómo se sube de nivel: [Wati](https://support.wati.io/en/articles/11463212-how-whatsapp-messaging-limits-work-and-how-to-increase-them), [respond.io](https://respond.io/help/whatsapp/whatsapp-messaging-limits), [Infobip](https://www.infobip.com/docs/whatsapp/manage-integration)

Para el detalle técnico del envío masivo, ver `DIFUSION.md`. `WHATSAPP.md` es el plan original y quedó viejo: tomá este archivo como el vigente.
