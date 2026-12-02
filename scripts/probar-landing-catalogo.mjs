// Prueba el catálogo del carrito de una landing con MUCHOS productos (un almacén con 430), con el script real de
// la página corriendo en Edge headless (no hay DOM en Node y no se suman dependencias):
//   1. el buscador aparece, filtra por nombre sin tildes ni mayúsculas y avisa cuando no hay resultados;
//   2. por debajo de 600px el cuadro con la inicial (no es una foto) no se muestra;
//   3. con 30 productos distintos en el carrito, los demás dicen por qué no se pueden agregar;
//   4. la barra «Ver pedido» aparece apenas hay algo en el carrito y lleva al resumen.
//
//   node --no-warnings scripts/probar-landing-catalogo.mjs
// Sin Edge instalado la prueba se informa como omitida (no falla).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const { renderLandingPage } = await import(
  pathToFileURL(join(raiz, "src/components/crm/landings/pagina/render.ts")).href
);
const { normalizeLandingContent, CARRITO_MAX_LINEAS } = await import(
  pathToFileURL(join(raiz, "src/components/crm/landings/pagina/schema.ts")).href
);

const EDGE = [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/microsoft-edge",
].find((ruta) => existsSync(ruta));
if (!EDGE) {
  console.log("omitida: no se encontró Microsoft Edge para correr la página");
  process.exit(0);
}

// 430 productos: los de siempre de un almacén más relleno
const NOMBRES = [
  "Azúcar Ledesma 1 kg",
  "Yerba Playadito 1 kg",
  "Leche La Serenísima 1 L",
  "Té verde",
];
const lista = Array.from({ length: 430 }, (_, i) => ({
  id: i + 1,
  nombre: NOMBRES[i] ?? `Producto ${String(i + 1).padStart(3, "0")}`,
  descripcion: "",
  precio: 100 + i,
}));

const contenido = normalizeLandingContent({});
contenido.carrito.activo = true;
const pagina = renderLandingPage(contenido, {
  slug: "almacen",
  submitUrl: "",
  preview: true,
  productos: { estado: "listo", lista },
});

// Lo que hace la persona, en la misma página, y lo que se ve: queda escrito en <pre id="resultado">
const guion = `<script>
window.addEventListener("load", function () {
  var r = {};
  var visibles = function () {
    return [].slice.call(document.querySelectorAll("#cart-products li[data-id]")).filter(function (li) { return !li.hidden; });
  };
  var buscar = function (texto) {
    var input = document.getElementById("cart-search-input");
    input.value = texto;
    input.dispatchEvent(new Event("input"));
  };
  r.tarjetas = document.querySelectorAll("#cart-products li[data-id]").length;
  r.buscadorVisible = !document.getElementById("cart-search").hidden;
  buscar("AZUCAR");
  r.azucar = visibles().map(function (li) { return li.querySelector(".shop-name").textContent; });
  buscar("serenisima");
  r.serenisima = visibles().length;
  buscar("zzz");
  r.sinResultados = visibles().length;
  var vacio = document.getElementById("cart-search-empty");
  r.avisoVacio = vacio.hidden ? null : vacio.textContent;
  buscar("");
  r.todasDeNuevo = visibles().length;
  r.avisoVacioOculto = vacio.hidden;
  var inicial = document.querySelector("#cart-products .shop-img");
  r.inicialDisplay = getComputedStyle(inicial).display;
  r.anchoVentana = window.innerWidth;
  var barra = document.getElementById("cart-bar");
  r.barraAntes = barra.hidden;
  var tarjetas = document.querySelectorAll("#cart-products li[data-id]");
  tarjetas[0].querySelector("[data-add]").click();
  r.barraConUno = barra.hidden;
  r.barraEnlace = document.getElementById("cart-bar-link").getAttribute("href");
  r.destinoExiste = !!document.querySelector(r.barraEnlace);
  var limite = document.getElementById("cart-limit");
  r.limiteAntes = limite.hidden;
  for (var i = 1; i < ${CARRITO_MAX_LINEAS}; i++) tarjetas[i].querySelector("[data-add]").click();
  var siguiente = tarjetas[${CARRITO_MAX_LINEAS}].querySelector("[data-add]");
  r.limiteVisible = !limite.hidden;
  r.limiteTexto = limite.textContent;
  r.siguienteDeshabilitado = siguiente.disabled;
  r.siguienteTexto = siguiente.textContent;
  r.siguienteDescribe = siguiente.getAttribute("aria-describedby");
  tarjetas[0].querySelector("[data-less]").click();
  r.liberado = !tarjetas[${CARRITO_MAX_LINEAS}].querySelector("[data-add]").disabled && limite.hidden;
  r.liberadoTexto = tarjetas[${CARRITO_MAX_LINEAS}].querySelector("[data-add]").textContent;
  var pre = document.createElement("pre");
  pre.id = "resultado";
  pre.textContent = JSON.stringify(r);
  document.body.appendChild(pre);
});
</script>`;

const carpeta = mkdtempSync(join(tmpdir(), "landing-catalogo-"));
let r;
try {
  const archivo = join(carpeta, "pagina.html");
  writeFileSync(archivo, pagina.replace("</body>", `${guion}</body>`), "utf8");
  const dom = execFileSync(
    EDGE,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      `--user-data-dir=${join(carpeta, "perfil")}`,
      // Menos de 600px: el estilo de celular (Edge headless no baja de ~476px)
      "--window-size=500,900",
      "--virtual-time-budget=8000",
      "--dump-dom",
      pathToFileURL(archivo).href,
    ],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 90_000,
      // Edge escribe avisos internos por stderr que no son de la página
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  const json = dom.match(/<pre id="resultado">([\s\S]*?)<\/pre>/)?.[1];
  assert.ok(
    json,
    "la página no llegó a escribir el resultado (¿error en su script?)",
  );
  r = JSON.parse(
    json
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&"),
  );
} finally {
  rmSync(carpeta, { recursive: true, force: true });
}

const casos = [
  [
    "se dibujan los 430 productos y aparece el buscador",
    () => {
      assert.equal(r.tarjetas, 430);
      assert.equal(r.buscadorVisible, true);
    },
  ],
  [
    "el buscador ignora tildes y mayúsculas",
    () => {
      assert.deepEqual(r.azucar, ["Azúcar Ledesma 1 kg"]);
      assert.equal(r.serenisima, 1);
    },
  ],
  [
    "sin resultados avisa «No hay productos con «x»» y al borrar vuelve todo",
    () => {
      assert.equal(r.sinResultados, 0);
      assert.equal(r.avisoVacio, "No hay productos con «zzz».");
      assert.equal(r.todasDeNuevo, 430);
      assert.equal(r.avisoVacioOculto, true);
    },
  ],
  [
    "por debajo de 600px el cuadro con la inicial no se muestra",
    () => {
      assert.ok(r.anchoVentana <= 600, `la ventana mide ${r.anchoVentana}px`);
      assert.equal(r.inicialDisplay, "none");
    },
  ],
  [
    "la barra «Ver pedido» aparece con el primer producto y lleva al resumen del carrito",
    () => {
      assert.equal(r.barraAntes, true);
      assert.equal(r.barraConUno, false);
      assert.equal(r.barraEnlace, "#mini-cart-title");
      assert.equal(r.destinoExiste, true);
    },
  ],
  [
    `con ${CARRITO_MAX_LINEAS} productos distintos se explica por qué no se agregan más`,
    () => {
      assert.equal(r.limiteAntes, true);
      assert.equal(r.limiteVisible, true);
      assert.equal(
        r.limiteTexto,
        `Podés pedir hasta ${CARRITO_MAX_LINEAS} productos distintos por pedido.`,
      );
      assert.equal(r.siguienteDeshabilitado, true);
      assert.equal(r.siguienteTexto, `Máximo ${CARRITO_MAX_LINEAS} productos`);
      assert.equal(r.siguienteDescribe, "cart-limit");
    },
  ],
  [
    "al sacar uno, se puede volver a agregar y el aviso se va",
    () => {
      assert.equal(r.liberado, true);
      assert.equal(r.liberadoTexto, "Agregar al carrito");
    },
  ],
];

let fallos = 0;
for (const [nombre, fn] of casos) {
  try {
    fn();
    console.log("ok  ", nombre);
  } catch (e) {
    fallos++;
    console.error(
      "FALLA",
      nombre,
      "\n   ",
      String(e.message).split("\n").slice(0, 6).join("\n    "),
    );
  }
}
if (fallos) process.exit(1);
console.log(`\n${casos.length} casos en verde`);
