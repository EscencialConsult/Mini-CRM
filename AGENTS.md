# AGENTS.md — Mini-CRM

CRM multi-cuenta para PyMEs argentinas (React 19, TypeScript estricto, Vite 8, esqueleto de admin en `src/components/admin/` sobre `ra-core`, Tailwind v4, Supabase). Producto, dominio y copy en español; moneda ARS, locale `es-AR`. **Leé este archivo antes de tocar código.**

## Comandos (desde la raíz)

| Comando | Qué hace |
|---|---|
| `npm run dev` | Vite en `127.0.0.1:5173` (CRM) + landings locales en el mismo host (`/<slug>`). Requiere `.env.local`. |
| `npm run typecheck` | `tsc --noEmit -p tsconfig.app.json` (solo `src`). |
| `npm run lint` | ESLint sobre `src/**/*.{ts,tsx}`. `no-console` y `no-explicit-any` son **error**; `consistent-type-imports` warn (`import type`). |
| `npm run build` | typecheck + `vite build`. Es la puerta de calidad: nunca declares terminado sin que pase. |
| `npm run prettier` | Check de formato sobre `src/**/*.{ts,tsx,css}`. Muchos archivos del repo ya no cumplen: formateá solo lo que tocás. |
| `npm run db:push` | Aplica migraciones pendientes de `supabase/migrations/` a la base **remota** (lee `.env.scripts`). Nunca sin pedido explícito. |
| `npm run db:psql -- -c "..."` | psql contra la base remota (idem). |
| `npm run db:test` | Migraciones + aislamiento de cuentas en PGlite local (no toca remoto ni necesita credenciales). Corre en CI. |
| `npm run test:perfil` | Cómo lee el CRM el perfil según las migraciones aplicadas (sin red). Corre si tocás `providers/authProvider.ts`. |
| `npm run test:prueba` | Reglas de prueba gratis (servidor + pantalla), sin red ni base. |
| `npm run admin:crear -- correo@dominio.com Nombre Apellido [clave] [rol]` | Crea el primer administrador (necesita `.env.scripts`). |

Node 24 (`.nvmrc`). `supabase/functions/**` y `netlify/functions/asistente.ts` no entran en `typecheck` ni `lint`: revisalas a mano.

## Entorno y secretos

- `.env.local` (gitignorado): `VITE_SUPABASE_URL`, `VITE_SB_PUBLISHABLE_KEY`, `VITE_LANDINGS_URL`. Sin él no hay dev con datos; solo se puede validar `typecheck` + `lint` + `build`.
- `.env.scripts` (gitignorado): `SUPABASE_URL`, `SUPABASE_DB_HOST`, `SUPABASE_DB_PORT`, `SUPABASE_DB_USER`, `SUPABASE_DB_PASSWORD`, `SUPABASE_SECRET_KEY`. Para `db:push`, `db:psql`, `admin:crear`.
- `VITE_LANDINGS_URL` se graba en el build: cambiarla obliga a redeploy. El host de landings debe ser distinto del host del CRM.
- El servidor de dev escucha solo en `127.0.0.1`. Para probar desde otro dispositivo: `DEV_ABRIR_A_LA_RED=1` en `.env.local`. `compartir.bat` expone el servidor por túnel (pide el email de quien entra).
- `.env` (sin sufijo), `.env.*`, `CREDENCIALES.md`, `.opencode/`, `opencode.json`, `session-*.md`, `dist/`, `node_modules/` están en `.gitignore`: nunca se suben. `git push` y leer `.env*` piden confirmación en OpenCode.

## Arquitectura (lo que no se adivina de los nombres)

- **Entrada**: `root/CRM.tsx` registra los recursos con `conAcceso(resource, Pagina)`. Listado, alta y detalle comparten una página y se abren como panel lateral (`shared/RecordDialog`) con URL propia en hash (`#/clientes/12`). No sustituyas `RecordDialog` por un modal de Radix sin entender la copia animada de salida.
- **Datos y permisos reales en la base** (RLS + `tiene_modulo()`); la UI solo oculta lo que la base rechazaría. `dataProvider.ts` envuelve `ra-supabase-core` y agrega `rpc<T>()`.
- **Multi-cuenta**: toda tabla de negocio lleva `cuenta_id`, trigger `trg_00_cuenta_sellar` y política `aislar_cuenta` (patrón en `supabase/migrations/20261114100000_cuentas.sql`). Un módulo nuevo se suma en `usuarios_modulos_validos`, `cuentas_modulos_validos` (y su default), Edge Functions `users` y `cuentas`, y `domain/modulos.ts`.
- **Funciones SQL nuevas nacen cerradas** (security definer, solo dueño y `service_role`). Si la app o las políticas las usan: `grant execute` explícito, nunca a `public`. `anon` solo ejecuta `landing_publica`, `landing_recibir`, `landing_productos`, `landing_pedido`.
- **Landings**: `netlify/edge-functions/landing.ts` (prod) y el plugin `landings-locales` de `vite.config.ts` (dev) comparten `src/components/crm/landings/pagina/`. `vite.config.ts` importa de `src/`, así que tocar esa carpeta afecta al config. Lógica de negocio en `privado.landing_recibir_base` / `privado.landing_pedido_base`; los wrappers `public.landing_*` solo pon topes de abuso: no los redefinas o los pisas.
- **Prueba gratis de 3 días**: cuenta "usable" se decide con `privado.cuenta_vigente(activa, prueba_hasta)` en SQL y `cuentaVigente` de `domain/prueba.ts` en pantalla; nunca con `activa` solo.
- **authProvider** lee perfil y cuenta por niveles (`NIVELES_DEL_PERFIL`, `NIVELES_DE_LA_CUENTA`). ¿Agregás una columna al perfil? Sumá un nivel nuevo, no la pegues al select existente (sin `cuenta_id` ni `plataforma` el dueño del sistema deja de ver "Cuentas").

## Convenciones de código

- Alias `@/*` → `src/*`. Imports relativos solo entre hermanos.
- Archivos y componentes PascalCase; hooks `useAlgo`; dominio en español (`Cliente`, `Oportunidad`, `Etapa`). Nada de `any`.
- Estilos solo con tokens de `src/index.css` (`bg-background`, `border-border`, `bg-success/15`, etc.). Sin hex sueltos ni `style` inline salvo cálculo.
- Listados: `CrmList` (tabla escritorio, tarjetas móvil, skeletons, vacío). No reimplementes tablas.
- Formato: `formatMoneda`, `formatFecha`, `formatNumero`, `plural` de `domain/format.ts` (ARS/es-AR). Nunca `toLocaleString` ad hoc.
- CSV: `celdaCsv` de `shared/csv.ts` (neutraliza fórmulas de Excel). Nunca armes CSV a mano.
- Formularios: `RecordForm`, `SeccionFormulario`. Si un botón de la ficha cambia el registro y hace `useRefresh()` con el formulario abierto, el modal pasa `conservarCambios` (ver `SeccionPrueba` en `CuentaFormDialog`); sin eso ra-core resetea el formulario y se pierden cambios no guardados.
- Accesibilidad: `aria-label` en botones de solo ícono, foco visible, targets táctiles ≥ 40px.
- Responsive: 375 / 768 / 1440. Prohibido scroll horizontal.
- Sin imports ni variables sin usar: rompen el build (`noUnusedLocals`).
- Copy y moneda en español y ARS.

## Reglas duras

1. No agregues dependencias sin autorización.
2. No toques `supabase/`, migraciones, `.env*` ni `ROADMAP.md` salvo pedido explícito.
3. No inventes helpers, props ni endpoints: verificá en el repo o en `node_modules`.
4. No cambies copy en español por inglés ni la moneda (ARS).
5. No commitees ni hagas `push` sin que lo pidan.
6. El repositorio es público: no subas datos de clientes, teléfonos, cuentas ni el estado de claves.

## Despliegue (el orden importa)

1. `npm run db:push` (migraciones a la base).
2. Desplegar Edge Functions `users` y `cuentas` (`npx supabase functions deploy <nombre> --use-api --project-ref dzabqnznnotkztrdextl --yes`, con `SUPABASE_ACCESS_TOKEN`).
3. `git push` a `main` (Netlify recompila y publica: build `npm run build`, publish `dist`, Node 24).

El sitio tolera que falte una migración recién aplicada (lee por niveles), pero el frontend pide columnas que la migración crea: nunca invertir el orden. Cada `git push` a `main` dispara deploy automático en Netlify.

## Calidad

No hay tests de interfaz. La verificación es `typecheck` + `lint` + `build`; si tocaste `supabase/`, agregá `npm run db:test`; si tocaste `providers/authProvider.ts`, agregá `npm run test:perfil`. CI corre todo eso más `npm audit --omit=dev --audit-level=critical` y un escaneo de secretos.

## Referencias

- `LEEME.md`: módulos y permisos de usuario.
- `DESPLIEGUE.md`: despliegue desde cero (Netlify + Supabase + DNS).
- `WHATSAPP.md`: diseño del bot de pedidos (en definición, sin código).
- `STACK-Y-DISENO.md`: tokens, tipografía, breakpoints (generado de archivos reales).
- `ROADMAP.md`: no tocar sin pedido explícito.
