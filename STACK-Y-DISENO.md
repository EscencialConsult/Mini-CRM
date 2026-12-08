# Mini-CRM — Stack y diseño

CRM chico para una PyME argentina: clientes, oportunidades (pipeline), tareas, productos, canales, ventas, landings y auditoría. Multi-cuenta (cada cliente de la plataforma ve sólo lo suyo). Idioma de producto: español rioplatense. Moneda ARS, locale `es-AR`.

---

## 1. Stack

### Núcleo

| Capa | Tecnología | Versión |
|---|---|---|
| UI | React | 19 |
| Lenguaje | TypeScript (`strict`, `noUnusedLocals`, `noUnusedParameters`) | ~5.8 |
| Bundler | Vite (+ `@vitejs/plugin-react`) | 8 |
| Estilos | Tailwind CSS v4 vía `@tailwindcss/vite` (sin `tailwind.config.js`) | 4.x |
| Animaciones | `tw-animate-css` | 1.4 |
| Runtime | Node | 24 (`.nvmrc` → v24.21.0) |

### Componentes y UI

- **shadcn/ui**, estilo `new-york`, base `neutral`, variables CSS, iconos `lucide-react` (`components.json`).
- **Radix UI** como base de primitivas (accordion, avatar, checkbox, dialog, dropdown-menu, popover, progress, radio-group, select, separator, switch, tabs, toggle, tooltip…).
- **shadcn-admin-kit** sobre **`ra-core`** para el esqueleto de admin (recursos, listas, formularios, rutas).
- Utilidades: `class-variance-authority`, `clsx`, `tailwind-merge`, `cmdk` (paleta de comandos), `vaul` (drawers), `sonner` (toasts), `next-themes` (modo claro/oscuro).
- Drag & drop del pipeline: `@hello-pangea/dnd`. Subida de archivos: `react-dropzone`.

### Datos y formularios

- **Supabase** (Postgres + Auth + Edge Functions) con `@supabase/supabase-js` y `ra-supabase-core`.
- `@tanstack/react-query` para caché de datos.
- `react-hook-form` + `zod` 4 para formularios y validación.
- `date-fns` 3 para fechas; `lodash`, `inflection`, `diacritic`, `query-string` como utilitarios.
- i18n: `ra-i18n-polyglot` + `@blackbox-vision/ra-language-spanish` (con `ra-language-english` como base).
- Ruteo: `react-router` / `react-router-dom` 7, **en el hash** (`#/clientes/12`). Listado, alta y detalle comparten página y se abren como modal con URL propia.

### Backend y servicios

| Pieza | Dónde | Para qué |
|---|---|---|
| Migraciones SQL + RLS | `supabase/migrations/` | Esquema, permisos reales (`tiene_modulo()`), aislamiento por `cuenta_id` |
| Edge Functions Supabase | `supabase/functions/users`, `supabase/functions/cuentas` | Alta de usuarios y administración de cuentas/prueba gratis (usan clave de servicio) |
| Netlify Function | `netlify/functions/asistente.ts` | Asistente de IA (Anthropic), con cupo por persona y por cuenta |
| Netlify Edge Function | `netlify/edge-functions/landing.ts` | Sirve las landings públicas en un host distinto del CRM |
| Plugin de Vite | `landings-locales` en `vite.config.ts` | Misma lógica de landings en dev (`127.0.0.1:5173`) |

### Hosting y calidad

- **Netlify**: `npm run build` → `dist`. Headers de seguridad en `netlify.toml` (HSTS, `X-Frame-Options: DENY`, `nosniff`, `Permissions-Policy`, CSP parcial en bloqueo y CSP completa en `Report-Only`).
- **ESLint 9** + `typescript-eslint` (`no-console` y `no-explicit-any` son error), **Prettier 3**.
- Tests: `npm run db:test` (migraciones + aislamiento en PGlite local), `npm run test:perfil`, `npm run test:prueba`. No hay tests de interfaz.

### Comandos

```sh
npm run dev         # Vite local (escucha sólo en 127.0.0.1)
npm run typecheck   # tsc --noEmit -p tsconfig.app.json
npm run lint        # ESLint sobre src/**/*.{ts,tsx}
npm run build       # typecheck + vite build  ← puerta de calidad
npm run prettier    # chequeo de formato
```

### Estructura

```
src/components/ui/       primitivas shadcn
src/components/admin/    piezas de shadcn-admin-kit
src/components/crm/
  root/        CRM.tsx (rutas y recursos), config
  layout/      AppSidebar, Layout, Wordmark, PerfilDialog, RemindersBell…
  domain/      types, options (labels), format (ARS / es-AR), modulos, prueba
  providers/   authProvider, dataProvider, i18nProvider, mfa
  shared/      CrmList, badges (Pill), ListControls, RecordForm, diálogos, csv
  dashboard/ clientes/ oportunidades/ actividades/ productos/ canales/
  ventas/ pedidos/ landings/ etiquetas/ usuarios/ cuentas/ auditoria/
  asistente/ login/
supabase/      migraciones y Edge Functions
netlify/       functions y edge-functions
scripts/       db.mjs, db-test.mjs, crear-admin.mjs
```

Alias `@/*` → `src/*`.

---

## 2. Diseño

Todo el sistema visual vive en `src/index.css` como tokens (`@theme inline` + variables en `:root` y `.dark`). **Regla de oro: sólo tokens**, sin hex sueltos ni `style` inline salvo cálculos.

### 2.1 Identidad de marca

- **Paleta base**: `#000000` · `#1a181d` · `#fefeff` · rosa `#e17bd7` · burdeos `#6b1e13` · dorado `#e4c76a` · lavandas `#a4a8c0` / `#c6c9d7`.
- **Degradé de marca** (tomado del isotipo): turquesa `#63e2e2` → lavanda `#b99bdc` → rosa `#e46fd0` (`--marca-1/2/3`).
  - Utilidad `bg-marca`: degradé a 115° para el botón principal; el texto va siempre oscuro.
  - Utilidad `marca-desliza`: el degradé se desliza al pasar el mouse; sólo para el botón del login.
- Logos e íconos en `public/marca/` y `public/appIcon/` (180, 192, 512 px), más favicons.

### 2.2 Tipografía

| Uso | Fuente | Token |
|---|---|---|
| Texto general | Inter Variable | `--font-sans` |
| Títulos (`h1`–`h3`, título de card, dialog y sheet) | Exo 2 Variable | `--font-titulo` |
| Subtítulos (descripción de card, dialog y sheet) | Futura, con Jost Variable como equivalente libre | `--font-subtitulo` |

Las tres se cargan con `@fontsource-variable/*` (autoalojadas, sin pedir a Google Fonts). Hasta que cargan, caen en Inter.

En móvil (≤ 768 px) la raíz sube a 17 px y los `input`/`textarea`/`select` fuerzan 16 px para que iOS no haga zoom al enfocar.

### 2.3 Color

Los colores están en `oklch` salvo los de marca fijos. Dos temas: claro y oscuro (`.dark`, vía `next-themes`).

| Token | Claro | Oscuro |
|---|---|---|
| `background` | `oklch(0.972 0.005 285)` | `#1a181d` |
| `foreground` | `#1a181d` | `#fefeff` |
| `card` / `popover` | blanco | `oklch(0.25 0.012 304)` |
| `primary` | `oklch(0.52 0.19 331)` (rosa oscurecido para contraste) | `#e17bd7` |
| `primary-foreground` | `#fefeff` | `#000000` |
| `muted-foreground` | `oklch(0.49 0.035 278)` | `#a4a8c0` |
| `destructive` | `#6b1e13` (burdeos) | `oklch(0.68 0.17 28)` |
| `border` | `oklch(0.9 0.012 276)` | `oklch(1 0 0 / 12%)` |
| `ring` | `#e17bd7` | `#e17bd7` |
| `sidebar` | `oklch(0.97 0.006 280)` | `#000000` |

Semánticos adicionales: `success` (verde), `warning` (dorado), `rating` (dorado), `whatsapp` (verde), y `chart-1…5` / `viz-1…2` para gráficos (rosa, dorado, lavandas, burdeos).

Decisiones de diseño:

- En claro el rosa de marca se oscurece (`primary`) para que texto y enlaces cumplan contraste sobre fondo claro.
- En oscuro la base es `#1a181d`, la barra lateral `#000000` y el acento el rosa pleno.

**Etiquetas de clientes**: nueve colores (`gris`, `rojo`, `naranja`, `ambar`, `verde`, `turquesa`, `azul`, `violeta`, `rosa`). El token es texto y punto; el fondo es el mismo color al 15 % (`bg-etiqueta-verde/15`). Cada uno tiene variante clara y oscura.

**Avatares**: diez colores pastel (`--avatar-0…9`), con versión oscura más profunda.

### 2.4 Forma y espaciado

- Radio base `--radius: 0.5rem`; escala `sm` (−4 px), `md` (−2 px), `lg` (= base), `xl` (+4 px).
- Selección de texto con el rosa de marca al 25 %.
- Scrollbar fina y temática en paneles con scroll propio (`.themed-scrollbar`, 6 px).
- Cursor `pointer` en enlaces y botones, `not-allowed` en deshabilitados, `text` en inputs.

### 2.5 Layout y responsive

- Puntos de prueba obligatorios: **375 / 768 / 1440 px**. Prohibido el scroll horizontal.
- Breakpoint móvil: `useIsMobile()` en `src/hooks/use-mobile.ts` → menos de **768 px**.
- Escritorio: barra lateral (`AppSidebar`) colapsable, con grupos de navegación y un grupo «Plataforma» sólo para el dueño del sistema. El menú se oculta por módulo según `useModulos()`.
- Móvil: listados como **tarjetas** en lugar de tabla; *pull-to-refresh* propio (`PullToRefresh`) que anula el de Chrome Android y el rebote de iOS (`overscroll-behavior-y: none`).
- Listado, alta y detalle se abren como **modal con URL propia**.

### 2.6 Componentes del sistema

| Necesidad | Pieza |
|---|---|
| Listados (tabla en escritorio, tarjetas en móvil, skeletons, vacío) | `CrmList` |
| Estados y etiquetas | `Pill`, `EstadoClienteBadge`, `ResultadoBadge`, `EstadoPedidoBadge`, `EtapaBadge`, `RolBadge`, `TipoActividadLabel` (`shared/badges.tsx`) |
| Formularios | `RecordForm`, `SeccionFormulario`, `RecordFormDialog`, `RecordDialog` |
| Controles de listado | `ListControls`, `SeleccionLista` |
| Confirmaciones | `ConfirmarBorrado`, `DeleteRecordButton` |
| Formato | `formatMoneda`, `formatFecha`, `formatNumero`, `plural` (`domain/format.ts`) |
| Exportar | `celdaCsv` (`shared/csv.ts`): neutraliza fórmulas de Excel |

Nunca se usa `toLocaleString` ad hoc ni se reimplementan tablas.

### 2.7 Accesibilidad

- `aria-label` en todo botón de sólo ícono; la navegación principal es un landmark con etiqueta.
- Foco visible (`outline-ring/50` global, `ring` en la marca).
- Contraste ajustado por tema (ver el `primary` oscurecido en claro).
- Targets táctiles ≥ 40 px.
- `prefers-reduced-motion: reduce` anula animaciones y transiciones.
- Errores y avisos en español.

### 2.8 Estados de pantalla

Toda pantalla debe cubrir **carga** (skeletons), **vacío** y **error** (con el motivo). El feedback de acciones sale por toasts de `sonner`.

---

## 3. Landings públicas

Las landings son un producto aparte dentro del CRM: se editan en `src/components/crm/landings/` (editor con canvas, plantillas, secciones, estilos, seguimiento y resultados) y se renderizan con el mismo código de `landings/pagina/` en producción (Netlify Edge Function) y en desarrollo (plugin de Vite). Se sirven desde un host distinto del CRM y tienen su propia política de seguridad.

---

*Generado a partir de `package.json`, `src/index.css`, `components.json`, `netlify.toml` y la estructura real del repo.*
