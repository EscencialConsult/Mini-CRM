# Conectar un número de WhatsApp de producción en Kapso

> **Estado actual:** solo tenés el **sandbox** de Kapso en la cuenta de administrador. **Aún no hay conexión a producción con Meta** (no está aprobado). Este documento es el plan para cuando se apruebe y se quiera conectar el número propio.

Guía de ejecución, paso a paso, para pasar del **sandbox** de Kapso a un **número propio de producción** (una SIM que nunca tuvo WhatsApp), verificar el negocio en Meta y dejarlo operativo en el CRM.

- **Escrito:** 2/12/2026, con la documentación vigente de Kapso y Meta y con el código real de este repo.
- **Para quién:** quien administra la plataforma (dueño del sistema). No es una guía para clientes.
- **Documentos relacionados:** `KAPSO.md` (cómo funciona y cuánto cuesta), `DIFUSION.md` (envío masivo), `DESPLIEGUE.md` (infraestructura), `AGENTS.md` (reglas del repo).
- **Cómo se usa:** de arriba hacia abajo. Cada fase tiene un criterio de terminado. Al final hay una tabla de registro para ir anotando lo que devuelve cada pantalla.

> Los nombres de botones y menús de Kapso y Meta cambian seguido. Están copiados de la documentación de Kapso de diciembre de 2026. Si ves una variante, anotá la diferencia en la sección «Registro de ejecución» y seguí por el mismo camino.

---

## 0. Resumen y datos fijos del proyecto

| Dato | Valor |
|---|---|
| Proyecto Supabase | `dzabqnznnotkztrdextl` |
| URL del webhook | `https://dzabqnznnotkztrdextl.supabase.co/functions/v1/kapso-webhook` |
| Función que recibe los mensajes | `kapso-webhook` (ver `supabase/functions/kapso-webhook/`) |
| Función de envío masivo | `kapso-difusion` (ver `supabase/functions/kapso-difusion/`) |
| Secreto de firma | `KAPSO_WEBHOOK_SECRET` (uno solo para todos los números) |
| Tabla que enruta cada número a su cuenta | `public.whatsapp_numeros` (columna `kapso_numero_id`) |
| Etiqueta de consentimiento | `Acepta WhatsApp` |
| Etiqueta de baja | `No enviar WhatsApp` |
| Tope del CRM por envío | 500 destinatarios |
| Tope del CRM por cuenta cada 24 h | 1.000 destinatarios |

### Qué hace el CRM y qué no

El CRM ya está programado para: guardar al cliente y el mensaje como nota, contestar automáticamente (una vez por cliente cada 30 minutos), marcar la baja si el cliente escribe «BAJA»/«STOP», y enviar difusiones con plantillas aprobadas.

Lo que **falta hacer a mano** es todo lo de afuera: Meta, Kapso, el webhook del número nuevo y el alta del número en la cuenta.

### Por qué hoy no funciona

El número del sandbox (`+56 9 2040 3095`) es compartido y solo acepta celulares registrados antes con un código que vence a los 15 minutos. Además, el sandbox no manda plantillas: no sirve para difusiones.

---

## 1. Antes de empezar

### 1.1. Requisitos que tienen que estar sí o sí

- [ ] **Cuenta de Facebook** con acceso de administrador al portfolio de la empresa.
- [ ] **Datos legales de la empresa** (razón social y domicilio) idénticos a los de un documento.
- [ ] **Sitio web público en HTTPS** (el dominio del CRM o el de las landings sirve).
- [ ] **Un número que no tenga WhatsApp** y que pueda recibir **SMS o llamada** (el código de Meta son 6 dígitos). Si es línea fija, se verifica por llamada.
- [ ] **Medio de pago** para el cobro de Meta (tarjeta en Meta o créditos en Kapso).
- [ ] **El secreto `KAPSO_WEBHOOK_SECRET` anotado** en un lugar seguro.

> `npx supabase secrets list` muestra el hash del secreto, **nunca el valor**. Si no lo tenés guardado, en la fase 8 se explica cómo rotarlo sin romper el sandbox.

### 1.2. La cuenta del CRM tiene que estar vigente

El webhook descarta los mensajes de cuentas suspendidas o con la prueba gratis vencida (la base lo decide con `privado.cuenta_vigente`). Antes de probar:

- [ ] En **Cuentas → la cuenta → Prueba gratis**, confirmá que está activa o pasada a paga.
- [ ] Si es una cuenta de demo con la prueba vencida, dale días o pasala a paga antes de la prueba de la fase 10.

### 1.3. Decisiones que conviene tomar ahora

| Decisión | Opciones | Recomendación |
|---|---|---|
| ¿A qué cuenta del CRM va el número? | Cuenta principal, o la cuenta de un cliente | Si el número es de la empresa, a la cuenta principal. Si es de un cliente, a la cuenta de ese cliente. |
| ¿Cómo paga Meta? | Créditos de Kapso, o tarjeta en Meta | Elegir una y no cambiarla: pasar de créditos de Kapso a tarjeta **no tiene vuelta atrás** para ese WABA. |
| ¿Plan de Kapso? | Free (1 número) o Pro (3 números) | Free alcanza para un número. Si vas a conectar clientes, Pro. |
| ¿Número nuevo o coexistencia? | SIM dedicada, o WhatsApp Business App | SIM dedicada. La coexistencia es menos estable y no es lo que pediste. |

### 1.4. Anotá antes de arrancar

| Dato | Dónde se obtiene | Valor |
|---|---|---|
| Razón social exacta | Meta Business → Información del negocio | |
| Domicilio exacto | Meta Business → Información del negocio | |
| Sitio web | Meta Business → Información del negocio | |
| Portfolio (nombre e ID) | Meta Business Settings | |
| Número a conectar | La SIM/línea | |

---

## Fase 1 — Facebook y portfolio de Meta

**Tiempo:** 30 minutos. **Depende de:** nada.

1. Entrá a <https://business.facebook.com> con la cuenta de Facebook de la empresa.
2. **Configuración del negocio → Información del negocio**. Completá:
   - Razón social (tal como figura en el papel que vas a subir después).
   - Domicilio completo.
   - Teléfono de la empresa.
   - Sitio web público en HTTPS.
   - Moneda.
3. Si no existe el portfolio, crealo. Si existe, verificá que tu usuario tenga rol de **administrador**.
4. Revisá que no haya avisos pendientes en:
   - Números: <https://business.facebook.com/latest/whatsapp_manager/phone_numbers>
   - Cuenta de WhatsApp: <https://business.facebook.com/latest/settings/whatsapp_account>
5. Comprobá que el portfolio tenga **capacidad para un número más**.

> La verificación del negocio (fase 4) compara los documentos **contra estos datos**. Si la razón social o el domicilio están mal acá, Meta rechaza los papeles y gastás uno de los 3 intentos.

**Criterio de terminado:** la información del negocio está completa, sin avisos pendientes, y tu usuario es administrador del portfolio.

---

## Fase 2 — Conectar el número en Kapso

**Tiempo:** 10 a 20 minutos. **Depende de:** fase 1.

La opción correcta para un número sin WhatsApp es **Bring your own SIM** («traé tu propia SIM»). No es «Instant setup» (número de EE.UU. de Kapso) ni «WhatsApp Business App» (coexistencia).

### 2.1. En Kapso

1. Entrá a <https://app.kapso.ai>.
2. **Connected numbers → Connect new number → Bring your own SIM**.
3. Leé el cartel previo de Kapso: te indica qué opción de número elegir en Meta.
4. Se abre el **embedded signup** de Meta.

### 2.2. En Meta (embedded signup)

1. Iniciá sesión con la cuenta de Facebook que administra el negocio.
2. **“Seamlessly connect your account to Kapso”**: revisá los permisos → **Continue**.
3. **“Add your WhatsApp phone number”**:
   - Dejá seleccionado **“Enter a new phone number”**.
   - **No** elijas **“Use a display name with a virtual number instead”**. Esa opción crea un número limitado que deja de funcionar a los pocos mensajes.
   - Elegí el país y escribí el número → **Next**.
4. **“Verify your phone number”**: ingresá el código de 6 dígitos que llega por SMS.
   - Si no llega: esperá el temporizador y pedí otro, o cambiá a **Phone call**.
   - No reintentes muchas veces: Meta limita el número.
5. **“Select the business assets to share with Kapso”**: elegí el portfolio de la empresa.
6. **“WhatsApp Business account”**: elegí uno existente o **Create a WhatsApp Business account** → **Next**.
7. **“Review what you'll share with Kapso”** → **Confirm**.
8. Cuando Meta muestre **“Your account is connected to Kapso”** → **Finish**. Volvés solo a Kapso.

### 2.3. Qué puede pasar después

| Situación | Qué hacer |
|---|---|
| Kapso muestra el número como conectado | Seguir a la fase 3. |
| **Business Account Status: Review pending / Review deferred** | Esperar. Kapso reintenta solo cuando Meta avisa. Completar la información del negocio mientras tanto. **No reconectar.** |
| **Review rejected / Restricted** | Ver la sección de problemas, al final. No reintentar a ciegas. |
| Meta dice que el número ya está vinculado | El número está en otro WABA, otro proveedor, otro proyecto de Kapso o en la app de WhatsApp. Hay que liberarlo primero. |

### 2.4. Anotá estos dos datos

En **Connected numbers → el número**:

| Dato | Formato | Valor |
|---|---|---|
| **Phone number ID** | solo dígitos, de 8 a 20 | |
| Número visible (E.164) | ej. `+54 9 11 5555-1234` | |
| WABA / Business Account ID | número largo | |

El **Phone number ID** es el que se pega en el CRM. No lo confundas con el número de teléfono.

**Criterio de terminado:** el número aparece como conectado en Kapso y tenés anotado el Phone number ID.

---

## Fase 3 — Nombre visible (display name)

**Tiempo:** instantáneo a 48 horas. **Depende de:** fase 2.

Meta revisa el nombre que pusiste al conectar.

- Tiene que representar a la empresa y coincidir con el sitio web o las redes.
- No puede incluir “Official”, “Verified”, nombres de Meta, direcciones, mails, promociones, ni términos genéricos o solo la ciudad.
- Si lo rechazan: **Connected numbers → el número → Profile → Display name**, corregís y reenviás.
- Estados posibles: `submitted`, `pending_review`, `approved`, `available_without_review`, `deferred`, `declined`.

**Criterio de terminado:** el nombre está `approved` (o `deferred`, que suele aprobarse solo en unos días).

> Esto no frena las fases 4, 5 y 6: se pueden hacer en paralelo.

---

## Fase 4 — Verificación del negocio (desde Kapso)

**Tiempo:** minutos a horas (Meta avisa por mail). **Depende de:** fase 2.

Requisitos: número conectado con el flujo de Kapso (no con una Meta app propia) y permisos para editar el número.

### 4.1. Documentos

Meta acepta **1 a 3 archivos** en **PDF, JPG o PNG** de **5 MB máximo**.

| Qué tiene que mostrar | Documentos que sirven |
|---|---|
| Razón social | Certificado de constitución, licencia comercial, inscripción fiscal |
| Domicilio | Extracto bancario, factura de servicios, documento fiscal |

Un solo archivo puede cubrir las dos cosas: en ese caso marcá **“This file also shows the address”** (este archivo también muestra el domicilio).

Los datos del papel tienen que coincidir **exactamente** con la razón social y el domicilio cargados en el portfolio (fase 1).

### 4.2. Pasos

1. **Phone numbers → abrí el número → Overview**.
2. En la tarjeta **“Verify your business with Meta”** (o la fila **“Meta business verification”** dentro de **Setup**) → **Verify**.
3. Subí los documentos.
4. Opcional: **Check documents** para que un agente de Kapso los lea antes (se cobra de tus créditos).
5. **Continue to review** → confirmá que estás autorizado a actuar por la empresa → **Submit to Meta**.

### 4.3. Límites y estados

- Son **3 intentos por empresa** (por portfolio), compartidos entre proyectos. Cada envío que Meta recibe cuenta, incluso si lo rechaza.
- Estados:

| Estado | Significado | Qué hacer |
|---|---|---|
| Checking | Kapso está leyendo el estado de Meta | Esperar unos segundos |
| Not verified | No se envió nada todavía | Verify |
| In review | Meta está revisando | Esperar el mail |
| Changes requested | Meta rechazó los documentos | **Fix**, reemplazar el archivo marcado |
| Not verified + “review stopped” en Issues | Meta descartó el envío | **Start again** |
| Verify in Meta | Kapso no puede enviar, o se usaron los 3 intentos | Verificar en Security Center |
| Revoked | Meta quitó la verificación | Volver a verificar |
| Verified | Listo | Nada |

Motivos de rechazo frecuentes: `LEGAL_NAME_NOT_FOUND_IN_DOCUMENTS` (falta la razón social) y `ADDRESS_NOT_FOUND_IN_DOCUMENTS` (falta el domicilio). Se corrige reemplazando el archivo señalado; cada reenvío gasta un intento.

### 4.4. Qué gana y qué no

- La verificación es **del portfolio**: sirve para todos los números y proyectos.
- **No es obligatoria para mandar**, pero sin ella el tope queda en el inicial.
- Ayuda a subir el límite de mensajería, pero **no lo sube sola**: Meta lo sube por calidad de envío. No prometas 2.000 mensajes por día solo por verificar.

**Criterio de terminado:** estado **Verified** (o decisión consciente de seguir sin verificar, aceptando el tope inicial).

---

## Fase 5 — Cobro de Meta

**Tiempo:** 15 minutos. **Depende de:** fase 2. **Bloquea:** fase 6 (plantillas) y fase 11 (difusiones).

En Kapso: **Phone numbers → desplegá el número → tarjeta “Meta message fees”**.

| Modo | Quién le paga a Meta | Dónde se carga | Ojo |
|---|---|---|---|
| **Kapso credits** | Kapso, y te descuenta del saldo del proyecto | Saldo del proyecto en Kapso | Si no hay saldo, los envíos que se cobran se pausan |
| **Pay Meta directly** | La empresa | Meta Billing Hub: <https://business.facebook.com/latest/billing_hub/accounts/details> | Meta maneja método de pago, datos fiscales y fallas |

- El modo aplica a **todo el WABA**, no a un número.
- El cambio de créditos de Kapso a tarjeta de Meta **no tiene vuelta atrás** para ese WABA. Si más adelante hay que cambiarlo, es un WABA nuevo y migración del número.
- Si Meta rechaza los envíos de plantilla, los errores típicos son: *Payment method required*, *not payment eligible*, *not eligible to send template messages*. Se arreglan con método de pago activo + datos del negocio + datos fiscales + WABA **Approved**.

**Criterio de terminado:** la tarjeta **Meta message fees** está en verde (o con saldo/créditos disponibles), y el WABA figura como **Approved** en <https://business.facebook.com/latest/settings/whatsapp_account>.

---

## Fase 6 — Plantilla aprobada por Meta

**Tiempo:** hasta 24 horas de revisión. **Depende de:** fases 2 y 5.

Las difusiones solo pueden mandar **plantillas aprobadas**. No se puede mandar texto libre.

### 6.1. Crear la plantilla

En Kapso: **WhatsApp → Templates → Create template** (o **Sync from WhatsApp** si ya las creaste en WhatsApp Manager; el sync está deshabilitado para el sandbox).

### 6.2. Restricciones del CRM (importante)

La función `kapso-difusion` solo acepta plantillas **compatibles**. Si no cumple esto, aparece como incompatible y no se puede enviar:

| Permitido | Prohibido |
|---|---|
| Variables posicionales `{{1}}`, `{{2}}` | Encabezado con variables |
| Categoría **MARKETING** (promos) o **UTILITY** (aviso de pedido/envío) | Categoría **AUTHENTICATION** |
| Texto simple y botones fijos | Encabezado con imagen, video o documento |
| | Botones con variable, de copiar código, flow o catálogo |

- Poné un pie del tipo **“Respondé BAJA para no recibir más”**. Es buena práctica y el CRM ya excluye a quien pide la baja.
- La categoría **MARKETING** se cobra distinto que **UTILITY**. Elegí la que corresponda de verdad: una promo marcada como utilidad puede ser rechazada.

### 6.3. Estados

`PENDING` (en revisión) → `APPROVED` (lista) o `REJECTED`.

- Si la rechazan, **no se edita**: se crea una **New version** (`nombre_v2`) y se vuelve a enviar.
- Motivos típicos de rechazo: falta de verificación del negocio, contenido que viola políticas, categoría mal elegida, multimedia de baja calidad, texto engañoso o tipo spam.

**Criterio de terminado:** la plantilla que vas a usar está `APPROVED` y es **compatible** según el selector del CRM (fase 11).

---

## Fase 7 — Vincular el número en el CRM

**Tiempo:** 5 minutos. **Depende de:** fase 2.

Esto es lo que hace que los mensajes de **ese** número lleguen a **esa** cuenta del CRM.

1. Entrá al CRM como **administrador de plataforma**.
2. **Cuentas → la cuenta que va a atender el número → sección WhatsApp**.
3. En **“Identificador del número en Kapso”** pegá el **Phone number ID** (solo dígitos, 8 a 20).
4. Opcional: en **“Teléfono (opcional, para reconocerlo)”** poné el número visible, ej. `+54 9 11 5555-1234`.
5. **Vincular a esta cuenta**.
6. Verificá que aparezca como **Vinculado** con el número visible.

### Errores posibles

| Mensaje | Causa | Solución |
|---|---|---|
| «Ese número ya está vinculado a la cuenta X» | El número está activo en otra cuenta | Desvincularlo de la otra cuenta primero |
| «El ID del número de Kapso… solo dígitos, entre 8 y 20» | Pegaste el teléfono o un ID con guiones | Pegar el Phone number ID, sin espacios ni símbolos |
| No aparece el número en la lista de la cuenta | Se guardó en otra cuenta | Revisar en qué cuenta quedó |

> Si el número ya estaba desvinculado en la misma cuenta, al volver a vincular el mismo ID **se reactiva solo**. No hace falta crear otra fila.

**Criterio de terminado:** el número aparece como **Vinculado** en la cuenta correcta.

---

## Fase 8 — Webhook del número nuevo

**Tiempo:** 15 minutos. **Depende de:** fase 2. **Si falta, no llega ningún mensaje al CRM.**

El webhook es **por número**. El del sandbox no cubre al número nuevo.

### 8.1. Datos del webhook

| Campo | Valor |
|---|---|
| URL | `https://dzabqnznnotkztrdextl.supabase.co/functions/v1/kapso-webhook` |
| Eventos | al menos `whatsapp.message.received` |
| Secreto | el mismo valor de `KAPSO_WEBHOOK_SECRET` |

La función responde `200` a todo lo demás (`sent`, `delivered`, `read`, `failed`) y lo ignora, así que suscribirse solo al mensaje entrante es suficiente.

La URL usa el dominio estándar de Supabase. Si el proyecto tuviera un dominio propio, la dirección real está en **Supabase → Project Settings → API → Project URL**.

### 8.2. Crearlo desde el panel de Kapso

1. **Connected numbers → el número → Edit**.
2. En **Webhook destination URL**, pegá la URL de arriba.
3. Elegí el evento `whatsapp.message.received`.
4. En el secreto, pegá **exactamente** el valor de `KAPSO_WEBHOOK_SECRET`.
5. Guardar.

### 8.3. Crearlo por API (alternativa exacta)

```bash
curl -X POST "https://api.kapso.ai/platform/v1/whatsapp/phone_numbers/<PHONE_NUMBER_ID>/webhooks" \
  -H "X-API-Key: <KAPSO_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "whatsapp_webhook": {
      "kind": "kapso",
      "url": "https://dzabqnznnotkztrdextl.supabase.co/functions/v1/kapso-webhook",
      "events": ["whatsapp.message.received"],
      "secret_key": "<KAPSO_WEBHOOK_SECRET>"
    }
  }'
```

> No pegues `KAPSO_API_KEY` ni el secreto en un chat, un issue ni un archivo del repo. Usá variables de entorno de tu terminal.

### 8.4. Si perdiste el secreto

`npx supabase secrets list --project-ref dzabqnznnotkztrdextl` muestra solo el hash, no el valor. Si no lo tenés, hay que rotarlo y actualizarlo en **todos** los webhooks (sandbox incluido):

```bash
# 1) Generar uno nuevo (32 bytes en hexadecimal)
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 2) Guardarlo en Supabase
npx supabase secrets set KAPSO_WEBHOOK_SECRET=<VALOR_NUEVO> --project-ref dzabqnznnotkztrdextl

# 3) Actualizar el mismo valor en el webhook del número nuevo y en el del sandbox
```

Si te olvidás de alguno, ese número empieza a responder `401 invalid signature` y los mensajes **no se registran**.

### 8.5. Confirmar que la función está desplegada

```bash
npx supabase functions list --project-ref dzabqnznnotkztrdextl
```

Si **no** aparece `kapso-webhook`:

```bash
npx supabase functions deploy kapso-webhook --project-ref dzabqnznnotkztrdextl --use-api --no-verify-jwt
```

- `--no-verify-jwt` es obligatorio: Kapso no manda token de Supabase; la seguridad es la firma HMAC.
- Requiere `SUPABASE_ACCESS_TOKEN` en el entorno.
- **No despliegues** `supabase/functions/whatsapp/`: es un diseño viejo, está sin trackear y usa otro contrato de payload.

### 8.6. Si viniste del sandbox

- No hace falta tocar `KAPSO_PHONE_NUMBER_ID`. Ese atajo es para un solo número y apunta al sandbox: si lo cambiás, podés mandar los mensajes del sandbox a la cuenta principal.
- El enrutado correcto es el de la fase 7 (tabla `whatsapp_numeros`). Cuando el número está en la tabla, la tabla gana.

**Criterio de terminado:** el webhook del número nuevo apunta a la URL de arriba, con el evento `whatsapp.message.received` y el secreto correcto; la función `kapso-webhook` figura desplegada.

---

## Fase 9 — Verificación técnica previa a la prueba

**Tiempo:** 10 minutos. **Depende de:** fases 7 y 8.

### 9.1. Funciones desplegadas

```bash
npx supabase functions list --project-ref dzabqnznnotkztrdextl
```

Esperado: `kapso-webhook` (y `users`, `cuentas`). Si vas a usar difusiones, también `kapso-difusion`.

### 9.2. Migraciones de difusiones aplicadas en la base remota

```bash
npm run db:psql -- -c "select column_name from information_schema.columns where table_name = 'difusiones' and column_name in ('plantilla_nombre','whatsapp_numero_id') order by 1"
```

Esperado: dos filas (`plantilla_nombre`, `whatsapp_numero_id`). Si no devuelve nada:

```bash
npm run db:push
```

Requiere `.env.scripts`. No corras `db:push` sin pedido explícito si hay migraciones de otras personas pendientes.

### 9.3. Comprobación local de la lógica (sin red)

```bash
node supabase/functions/kapso-webhook/firma.prueba.mjs
node supabase/functions/kapso-webhook/mensaje.prueba.mjs
node supabase/functions/kapso-webhook/procesar.prueba.mjs
node supabase/functions/kapso-webhook/respuesta.prueba.mjs
node supabase/functions/kapso-difusion/difusion.prueba.mjs
```

Esperado: `ok` en todos.

### 9.4. Calidad del repo (si tocaste código)

```bash
npm run typecheck
npm run lint
npm run build
```

**Criterio de terminado:** funciones desplegadas, migraciones presentes y pruebas locales en verde.

---

## Fase 10 — Prueba punta a punta

**Tiempo:** 10 minutos. **Depende de:** todas las anteriores.

Usá un celular que **nunca le haya escrito** a ese número.

| # | Acción | Resultado esperado | Dónde se ve |
|---|---|---|---|
| 1 | Mandar **“hola”** desde el celular | Llega una respuesta automática | WhatsApp |
| 2 | Revisar el CRM | Se creó el cliente y quedó una nota con el mensaje | Clientes / ficha del cliente |
| 3 | Mandar otro mensaje enseguida | **No** contesta de nuevo (ventana de 30 min por cliente) | WhatsApp |
| 4 | Mandar **“BAJA”** | Confirma la baja y el cliente queda con la etiqueta **“No enviar WhatsApp”** | Ficha del cliente |
| 5 | Revisar en Difusiones | Ese cliente aparece excluido por baja | Difusiones → revisión previa |
| 6 | Esperar 30 min y mandar “hola” otra vez | Vuelve a contestar (la ventana es deslizante) | WhatsApp |
| 7 | Revisar el texto configurado | Se usa la respuesta de la empresa si existe; si no, la de por defecto | Pantalla **WhatsApp** del CRM |

### Si no contesta o no registra nada

Revisar en este orden:

1. **Webhook del número** (fase 8): URL, evento y secreto.
2. **Número vinculado** en Cuentas (fase 7). Sin esto, el mensaje se descarta con el log `kapso-webhook.numero_sin_cuenta_vigente`.
3. **Cuenta vigente** (fase 1.2). Una cuenta suspendida o con prueba vencida no registra ni contesta.
4. **Logs de la función** en Supabase → Edge Functions → `kapso-webhook`.
5. **`KAPSO_RESPUESTA_AUTOMATICA`**: si está en `no`, registra pero no contesta.
6. **`KAPSO_API_KEY`**: sin ella, registra pero no contesta (`kapso-webhook.sin_api_key`).

**Criterio de terminado:** los 7 puntos de la tabla se cumplen.

---

## Fase 11 — Difusiones

**Tiempo:** 30 minutos la primera vez. **Depende de:** fases 5, 6, 7 y 10.

### 11.1. Desplegar la función (si falta)

```bash
npx supabase functions list --project-ref dzabqnznnotkztrdextl
npx supabase functions deploy kapso-difusion --project-ref dzabqnznnotkztrdextl --use-api
```

`DIFUSION.md` todavía dice «sin desplegar». Verificá el estado real antes de asumir.

### 11.2. Activar el módulo en la cuenta

1. **Cuentas → la cuenta → El plan**.
2. Tildá el complemento **Difusiones**. Se marca solo **Clientes** porque lo requiere.
3. Guardar.

El módulo es un **complemento**: no viene en ningún plan, se activa por cuenta. Los administradores de la cuenta lo ven; a un vendedor hay que dárselo por usuario.

### 11.3. Consentimiento

Solo reciben quienes tienen la etiqueta **`Acepta WhatsApp`** y **no** tienen **`No enviar WhatsApp`**.

- Para marcar de a uno: ficha del cliente → etiquetas.
- Para marcar un grupo: **Difusiones → Destinatarios →** botón de sumar consentimiento (marca hasta 500 por vez, nunca toca a quien pidió la baja y deja registro en la auditoría de cada ficha).

> No etiquetes a todo el mundo sin consentimiento real. Meta cobra por mensaje y castiga la calidad del número si la gente reporta o bloquea.

### 11.4. Enviar

1. **Difusiones → Nueva difusión**.
2. Elegí la **plantilla aprobada** (si la cuenta tiene un solo número, lo toma solo; si tiene varios, elegí el número).
3. Completá las variables de la plantilla.
4. Elegí a quiénes.
5. **Revisión previa / simulación**: te dice a cuántos llega, a quién excluye y por qué (sin consentimiento, baja, sin teléfono, etc.) y te muestra el mensaje.
6. Mandá una **tanda chica** (25 a 50) la primera vez.

### 11.5. Topes que hay que respetar

| Tope | Valor | Nota |
|---|---|---|
| Meta, cuenta nueva | 250 personas por día | Es del **portfolio**, no del número. Sube por calidad, no por pagar. |
| CRM, por envío | 500 destinatarios | Configurable con `KAPSO_DIFUSION_MAX`. |
| CRM, por cuenta cada 24 h | 1.000 destinatarios | Configurable con `KAPSO_DIFUSION_MAX_DIA`. |
| Kapso Free | 2.000 mensajes por mes | Cuentan los enviados y los recibidos. |
| Kapso Pro | 100.000 mensajes por mes | US$ 25/mes, 3 números. |

Con la cuenta nueva, el número que manda es **250 por día**: no programes una difusión de 500 el primer día.

### 11.6. Si algo falla

| Código | Significado | Qué hacer |
|---|---|---|
| `no_number` | La cuenta no tiene número vinculado en `whatsapp_numeros` | Fase 7 |
| `number_required` | La cuenta tiene varios números y no elegiste | Elegir el número |
| `template_incompatible` | La plantilla tiene algo que el CRM no soporta | Crear una versión compatible (fase 6.2) |
| `template_unverified` | Kapso no pudo verificar la plantilla | Revisar que esté `APPROVED` en el WABA del número |
| `no_consent_tag` | No existe la etiqueta `Acepta WhatsApp` | Crearla en Etiquetas |
| `nobody` | Nadie cumple las condiciones | Revisar etiquetas y bajas |
| `daily_limit` | Se pasó el tope diario del CRM | Esperar 24 h |
| `result_unknown` | Se cortó la red y no se sabe si Kapso recibió el envío | **No reintentar**: revisar el historial antes |

**Criterio de terminado:** una difusión de prueba chica llega, y el historial muestra enviados/entregados/leídos.

---

## Orden y tiempos reales

| Fase | Depende de | Tiempo | Se puede paralelizar |
|---|---|---|---|
| 1. Portfolio | — | 30 min | — |
| 2. Conectar número | 1 | 10-20 min | — |
| 3. Display name | 2 | 0-48 h | Sí, con 4, 5 y 6 |
| 4. Verificación | 2 | minutos-24 h | Sí |
| 5. Cobro de Meta | 2 | 15 min | Sí |
| 6. Plantilla | 2 y 5 | hasta 24 h | Sí |
| 7. Vincular en CRM | 2 | 5 min | Sí |
| 8. Webhook | 2 | 15 min | Sí |
| 9. Verificación técnica | 7 y 8 | 10 min | — |
| 10. Prueba punta a punta | todas | 10 min | — |
| 11. Difusiones | 5, 6, 7 y 10 | 30 min | — |

**Total realista: 1 a 2 días hábiles.** Lo único que tarda de verdad es la revisión de Meta (nombre, negocio y plantilla). No prometas difusión el mismo día que conectás el número.

---

## Costos (estimados — Meta aún no está conectado)

> **Nota:** Como todavía no se aprobó la conexión con Meta, los valores de abajo son **referenciales** y se confirman una vez que se active la producción.

Hay **dos facturas** y un **gasto único**. El CRM ya está programado: conectar el número no tiene costo de desarrollo.

### 1. Gasto único (implementación)

| Concepto | Quién cobra | Cuánto |
|---|---|---|
| Conectar el número a la API | Meta | **US$ 0** (una vez aprobado) |
| Verificar el negocio | Meta | **US$ 0** (3 intentos por portfolio) |
| Revisar el nombre visible | Meta | **US$ 0** |
| Crear plantillas | Meta | **US$ 0** (la revisión es gratis; el envío se cobra) |
| Chequeo previo de documentos (opcional) | Kapso | Sin precio fijo publicado: se descuenta de los **créditos** como cualquier uso de IA |
| SIM o línea nueva | Tu operador | Lo que cobre el operador. No lo cobra Meta ni Kapso |

**En resumen: la implementación en sí cuesta US$ 0.** Solo pagás la línea si no la tenés. El plan Free de Kapso alcanza para conectar **un** número (incluye US$ 2 de crédito de bienvenida).

### 2. Costo mensual fijo (futuro, al activar producción)

| Concepto | Cuánto | Qué incluye |
|---|---|---|
| Kapso Free | **US$ 0/mes** | 1 número conectado, 2.000 mensajes/mes, sandbox y número de EE.UU. |
| Kapso Pro | **US$ 25/mes** | 3 números, 100.000 mensajes/mes, después US$ 0,002 por mensaje y US$ 10 por número extra |
| Kapso Platform | **US$ 299/mes** | 50 números, 1.000.000 mensajes/mes |
| Meta | **US$ 0 fijo** | No hay abono: se paga solo por mensaje entregado |

- Los **2.000 mensajes del plan Free** son del conteo de Kapso (enviados y recibidos por la API), no del cupo de Meta. Si una difusión de 500 más las respuestas del bot lo acercan al tope, el siguiente escalón es Pro: Free no publica precio por excedente.
- Kapso pasa las tarifas de Meta **sin recargo**.

### 3. Costo por mensaje (tarifas oficiales de Meta desde el 1/10/2026)

La tarifa la define el **país del destinatario**, no el del número que envía. Precios en USD por mensaje **entregado** (si no se entrega, no se cobra):

| Categoría | Argentina | Resto de Latinoamérica (Bolivia incluida) |
|---|---|---|
| **Marketing** (promos, difusiones) | US$ 0,0618 | US$ 0,0740 |
| **Utilidad** (pedido, envío) | US$ 0,0260 | US$ 0,0113 |
| **Servicio** (lo que contesta el bot) | US$ 0,0260 | US$ 0,0113 |
| Lo que escribe el cliente | US$ 0 | US$ 0 |

Reglas que cambian el número final:

- **1.000 mensajes de servicio gratis por número y por mes** (desde el 1.001 se cobra). No se acumulan.
- **La utilidad dentro de la ventana de 24 h también se cobra** desde octubre de 2026. Ya no hay «respuestas gratis» ilimitadas.
- Marketing no tiene descuento por volumen; utilidad y autenticación sí, pero recién en volúmenes altos.
- Reacciones y respuestas dentro de un anuncio con punto de entrada gratuito (hasta 7 días): **US$ 0**.

### 4. Ejemplos concretos (futuro)

| Escenario | Cuenta | Kapso | Meta | Total del mes |
|---|---|---|---|---|
| 1 número, bot contesta 1.000 mensajes (todo dentro del cupo gratis) y sin difusiones | Argentina | Free US$ 0 | US$ 0 | **US$ 0** |
| 1 número + difusión de 500 marketing | Argentina | Free US$ 0 | 500 × 0,0618 = US$ 30,90 | **US$ 30,90** |
| 1 número + difusión de 1.000 marketing | Argentina | Pro US$ 25 (el Free no llega) | 1.000 × 0,0618 = US$ 61,80 | **US$ 86,80** |
| 1 número + 3.000 mensajes de servicio | Argentina | Free US$ 0 | 2.000 × 0,0260 = US$ 52,00 | **US$ 52,00** |
| 1 número + difusión de 500 marketing | Bolivia | Free US$ 0 | 500 × 0,0740 = US$ 37,00 | **US$ 37,00** |
| 1 número + 1.000 avisos de pedido (utilidad) | Bolivia | Free US$ 0 | 1.000 × 0,0113 = US$ 11,30 | **US$ 11,30** |

> Los totales son la suma de Kapso + Meta. La línea telefónica y los impuestos de tu país van aparte.

### 5. Quién paga qué (futuro)

- **Tarjeta en Meta (recomendado para una empresa):** Meta le cobra a la empresa, en dólares, con su método de pago y sus datos fiscales.
- **Créditos de Kapso:** Kapso le paga a Meta y te descuenta del saldo. Si el saldo se agota, los envíos que se cobran se pausan.
- El modo elegido aplica a **todo el WABA** y **no tiene vuelta atrás** de créditos a tarjeta.

Verificá el número exacto con la calculadora de Kapso (elegí país y cantidad): <https://kapso.com/whatsapp-api-pricing-calculator>

---

## Problemas frecuentes

| Síntoma | Causa probable | Solución |
|---|---|---|
| El número no conecta: «already linked» | Está en otro WABA, proveedor o proyecto | Liberarlo antes; si es de otro proveedor, seguir la recuperación de coexistencia |
| Meta pide SMS en vez de conectar | Flujo equivocado o número ya usado | Cancelar y reintentar por **Bring your own SIM**; confirmar que el número no esté en WhatsApp |
| WABA «Review pending» por días | Falta información del negocio | Completar la información del portfolio; Kapso reintenta solo |
| Error `401 invalid signature` en la función | El secreto del webhook no coincide | Pegar el mismo `KAPSO_WEBHOOK_SECRET` en Kapso |
| Llega el mensaje a Kapso pero no al CRM | Número no vinculado en Cuentas | Fase 7 |
| Contesta pero no guarda | Cuenta suspendida o prueba vencida | Fase 1.2 |
| No contesta nunca | `KAPSO_RESPUESTA_AUTOMATICA=no`, sin `KAPSO_API_KEY`, o respuesta desactivada en la empresa | Revisar secretos y la pantalla **WhatsApp** del CRM |
| *Payment method required* al enviar plantilla | Cobro de Meta incompleto | Fase 5 |
| La plantilla no aparece para difundir | `PENDING`, `REJECTED`, o incompatible | Fase 6 |
| `Meta blocked this template because… not payment eligible` | WABA sin método de pago aprobado | Fase 5 |
| El tope es 250 aunque el plan de Kapso diga más | El tope es de Meta, no de Kapso | Enviar de a poco y cuidar la calidad |

---

## Lo que NO hay que hacer

- No conectes tu número personal de WhatsApp.
- No elijas **“Use a display name with a virtual number instead”** en Meta.
- No despliegues `supabase/functions/whatsapp/` (diseño viejo, sin trackear).
- No borres ni desconectes el sandbox: sirve para seguir mostrando el CRM.
- No cambies el secreto del webhook sin actualizarlo en **todos** los números.
- No mandes difusiones sin plantilla `APPROVED` ni sin cobro de Meta resuelto.
- No reinicies la conexión del número mientras el WABA esté en revisión.
- No etiquetes clientes con `Acepta WhatsApp` sin consentimiento real.
- No commitees secretos, IDs de sesión ni `KAPSO_API_KEY`.

---

## Registro de ejecución

Completar a medida que se avanza. No borrar: sirve para la próxima conexión.

| Fase | Fecha | Quién | Resultado | Observaciones |
|---|---|---|---|---|
| 1. Portfolio | | | | |
| 2. Número conectado | | | Phone number ID: | |
| 3. Display name | | | Estado: | |
| 4. Verificación | | | Estado: | |
| 5. Cobro de Meta | | | Modo: | |
| 6. Plantilla | | | ID / nombre: | |
| 7. Vínculo en CRM | | | Cuenta: | |
| 8. Webhook | | | | |
| 9. Verificación técnica | | | | |
| 10. Prueba punta a punta | | | | |
| 11. Difusión de prueba | | | Enviados: | |

---

## Pendientes y datos que hay que confirmar en la página

No dar por sentado ninguno de estos puntos: cambian con el tiempo.

- [ ] Plan actual de Kapso y cantidad de números conectados (el sandbox normalmente no cuenta como número conectado).
- [ ] Si el portfolio ya está creado y con qué razón social y domicilio.
- [ ] Si `kapso-webhook` y `kapso-difusion` están desplegadas (fase 9).
- [ ] Si la migración de difusiones está aplicada en la base remota (fase 9.2).
- [ ] Si el número elegido es SIM nueva o línea fija (cambia el método de verificación).
- [ ] Precios de Meta para el país del número (los de este documento son de Argentina).

---

## Fuentes

- [Conectar un número en Kapso](https://docs.kapso.ai/docs/how-to/whatsapp/connect-whatsapp)
- [Verificación del negocio desde Kapso](https://docs.kapso.ai/docs/whatsapp/business-verification)
- [Nombres visibles](https://docs.kapso.ai/docs/whatsapp/display-names)
- [Webhooks de WhatsApp](https://docs.kapso.ai/docs/platform/webhooks/overview)
- [Seguridad de webhooks](https://docs.kapso.ai/docs/platform/webhooks/security)
- [Ciclo de vida de plantillas](https://docs.kapso.ai/docs/whatsapp/templates/lifecycle)
- [Cobro de mensajes de Meta](https://docs.kapso.ai/docs/whatsapp/meta-message-billing)
- [Problemas de pago](https://docs.kapso.ai/docs/whatsapp/payment-method-troubleshooting)
- [Broadcasts de Kapso](https://docs.kapso.ai/docs/platform/broadcasts/overview)
- [Precios de Kapso](https://kapso.com/pricing) y [calculadora](https://kapso.com/whatsapp-api-pricing-calculator)
- [Límites de mensajería de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits)
