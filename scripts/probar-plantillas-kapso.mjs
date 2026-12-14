// Prueba sin red real: levanta un Kapso falso en local y ejecuta cargar-plantillas-kapso.mjs contra él.
// Comprueba que la simulación no envía nada, que --enviar crea solo lo que falta y con el cuerpo NAMED correcto.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const plantillas = [
  {
    nombre: "pedido_recibido",
    categoria: "UTILITY",
    idioma: "es_AR",
    cuerpo:
      "Hola {{nombre}}, recibimos tu pedido #{{pedido}}. Te avisamos cuando salga.",
    variables: [
      { nombre: "nombre", ejemplo: "María" },
      { nombre: "pedido", ejemplo: "1042" },
    ],
    botones: [],
    pie: "",
  },
  {
    nombre: "ofertas_de_la_semana",
    categoria: "MARKETING",
    idioma: "es_AR",
    cuerpo:
      "Hola {{nombre}}, estas son las ofertas de la semana: {{oferta}}. Válidas hasta el viernes.",
    variables: [
      { nombre: "nombre", ejemplo: "María" },
      { nombre: "oferta", ejemplo: "banana $1.200" },
    ],
    botones: ["Quiero hacer un pedido"],
    pie: "Respondé BAJA para no recibir más",
  },
  {
    nombre: "invalida",
    categoria: "UTILITY",
    idioma: "es_AR",
    cuerpo: "{{nombre}} hola",
    variables: [{ nombre: "nombre", ejemplo: "A" }],
    botones: [],
    pie: "",
  },
];

const pedidos = [];
const servidor = createServer((req, res) => {
  let cuerpo = "";
  req.on("data", (c) => (cuerpo += c));
  req.on("end", () => {
    pedidos.push({
      metodo: req.method,
      url: req.url,
      clave: req.headers["x-api-key"],
      cuerpo: cuerpo ? JSON.parse(cuerpo) : null,
    });
    res.setHeader("content-type", "application/json");
    if (req.method === "GET") {
      const existe = req.url.includes("name=turquito_ofertas_de_la_semana");
      res.end(
        JSON.stringify({
          data: existe
            ? [
                {
                  id: "9",
                  name: "turquito_ofertas_de_la_semana",
                  language: "es_AR",
                  status: "APPROVED",
                },
              ]
            : [],
        }),
      );
    } else {
      res.end(
        JSON.stringify({ id: "123", status: "PENDING", category: "UTILITY" }),
      );
    }
  });
});
await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${servidor.address().port}/v24.0`;

const archivo = join(
  mkdtempSync(join(tmpdir(), "plantillas-")),
  "respuesta.json",
);
writeFileSync(archivo, JSON.stringify(plantillas));
const entorno = {
  ...process.env,
  KAPSO_API_KEY: "clave-de-prueba",
  KAPSO_WABA_ID: "555",
  KAPSO_BASE_URL: base,
};
// spawn asíncrono: el servidor falso vive en este proceso y tiene que seguir atendiendo.
const ejecutar = (args, env) =>
  new Promise((resolve) => {
    const hijo = spawn(
      process.execPath,
      ["scripts/cargar-plantillas-kapso.mjs", archivo, ...args],
      { env },
    );
    let stdout = "";
    let stderr = "";
    hijo.stdout.on("data", (c) => (stdout += c));
    hijo.stderr.on("data", (c) => (stderr += c));
    hijo.on("close", (status) => resolve({ status, stdout, stderr }));
  });
const correr = (...args) => ejecutar(["--prefijo=turquito_", ...args], entorno);

// 1) Simulación: consulta pero no crea
let r = await correr();
assert.equal(r.status, 1, "la plantilla inválida debe dar código de salida 1");
assert.match(r.stderr, /SIMULACIÓN/);
assert.match(r.stderr, /✗ turquito_invalida.*empezar ni terminar/);
assert.match(r.stderr, /= turquito_ofertas_de_la_semana.*ya existe/);
assert.match(r.stderr, /→ turquito_pedido_recibido/);
assert.equal(
  pedidos.filter((p) => p.metodo === "POST").length,
  0,
  "la simulación no debe crear nada",
);
assert.ok(
  pedidos.every(
    (p) =>
      p.clave === "clave-de-prueba" &&
      p.url.startsWith("/v24.0/555/message_templates"),
  ),
);
assert.ok(
  !r.stderr.includes("clave-de-prueba") &&
    !r.stdout.includes("clave-de-prueba"),
  "la clave no se imprime",
);

// 2) --enviar: crea solo la válida que no existe
pedidos.length = 0;
r = await correr("--enviar");
const posts = pedidos.filter((p) => p.metodo === "POST");
assert.equal(posts.length, 1);
assert.equal(posts[0].cuerpo.name, "turquito_pedido_recibido");
assert.equal(posts[0].cuerpo.parameter_format, "NAMED");
assert.equal(posts[0].cuerpo.language, "es_AR");
assert.deepEqual(posts[0].cuerpo.components[0].example.body_text_named_params, [
  { param_name: "nombre", example: "María" },
  { param_name: "pedido", example: "1042" },
]);
assert.match(r.stderr, /✓ turquito_pedido_recibido.*PENDING/);

// 3) Sin credenciales, --enviar no hace nada
const sin = await ejecutar(["--enviar"], {
  ...process.env,
  KAPSO_API_KEY: "",
  KAPSO_WABA_ID: "",
});
assert.equal(sin.status, 2);

servidor.close();
console.log("cargar-plantillas-kapso: OK");
