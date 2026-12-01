# Difusiones (envío masivo) por WhatsApp con Kapso

Estado: **propuesta + Edge Function escrita, sin desplegar ni probar contra Kapso.** Falta la migración (la hace Juan) y que Pedro decida el despliegue.

## Decisión: Broadcasts nativas de Kapso

Cubren el caso, así que **no enviamos uno por uno**:

- Kapso reparte los envíos y los espacia solo según el límite de WhatsApp; no hay que limitar el ritmo del lado nuestro ([rate-limits](https://docs.kapso.ai/api/rate-limits.md): «Broadcasts are not affected by this»).
- Una sola llamada de alta por hasta 1.000 destinatarios, métricas de entrega/lectura/respuesta y corte automático si Meta restringe la cuenta ([api](https://docs.kapso.ai/docs/platform/broadcasts/api.md)).
- Omite solos a quienes se dieron de baja de marketing desde WhatsApp (`suppressed_count`, sin cobro) ([marketing-opt-outs](https://docs.kapso.ai/docs/whatsapp/templates/marketing-opt-outs.md)).
- Uno por uno nos obligaría a manejar nosotros reintentos, 429, el tope de ejecución de una Edge Function y el estado de cada mensaje.

## Qué dice la documentación

| Tema | Dato | Fuente |
|---|---|---|
| Crear | `POST https://api.kapso.ai/platform/v1/whatsapp/broadcasts`, header `X-API-Key`, body `{"whatsapp_broadcast":{"name","phone_number_id","whatsapp_template_id"}}`. Nace en `draft`. | [api](https://docs.kapso.ai/docs/platform/broadcasts/api.md), [create-broadcast](https://docs.kapso.ai/api/platform/v1/broadcasts/create-broadcast.md) |
| Plantilla | Solo plantillas **aprobadas** y número de **producción** (no sandbox). No se puede mandar texto libre. `whatsapp_template_id` = id de Meta. | [overview](https://docs.kapso.ai/docs/platform/broadcasts/overview.md) |
| Destinatarios | `POST …/broadcasts/{id}/recipients`, hasta **1.000 por pedido**, `phone_number` con «+», variables por destinatario en `components` (`parameter_name` + `text`). Duplicados se omiten; devuelve `added`, `duplicates`, `errors`. | [api](https://docs.kapso.ai/docs/platform/broadcasts/api.md) |
| Enviar | `POST …/broadcasts/{id}/send` (asíncrono → `sending`). También `…/schedule` con `scheduled_at`. | [api](https://docs.kapso.ai/docs/platform/broadcasts/api.md) |
| Estado | `GET …/broadcasts/{id}`: `sent/delivered/read/responded/failed/pending/suppressed_count`, `stop_reason`. Estados: draft, scheduled, sending, completed, stopped, failed. Por destinatario: `GET …/recipients?page=&per_page=`. | [api](https://docs.kapso.ai/docs/platform/broadcasts/api.md), [overview](https://docs.kapso.ai/docs/platform/broadcasts/overview.md) |
| Pausa | **No hay pausa ni reanudar.** Se puede **detener** (`PATCH …/broadcasts/{id}` con `status: "stopped"`, solo en `sending`; los pendientes quedan sin enviar) o cancelar una programada (`…/cancel`). | [api](https://docs.kapso.ai/docs/platform/broadcasts/api.md) |
| Límites de Kapso | Por API key y por minuto: Free 100, Pro 2.000, Platform/Enterprise 4.000 (header `Retry-After: 60` en 429). Máximo total por broadcast: **no documentado**. | [rate-limits](https://docs.kapso.ai/api/rate-limits.md) |
| Límite de WhatsApp | Lo fija el *messaging tier* de la cuenta de WhatsApp Business (Kapso remite a Meta; no lo documenta). | [rate-limits](https://docs.kapso.ai/api/rate-limits.md) → [Meta](https://developers.facebook.com/docs/whatsapp/messaging-limits/) |
| Plantillas | `POST https://api.kapso.ai/meta/whatsapp/v24.0/{business_account_id}/message_templates`; categoría `MARKETING`/`UTILITY`/`AUTHENTICATION`; revisión de Meta «hasta 24 h». | [create-or-update](https://docs.kapso.ai/api/meta/whatsapp/templates/create-or-update-message-template.md), [lifecycle](https://docs.kapso.ai/docs/whatsapp/templates/lifecycle.md) |
| Opt-in | **Kapso no lo gestiona ni lo exige.** Solo registra los opt-out que llegan de WhatsApp. No hay API para dar de baja/alta a un contacto. | [marketing-opt-outs](https://docs.kapso.ai/docs/whatsapp/templates/marketing-opt-outs.md) |

Dudas sin cerrar en la doc (a probar con un número propio antes de usar en serio): formato exacto de teléfono en recipients (los ejemplos usan «+»; lo mandamos así), si las plantillas con variables **posicionales** (`{{1}}`) funcionan en broadcasts (todos los ejemplos son con nombre → **crear las plantillas con `parameter_format: "NAMED"`**), y los valores posibles de `status` por destinatario.

## Consentimiento y bajas (decisión de producto, hay que confirmarla)

El consentimiento es responsabilidad nuestra (Kapso no lo pide). Propuesta con lo que el CRM ya tiene, sin columnas nuevas:

- Etiqueta **«Acepta WhatsApp»** = el cliente dio su consentimiento. La marca una persona a mano (o la landing con `automation.tagIds` si el formulario trae la casilla de aceptación). Sin esa etiqueta no se le manda nada.
- Etiqueta **«No enviar WhatsApp»** = pidió la baja. **Manda sobre el consentimiento**: aunque tenga las dos, se excluye.
- Si la cuenta no tiene la etiqueta «Acepta WhatsApp», la función se niega a enviar (409) y explica cómo crearla.
- Las etiquetas se buscan por nombre sin importar mayúsculas ni acentos, dentro de la cuenta.
- **Bajas automáticas (lo tiene que hacer el webhook, que es de Pedro):** si un cliente contesta «BAJA», «STOP» o «no quiero recibir más», `kapso-webhook` debería ponerle «No enviar WhatsApp». Además, en cada envío conviene que la plantilla tenga un pie «Respondé BAJA para no recibir más». Si Meta registra un opt-out por su lado, Kapso igual lo omite (red de seguridad, no reemplaza lo anterior).
- Para mandar masivo, la plantilla debe ser de categoría MARKETING (o UTILITY si de verdad lo es); fuera de la ventana de 24 h WhatsApp solo admite plantillas aprobadas, y las broadcasts ya son solo plantillas.

## Edge Function `supabase/functions/kapso-difusion/`

- `index.ts` (Deno, `fetch` directo; solo `supabase-js`, como `users` y `cuentas`) y `difusion.ts` (lógica pura) con `difusion.prueba.mjs` (`node supabase/functions/kapso-difusion/difusion.prueba.mjs` → ok).
- Autenticación igual que `users`: JWT → usuario **activo** de una cuenta **activa** y sin prueba vencida. La **cuenta** tiene que tener el módulo **`difusiones`** (lo activa la plataforma por cuenta; si falta: 403 `module_missing`, «Las difusiones no están activadas en tu cuenta») y el usuario tiene que ser **administrador** (tiene todos los módulos de su cuenta, igual que `tiene_modulo()`) o un **vendedor al que un administrador le cedió `difusiones`** en `usuarios.modulos` (si no: 403 `not_allowed`, «No tenés permiso para hacer difusiones: pedíselo a un administrador»). `estado` y `detener` sirven a cualquier usuario con ese permiso sobre las difusiones de SU cuenta (no solo las propias). `users` ya no limita el módulo por rol; exige que la cuenta lo tenga y `clientes`. `cuentas` no lo incluye por defecto en una cuenta nueva (se activa al crear o editar), exige `clientes` y responde 409 `broadcast_running` si se intenta quitar con una difusión enviándose. Se publica **con** verificación de JWT.
- `POST { nombre, plantilla_id, cliente_ids[], parametros?, numero_id?, simular? }`:
  - Los clientes se leen filtrando por la cuenta del JWT (la clave de servicio salta RLS). Un id de otra cuenta sale como `no_encontrado`.
  - Excluye con motivo: `no_encontrado`, `inactivo`, `pidio_baja`, `sin_consentimiento`, `sin_telefono`, `telefono_invalido`, `telefono_repetido`, `parametro_vacio`.
  - Teléfonos: copia de `numeroWhatsapp` (`src/.../domain/whatsapp.ts`; la función no puede importar de `src/`, hay que mantenerlas iguales) + validación 549 + 10 dígitos para Argentina; sale con «+».
  - Variables de la plantilla (nombradas): `parametros: [{parameter_name:"nombre", campo:"nombre"|"apellido"|"nombre_completo"|"razon_social"} | {parameter_name, texto}]`. Una variable vacía excluye al cliente (Meta rechazaría el mensaje).
  - El **número de envío sale de `whatsapp_numeros`** de la cuenta (nunca de un `phone_number_id` del pedido). Si hay varios, se pide `numero_id`.
  - Tope por envío (`KAPSO_DIFUSION_MAX`, 500; si lo superás es error, no se recorta) y por cuenta cada 24 h (`KAPSO_DIFUSION_MAX_DIA`, 1.000).
  - `simular: true` devuelve cuántos salen y por qué se descarta el resto, sin llamar a Kapso: es el paso previo en la UI.
  - Orden: crear borrador en Kapso → anotar en `difusiones` (si no se puede anotar, no se envía) → agregar destinatarios → anotar `difusion_destinatarios` → `send`. Nunca reintenta solo (evita duplicar mensajes).
- `{ accion: "estado", id }` y `{ accion: "detener", id }`: solo sobre difusiones de la propia cuenta (se verifican en `difusiones`).
- Secretos: `KAPSO_API_KEY` (ya existe para el webhook), opcionales `KAPSO_PLATFORM_URL`, `KAPSO_DIFUSION_MAX`, `KAPSO_DIFUSION_MAX_DIA`.

## Tablas que necesita (para Juan; la función **no** funciona sin ellas)

Propuesta, con el patrón de cuentas del repo (`cuenta_id`, `trg_00_cuenta_sellar`, política restrictiva `aislar_cuenta`; la función escribe con clave de servicio):

```sql
create table public.difusiones (
  id bigint generated always as identity primary key,
  cuenta_id bigint not null references public.cuentas (id),
  usuario_id uuid references public.usuarios (id) on delete set null,
  nombre text not null,
  kapso_broadcast_id text not null unique,
  plantilla_id text not null,
  whatsapp_numero_id bigint references public.whatsapp_numeros (id),
  estado text not null default 'borrador'
    check (estado in ('borrador','enviando','completada','detenida','fallida')),
  total_pedidos int not null default 0,
  total_excluidos int not null default 0,
  total_agregados int,            -- lo que Kapso aceptó; cuenta para el tope diario
  excluidos jsonb,                -- {"sin_consentimiento": 3, ...}
  metricas jsonb,                 -- última consulta de estado
  error text,
  creada_en timestamptz not null default now(),
  iniciada_en timestamptz,
  terminada_en timestamptz
);
create index difusiones_cuenta_idx on public.difusiones (cuenta_id, creada_en desc);

create table public.difusion_destinatarios (
  id bigint generated always as identity primary key,
  difusion_id bigint not null references public.difusiones (id) on delete cascade,
  cuenta_id bigint not null references public.cuentas (id),
  cliente_id bigint references public.clientes (id) on delete set null,
  telefono text not null,
  parametros jsonb
);
create index difusion_destinatarios_idx on public.difusion_destinatarios (difusion_id);
create index difusion_destinatarios_cliente_idx on public.difusion_destinatarios (cliente_id);
```

Con RLS + `aislar_cuenta`, `select` para `authenticated` (el historial se lista en el CRM) y sin permisos de escritura directa. Se usan tablas propias porque `auditoria.entidad` tiene un CHECK que no admite «difusiones».

## Pendiente / a decidir

1. Que Juan confirme o ajuste las tablas (y la migración).
2. Pedro: webhook que marque «No enviar WhatsApp» ante «BAJA»/«STOP».
3. Crear las etiquetas por cuenta y la plantilla de prueba (NAMED, MARKETING, con pie de baja) y probar con un número propio antes de desplegar.
4. UI (no hecha): en Clientes, acción «Enviar difusión» sobre la selección → `simular` → confirmar → `enviar`; pantalla con `estado` y botón «Detener».
5. La API key de Kapso es del proyecto entero, no por cuenta: el aislamiento entre cuentas depende de esta función (número de la cuenta, clientes de la cuenta). Las plantillas del proyecto son compartidas entre cuentas: si no se quiere que una cuenta use plantillas de otra, agregar una lista de plantillas permitidas por cuenta.
6. Los 24 h de ventana y la calidad del número: demasiados bloqueos/reportes bajan el *tier* de Meta; por eso el tope diario conservador.

## Contrato de la función (para la UI)

Todas las acciones son `POST` a `/functions/v1/kapso-difusion` con la sesión de un usuario con permiso de difusiones. Éxito: `{ "data": … }`. Error: `{ "message": "…", "code": "…" }` (mismo formato que `users` y `cuentas`).

**`{ "accion": "plantillas", "numero_id"?: number }`** → `data: { numero_id, plantillas: [{ id, nombre, idioma, categoria, cuerpo, variables: string[], formato: "NAMED"|"POSITIONAL", compatible: boolean, motivo_incompatible?: string }] }`. Solo plantillas APROBADAS del WABA del número de la cuenta; las compatibles primero. `id` es el `plantilla_id` que se manda a `enviar`. Cómo se obtiene: `GET /platform/v1/whatsapp/phone_numbers/{phone_number_id}` → `business_account_id` ([get-phone-number](https://docs.kapso.ai/api/platform/v1/phone-numbers/get-phone-number.md)) y `GET /meta/whatsapp/v24.0/{business_account_id}/message_templates?status=APPROVED&limit=100` ([list-message-templates](https://docs.kapso.ai/api/meta/whatsapp/templates/list-message-templates.md)). Sin `compatible` no se puede enviar: posicionales (`{{1}}`), encabezado con variables o multimedia, botones con variable o de tipo no soportado (copiar código, flow, catálogo…), categoría AUTHENTICATION, componentes raros.

**`{ "accion": "enviar", nombre, plantilla_id, cliente_ids: number[], parametros?: [{ parameter_name, campo: "nombre"|"apellido"|"nombre_completo"|"razon_social" } | { parameter_name, texto }], numero_id?, simular? }`**
- `parametros` tiene que cubrir exactamente las `variables` de la plantilla (si falta o sobra una: 400 `invalid_params`).
- `simular: true` → `data: { simulacion: true, pedidos, a_enviar, con_consentimiento, excluidos: { motivo: n }, detalle_excluidos: [{ cliente_id, motivo }], plantilla?: { id, nombre, idioma }, muestras?: [{ cliente_id, mensaje }] }` (hasta 3 muestras con las variables ya reemplazadas). Sin tocar Kapso salvo para verificar la plantilla (si esa verificación falla, el simulacro sigue sin `plantilla` ni `muestras`).
- Envío real → `data: { id, estado: "enviando", pedidos, a_enviar, excluidos, agregados, rechazados_por_kapso: number }`. Si la plantilla no es una aprobada y compatible del número de la cuenta, no se envía (404 `template_not_found`, 409 `template_incompatible`, 409 `template_unverified`).
- Errores que la UI debería mostrar tal cual: `no_consent_tag` (409), `too_many` (400), `daily_limit` (429), `nobody` (409), `no_number` (409), `number_required` (400), `none_added` (422), `kapso_<http>` (502), `result_unknown` (502: la red se cortó o Kapso dio 5xx y no se sabe si el pedido se hizo; la UI debe pedir revisar el historial antes de reintentar. Si el fallo fue al iniciar el envío, la difusión queda «enviando» y se actualiza sola con el estado real).

**`{ "accion": "estado", id }`** → `data: { id, estado: "borrador"|"enviando"|"completada"|"detenida"|"fallida", estado_kapso, total, enviados, entregados, leidos, respondieron, fallidos, pendientes, omitidos_por_baja, motivo_corte }`.

**`{ "accion": "detener", id }`** → `data: { id, estado: "detenida", estado_kapso }`.

## Tope diario: lo que protege y lo que no

Cada envío suma lo que Kapso aceptó (`total_agregados`); mientras eso no está confirmado (envío en curso, simultáneo, o que quedó sin agregar) suma lo que iba a mandar (`total_pedidos − total_excluidos`). Es **conservador pero no atómico**: la consulta del tope y el alta de la difusión son dos pasos, así que dos envíos que lleguen en el mismo instante pueden pasarse un poco del tope (hasta un envío de más, 500 con la configuración por defecto). Para cerrarlo del todo haría falta una RPC con bloqueo por cuenta (`pg_advisory_xact_lock`) que verifique y reserve en una sola transacción.

## Cambios en la base que la función necesita

- `public.difusiones.plantilla_nombre text` (la función lo guarda al enviar; sin la columna el alta falla con `log_failed` y no se envía nada). Hay que agregarlo a `20261201110000_kapso_difusion.sql` antes de desplegar.
- `whatsapp_numeros.kapso_waba_id` **no hace falta**: el WABA se consulta a Kapso en cada pedido de plantillas.

## Lo que la documentación no confirma (probar con un número real)

- Que el `id` del listado de `message_templates` sea exactamente el `whatsapp_template_id` que acepta la broadcast (la doc dice «Meta template ID» en ambos; la función lo trata como igual).
- Que el listado traiga las variables con nombre en el texto del cuerpo (se leen del texto `{{nombre}}`, no de `example`) y el parámetro de paginación `after` (no documentado: solo se sigue si Meta informa `paging.next`; sin eso se ven hasta 100 plantillas).

## Pantalla en el CRM (hecha)

`src/components/crm/difusiones/` — botón «Difusión por WhatsApp» en Clientes (administradores y vendedores con el módulo «difusiones»).

- **Nueva difusión:** nombre, plantilla aprobada (la lista sale de la acción `plantillas`), variables (nombre, apellido, nombre completo, razón social o texto fijo), grupo (los que aceptaron, acotable por otra etiqueta; máximo 500), «Revisar antes de enviar» (simulacro: a cuántos, quién queda afuera y por qué, mensajes de muestra) y confirmación explícita.
- **Marcar consentimiento en grupo:** «¿Tus clientes ya aceptaron recibir mensajes? Marcalos de una vez». Agrega la etiqueta «Acepta WhatsApp» a un grupo con una confirmación de que dieron permiso. Nunca toca a quien tiene «No enviar WhatsApp» ni a quien no tiene teléfono; el cambio queda en la auditoría de cada ficha.
- **Historial:** estado, métricas, «Actualizar» y «Detener» (solo mientras se envía).
- Pruebas de la lógica: `node scripts/probar-difusiones.mjs`.

## Revisión independiente: correcciones (kapso-difusion)

- **La baja alcanza a todas las fichas del mismo teléfono.** El webhook marca como baja una sola ficha por teléfono. Antes, con dos fichas del mismo número (A con «No enviar WhatsApp», B sin la etiqueta), B recibía marketing. Ahora la función lee de la cuenta TODOS los clientes con alguna etiqueta de baja (de a mil, no solo los pedidos), arma el conjunto de teléfonos normalizados y excluye con motivo `pidio_baja` a todo pedido cuyo teléfono esté en él. Si esa lectura falla, no se envía nada (500 `unsubscribed_failed`).
- **Varias etiquetas de baja:** si hay más de una que coincide por nombre (diferencias de tildes o espacios), se respetan todas, ordenadas por id, igual que `clientes_marcar_acepta_whatsapp`.
- **Tiempo máximo con Kapso:** cada llamada corta a los 20 s (`AbortSignal.timeout`) y se trata como un corte de red: `kapso_network`, es decir, resultado incierto (`result_unknown` al crear o iniciar el envío).
- **`estado` no degrada ni borra:** un `draft` en Kapso ya no pasa a «borrador» una difusión local «fallida» o «detenida», ni le borra el error; `terminada_en` se fija una sola vez.
- **Doble envío:** si ya hay una difusión de la misma cuenta y plantilla en «borrador» o «enviando» creada en los últimos 2 minutos, responde 409 `duplicate_send` («Ya hay una difusión con esta plantilla enviándose o en borrador: esperá un momento»). Es una verificación, no un bloqueo atómico: dos pedidos exactamente simultáneos podrían pasar los dos.
- Códigos nuevos a mostrar: `duplicate_send` (409), `unsubscribed_failed` (500), `duplicate_check_failed` (500).

## Vincular el número de WhatsApp a una cuenta (función `cuentas`, sin SQL manual)

Solo plataforma (mismos controles que el resto de `cuentas`). El `phone_number_id` de Kapso se vincula desde Cuentas; la función escribe `whatsapp_numeros` con la clave de servicio y nunca devuelve `webhook_secreto`.

- `GET` de cuentas: cada cuenta trae `whatsapp_numeros: [{ id, numero, kapso_numero_id, activo }]` (incluye los desactivados; la UI muestra los `activo`).
- `PATCH { id, whatsapp: { accion: "vincular", kapso_numero_id: "<8-20 dígitos, como texto>", numero?: "+54 9 11 5555-1234" } }`. Idempotente. Un número ya desactivado de la misma cuenta se reactiva.
- `PATCH { id, whatsapp: { accion: "quitar", numero_id: <id de la fila> } }`: pone `activo = false` (la fila se conserva: las difusiones la referencian). Idempotente.
- El bloque `whatsapp` va solo: con `nombre`, `modulos`, etc. en el mismo pedido → 400 `whatsapp_alone`.
- Respuesta: la cuenta + `whatsapp_numeros` actualizado + `whatsapp_resultado: { accion, numero_id, sin_cambios }`.
- Errores: 400 `invalid_whatsapp` / `invalid_whatsapp_action` / `invalid_kapso_number` / `invalid_whatsapp_number` / `invalid_whatsapp_id` / `whatsapp_alone`; 404 `not_found` (cuenta inexistente, o número que no es de esa cuenta); 409 `number_in_use` («Ese número ya está vinculado a la cuenta X»); 500 `whatsapp_failed` / `list_failed`.
- Auditoría: acción `editar`, `cambios.whatsapp_numero = { antes, despues }`. La cuenta principal sigue funcionando por el atajo de los secretos (`KAPSO_PHONE_NUMBER_ID`), sin fila en la tabla.
- Prueba: `node supabase/functions/cuentas/whatsapp.prueba.mjs`.
