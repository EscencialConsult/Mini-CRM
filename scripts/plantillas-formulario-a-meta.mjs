// Convierte el campo `plantillas_json` de una respuesta del formulario público
// (public/formulario-plantillas-turquito.html) en los cuerpos que pide la API de plantillas de Meta
// (vía Kapso). No hace llamadas de red: imprime el resultado para revisarlo antes de cargarlo.
//
// Uso:
//   node scripts/plantillas-formulario-a-meta.mjs respuesta.json            # archivo con el JSON del campo
//   node scripts/plantillas-formulario-a-meta.mjs respuesta.json --prefijo=turquito_
//
// El JSON es el valor del campo «plantillas_json» de la respuesta en Netlify (Forms → plantillas-turquito).
// Cada elemento: { nombre, categoria: UTILITY|MARKETING, idioma, cuerpo, variables:[{nombre, ejemplo}],
//                  botones:[texto], pie, nota, textoModificado }.
// Las variables son con nombre ({{nombre}}), por eso va parameter_format NAMED (el CRM rechaza las numeradas).
import { readFileSync } from "node:fs";

const LIMITE_CUERPO = 1024;
const LIMITE_BOTON = 25;
const LIMITE_PIE = 60;
const LIMITE_NOMBRE = 512;
const MAX_BOTONES = 3;

export function aPayloadMeta(plantilla, prefijo = "") {
  const errores = [];
  const nombre = `${prefijo}${plantilla.nombre}`;
  if (!/^[a-z0-9_]+$/.test(nombre) || nombre.length > LIMITE_NOMBRE)
    errores.push(`nombre inválido: ${nombre}`);
  if (!["UTILITY", "MARKETING"].includes(plantilla.categoria))
    errores.push(`categoría inválida: ${plantilla.categoria}`);
  const cuerpo = String(plantilla.cuerpo ?? "").trim();
  if (!cuerpo) errores.push("cuerpo vacío");
  if (cuerpo.length > LIMITE_CUERPO)
    errores.push(
      `cuerpo de ${cuerpo.length} caracteres (máximo ${LIMITE_CUERPO})`,
    );
  if (/^\{\{|\}\}$/.test(cuerpo))
    errores.push("el cuerpo no puede empezar ni terminar con una variable");
  if (/\}\}\s*\{\{/.test(cuerpo)) errores.push("hay dos variables pegadas");

  const usadas = [...cuerpo.matchAll(/\{\{([a-z_]+)\}\}/g)].map((m) => m[1]);
  const unicas = [...new Set(usadas)];
  const ejemplos = new Map(
    (plantilla.variables ?? []).map((v) => [v.nombre, v.ejemplo]),
  );
  for (const v of unicas)
    if (!ejemplos.get(v)) errores.push(`falta ejemplo para {{${v}}}`);

  const botones = (plantilla.botones ?? []).filter(Boolean);
  if (botones.length > MAX_BOTONES)
    errores.push(`más de ${MAX_BOTONES} botones`);
  for (const b of botones)
    if (b.length > LIMITE_BOTON)
      errores.push(`botón de ${b.length} caracteres: «${b}»`);
  if (plantilla.pie && plantilla.pie.length > LIMITE_PIE)
    errores.push(`pie de ${plantilla.pie.length} caracteres`);

  const componentes = [
    {
      type: "BODY",
      text: cuerpo,
      ...(unicas.length
        ? {
            example: {
              body_text_named_params: unicas.map((v) => ({
                param_name: v,
                example: String(ejemplos.get(v) ?? ""),
              })),
            },
          }
        : {}),
    },
  ];
  if (plantilla.pie) componentes.push({ type: "FOOTER", text: plantilla.pie });
  if (botones.length)
    componentes.push({
      type: "BUTTONS",
      buttons: botones.map((text) => ({ type: "QUICK_REPLY", text })),
    });

  return {
    errores,
    payload: {
      name: nombre,
      language: plantilla.idioma || "es_AR",
      category: plantilla.categoria,
      parameter_format: "NAMED",
      components: componentes,
    },
  };
}

function main() {
  const [archivo, ...resto] = process.argv.slice(2);
  if (!archivo) {
    console.error(
      "Uso: node scripts/plantillas-formulario-a-meta.mjs <archivo.json> [--prefijo=xxx_]",
    );
    process.exit(2);
  }
  const prefijo =
    resto.find((a) => a.startsWith("--prefijo="))?.slice("--prefijo=".length) ??
    "";
  const lista = JSON.parse(readFileSync(archivo, "utf8"));
  if (!Array.isArray(lista))
    throw new Error(
      "El archivo debe contener la lista de plantillas (el valor de «plantillas_json»).",
    );
  const salida = [];
  let conErrores = 0;
  for (const p of lista) {
    const { errores, payload } = aPayloadMeta(p, prefijo);
    if (errores.length) {
      conErrores += 1;
      console.error(`✗ ${payload.name}: ${errores.join("; ")}`);
    } else {
      console.error(
        `✓ ${payload.name} (${payload.category})${p.textoModificado ? " · texto modificado por el cliente" : ""}${p.nota ? ` · nota: ${p.nota}` : ""}`,
      );
    }
    salida.push(payload);
  }
  console.log(JSON.stringify(salida, null, 2));
  if (conErrores) process.exit(1);
}

if (
  import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, "/")}` ||
  process.argv[1]?.endsWith("plantillas-formulario-a-meta.mjs")
)
  main();
