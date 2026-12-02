import {
  landingContentSecurityPolicy,
  renderLandingNotFound,
  renderLandingPage,
  renderPrivacyPage,
} from "../../src/components/crm/landings/pagina/render.ts";
import {
  isValidSlug,
  type LandingContent,
  landingPath,
  normalizeLandingContent,
} from "../../src/components/crm/landings/pagina/schema.ts";

/**
 * Sirve las landings publicadas en `<VITE_LANDINGS_URL>/<slug>` y
 * `<VITE_LANDINGS_URL>/<slug>/privacidad`, en el mismo sitio de Netlify que el
 * CRM pero en un host propio (un alias de dominio para todas). Cualquier otro
 * host, el del CRM incluido, sigue de largo.
 *
 * Variables del sitio: VITE_SUPABASE_URL, VITE_SB_PUBLISHABLE_KEY y
 * VITE_LANDINGS_URL (las mismas del build).
 */
declare const Netlify: { env: { get(name: string): string | undefined } };

interface EdgeContext {
  next(): Promise<Response>;
}

interface PublicLanding {
  id: number;
  nombre: string;
  slug: string;
  contenido: unknown;
}

/**
 * Los headers de netlify.toml no se aplican a las edge functions. Netlify no
 * documenta el dominio como parte de su clave de caché: `Host` evita que una
 * respuesta de este host se sirva en el del CRM.
 */
const headersFor = (
  supabaseUrl: string,
  cacheable: boolean,
  content?: LandingContent,
) => ({
  "content-type": "text/html; charset=utf-8",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy": landingContentSecurityPolicy(supabaseUrl, content),
  "cache-control": "public, max-age=0, must-revalidate",
  ...(cacheable
    ? {
        "netlify-cdn-cache-control":
          "public, max-age=60, stale-while-revalidate=300",
        vary: "Host",
        "netlify-vary": "header=Host",
      }
    : { "netlify-cdn-cache-control": "no-store" }),
});

const notFound = (supabaseUrl: string, status: number, cacheable: boolean) =>
  new Response(renderLandingNotFound(), {
    status,
    headers: headersFor(supabaseUrl, cacheable),
  });

/**
 * Supabase caído o con error (5xx, red, respuesta ilegible): la página puede existir, pero no se pudo leer.
 * Se dice eso, con 503 y sin caché en ningún lado, para no guardar el error ni decir que la página no existe.
 */
const PAGINA_NO_DISPONIBLE = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Página no disponible por un momento</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;color:#374151;background:#f9fafb;text-align:center;padding:20px}h1{font-size:1.4rem;margin:0 0 8px}p{margin:0}</style>
</head>
<body><div><h1>No pudimos cargar esta página</h1><p>Volvé a intentar en unos minutos.</p></div></body>
</html>`;

const unavailable = (supabaseUrl: string) =>
  new Response(PAGINA_NO_DISPONIBLE, {
    status: 503,
    headers: {
      ...headersFor(supabaseUrl, false),
      "cache-control": "no-store",
      "retry-after": "60",
    },
  });

/** "/rrhh" y "/rrhh/" son la página; "/rrhh/privacidad", su política. */
const parsePath = (pathname: string) => {
  const [slug = "", page = "", ...rest] = pathname
    .split("/")
    .filter(Boolean)
    .map((part) => decodeURIComponent(part).toLowerCase());
  if (rest.length || (page && page !== "privacidad")) return null;
  return { slug, isPrivacy: page === "privacidad" };
};

const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).hostname.toLowerCase() : "";
  } catch {
    return "";
  }
};

export default async (request: Request, context: EdgeContext) => {
  const url = new URL(request.url);
  const landingsHost = hostOf(Netlify.env.get("VITE_LANDINGS_URL"));
  if (!landingsHost || url.hostname.toLowerCase() !== landingsHost) {
    return context.next();
  }

  const supabaseUrl = Netlify.env.get("VITE_SUPABASE_URL");
  const apiKey = Netlify.env.get("VITE_SB_PUBLISHABLE_KEY");
  if (!supabaseUrl || !apiKey) {
    console.error("landing.missing_environment");
    return unavailable("'none'");
  }

  let route: ReturnType<typeof parsePath>;
  try {
    route = parsePath(url.pathname);
  } catch {
    route = null;
  }
  if (!route || !isValidSlug(route.slug)) {
    return notFound(supabaseUrl, 404, true);
  }
  // Una sola dirección por página: la que enlazan los anuncios y la que se cachea
  if (!route.isPrivacy && url.pathname !== landingPath(route.slug)) {
    return Response.redirect(
      new URL(`${landingPath(route.slug)}${url.search}`, url),
      301,
    );
  }

  const found = await fetch(`${supabaseUrl}/rest/v1/rpc/landing_publica`, {
    method: "POST",
    headers: { apikey: apiKey, "content-type": "application/json" },
    body: JSON.stringify({ p_slug: route.slug }),
    // Una base colgada no deja la visita esperando para siempre
    signal: AbortSignal.timeout(8000),
  }).catch((error) => {
    console.error("landing.fetch_failed", error instanceof Error ? error.name : "error");
    return null;
  });
  // Red cortada, timeout o error de Supabase: la página puede existir, así que no se dice que no existe
  if (!found?.ok) {
    if (found) console.error("landing.rpc_failed", found.status);
    return unavailable(supabaseUrl);
  }

  let landing: PublicLanding | null;
  try {
    landing = (await found.json()) as PublicLanding | null;
  } catch {
    console.error("landing.invalid_json");
    return unavailable(supabaseUrl);
  }
  if (!landing) return notFound(supabaseUrl, 404, true);

  const content = normalizeLandingContent(landing.contenido);
  const html = route.isPrivacy
    ? renderPrivacyPage(content, route.slug)
    : renderLandingPage(content, {
        slug: route.slug,
        submitUrl: `${supabaseUrl}/rest/v1/rpc/landing_recibir`,
        apiKey,
      });
  return new Response(html, {
    headers: headersFor(supabaseUrl, true, content),
  });
};

export const config = {
  path: "/*",
  // Los archivos del CRM nunca la necesitan
  excludedPath: ["/assets/*"],
  cache: "manual",
};
