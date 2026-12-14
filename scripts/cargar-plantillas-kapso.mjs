// Carga en Meta (vía Kapso) las plantillas que el cliente eligió en el formulario público
// (public/formulario-plantillas-turquito.html). Por defecto NO envía nada: muestra qué haría.
//
// Origen de las plantillas (una de las dos):
//   node scripts/cargar-plantillas-kapso.mjs respuesta.json
//   node scripts/cargar-plantillas-kapso.mjs --netlify-site=<site_id>      # última respuesta del formulario (usa la sesión del CLI de Netlify)
//
// Opciones:
//   --prefijo=turquito_   # se antepone al nombre de cada plantilla
//   --formulario=plantillas-turquito
//   --enviar              # recién con esto se crean las plantillas en Meta
//
// Variables de entorno (nunca se imprimen):
//   KAPSO_API_KEY   clave de API del proyecto de Kapso donde está el número del cliente
//   KAPSO_WABA_ID   business_account_id (ID de la cuenta de WhatsApp Business)
//   KAPSO_BASE_URL  opcional; por defecto https://api.kapso.ai/meta/whatsapp/v24.0
//
// Meta no deja editar una plantilla ya enviada: si el nombre ya existe en ese idioma, se saltea.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { aPayloadMeta } from "./plantillas-formulario-a-meta.mjs";

const BASE = (
  process.env.KAPSO_BASE_URL || "https://api.kapso.ai/meta/whatsapp/v24.0"
).replace(/\/+$/, "");

const opcion = (nombre) =>
  process.argv
    .slice(2)
    .find((a) => a.startsWith(`--${nombre}=`))
    ?.slice(nombre.length + 3);
const bandera = (nombre) => process.argv.slice(2).includes(`--${nombre}`);

function leerDeNetlify(siteId, formulario) {
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  const api = (metodo, datos) =>
    JSON.parse(
      execFileSync(
        npx,
        [
          "--no-install",
          "netlify",
          "api",
          metodo,
          "--data",
          JSON.stringify(datos),
        ],
        {
          encoding: "utf8",
          shell: process.platform === "win32",
        },
      ),
    );
  const form = api("listSiteForms", { site_id: siteId }).find(
    (f) => f.name === formulario,
  );
  if (!form)
    throw new Error(
      `No hay un formulario «${formulario}» en ese sitio de Netlify.`,
    );
  const envios = api("listFormSubmissions", { form_id: form.id });
  if (!envios.length)
    throw new Error("El formulario todavía no tiene respuestas.");
  const ultimo = envios[0];
  console.error(
    `Respuesta del ${ultimo.created_at} de «${ultimo.data?.quien ?? "?"}» (${envios.length} en total; se usa la más reciente).`,
  );
  return JSON.parse(ultimo.data.plantillas_json);
}

async function kapso(metodo, ruta, cuerpo) {
  const respuesta = await fetch(
    `${BASE}/${process.env.KAPSO_WABA_ID}/message_templates${ruta}`,
    {
      method: metodo,
      headers: {
        "X-API-Key": process.env.KAPSO_API_KEY,
        "Content-Type": "application/json",
      },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    },
  );
  const texto = await respuesta.text();
  let datos;
  try {
    datos = JSON.parse(texto);
  } catch {
    datos = { error: texto.slice(0, 300) };
  }
  return { estado: respuesta.status, datos };
}

async function main() {
  const archivo = process.argv.slice(2).find((a) => !a.startsWith("--"));
  const siteId = opcion("netlify-site");
  const prefijo = opcion("prefijo") ?? "";
  const enviar = bandera("enviar");
  if (!archivo && !siteId) {
    console.error(
      "Indicá un archivo JSON o --netlify-site=<id>. Mirá el encabezado de este script.",
    );
    process.exit(2);
  }
  const lista = archivo
    ? JSON.parse(readFileSync(archivo, "utf8"))
    : leerDeNetlify(siteId, opcion("formulario") ?? "plantillas-turquito");
  if (!Array.isArray(lista) || !lista.length)
    throw new Error("No hay plantillas para cargar.");

  const credenciales = Boolean(
    process.env.KAPSO_API_KEY && process.env.KAPSO_WABA_ID,
  );
  if (enviar && !credenciales) {
    console.error(
      "Para --enviar hacen falta KAPSO_API_KEY y KAPSO_WABA_ID en el entorno.",
    );
    process.exit(2);
  }
  console.error(
    enviar
      ? "MODO ENVIAR: se van a crear plantillas en Meta.\n"
      : "SIMULACIÓN: no se envía nada (agregá --enviar para cargarlas).\n",
  );

  const resumen = { creadas: 0, existentes: 0, invalidas: 0, fallidas: 0 };
  for (const original of lista) {
    const { errores, payload } = aPayloadMeta(original, prefijo);
    const etiqueta = `${payload.name} (${payload.category})`;
    if (errores.length) {
      resumen.invalidas += 1;
      console.error(`✗ ${etiqueta}: ${errores.join("; ")}`);
      continue;
    }
    if (credenciales) {
      const existe = await kapso(
        "GET",
        `?name=${encodeURIComponent(payload.name)}&language=${encodeURIComponent(payload.language)}`,
      );
      if (existe.estado === 401) {
        console.error(
          "✗ Kapso rechazó la clave de API (401). Revisá KAPSO_API_KEY.",
        );
        process.exit(1);
      }
      const previa = existe.datos?.data?.find?.(
        (t) => t.name === payload.name && t.language === payload.language,
      );
      if (previa) {
        resumen.existentes += 1;
        console.error(
          `= ${etiqueta}: ya existe (${previa.status}); se saltea.`,
        );
        continue;
      }
    }
    if (!enviar) {
      console.error(
        `→ ${etiqueta}: se crearía${original.nota ? ` · nota del cliente: ${original.nota}` : ""}`,
      );
      continue;
    }
    const { estado, datos } = await kapso("POST", "", payload);
    if (estado >= 200 && estado < 300 && datos.id) {
      resumen.creadas += 1;
      console.error(
        `✓ ${etiqueta}: creada, estado ${datos.status ?? "PENDING"} (id ${datos.id}).`,
      );
    } else {
      resumen.fallidas += 1;
      console.error(
        `✗ ${etiqueta}: ${estado} ${datos?.error?.message ?? datos?.error ?? JSON.stringify(datos).slice(0, 200)}`,
      );
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  console.error(
    `\nListo. Creadas: ${resumen.creadas} · ya existían: ${resumen.existentes} · inválidas: ${resumen.invalidas} · con error: ${resumen.fallidas}.`,
  );
  if (resumen.invalidas || resumen.fallidas) process.exit(1);
}

main().catch((e) => {
  console.error(`✗ ${e.message}`);
  process.exit(1);
});
