// Prueba el aviso de «sin stock» del formulario del carrito de las landings, sin navegador ni base:
//   1. renderiza una landing con carrito (la misma función que usan el editor, Netlify y Vite);
//   2. comprueba que el script de la página sigue siendo JavaScript válido;
//   3. extrae entre las marcas <sin-stock> la función que arma el texto y la prueba con errores reales de PostgREST
//      (P0001) y con la respuesta 200 { ok: false, … } de los wrappers que cuentan el tope de envíos;
//   4. comprueba que ese 200 va por la rama de error del envío (refresca el carrito, no se toma como pedido).
//
//   node --no-warnings scripts/probar-landing-sin-stock.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const { renderLandingPage } = await import(
  pathToFileURL(join(raiz, "src/components/crm/landings/pagina/render.ts")).href
);
const { normalizeLandingContent } = await import(
  pathToFileURL(join(raiz, "src/components/crm/landings/pagina/schema.ts")).href
);

const contenido = normalizeLandingContent({});
contenido.carrito.activo = true;
const html = renderLandingPage(contenido, {
  slug: "demo",
  submitUrl: "https://x.supabase.co/rest/v1/rpc/landing_recibir",
  apiKey: "pk",
});

const casos = [];
const caso = (nombre, fn) => casos.push([nombre, fn]);

// Solo JavaScript: el <script type="application/json" id="landing-config"> es datos, no código
const scripts = [
  ...html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g),
]
  .filter((m) => !/\btype\s*=\s*["']?application\/(?:ld\+)?json/i.test(m[1]))
  .map((m) => m[2]);
const pagina = scripts.find((s) => s.includes("sinStockText"));
const marcado = pagina?.match(
  /\/\/ <sin-stock>[\s\S]*?\/\/ <\/sin-stock>/,
)?.[0];

const aviso = (() => {
  if (!marcado) return null;
  // eslint-disable-next-line no-new-func
  return new Function(
    `${marcado}\nreturn sinStockText;`.replace(
      "  var sinStockText",
      "var sinStockText",
    ),
  )();
})();

caso("la landing con carrito trae el script y la función marcada", () => {
  assert.ok(pagina, "no se encontró el script de la página");
  assert.ok(marcado, "faltan las marcas <sin-stock>");
  assert.equal(typeof aviso, "function");
});

caso("el script completo de la página sigue siendo JavaScript válido", () => {
  for (const s of scripts.filter((x) => x.trim())) {
    // Solo se compila (no se ejecuta): detecta un error de sintaxis o de escapes en la plantilla
    assert.doesNotThrow(() => new Function(s), "el script no compila");
  }
  assert.ok(
    pagina.includes("sinStockText(body)"),
    "el manejo del error no está enganchado",
  );
});

const texto = (message, extra = {}) =>
  aviso({ code: "P0001", details: null, hint: null, message, ...extra });
const FIN = "Sacalo o bajá la cantidad del carrito.";

caso("un producto", () => {
  assert.equal(
    texto("sin_stock: Yerba Playadito 1kg"),
    `Se agotó o no alcanza: Yerba Playadito 1kg. ${FIN}`,
  );
});

caso("varios productos separados por « | »", () => {
  assert.equal(
    texto("sin_stock: Yerba 1kg | Azúcar 1kg|Fideos"),
    `Se agotó o no alcanza: Yerba 1kg, Azúcar 1kg, Fideos. ${FIN}`,
  );
});

caso(
  "sin importar el hint ni el código, y con espacios o saltos de línea de más",
  () => {
    assert.equal(
      texto("sin_stock:Yerba", { hint: "landing_pedido" }),
      `Se agotó o no alcanza: Yerba. ${FIN}`,
    );
    assert.equal(
      texto("  SIN_STOCK :  Yerba \n | \n  Té  ", { code: "22023" }),
      `Se agotó o no alcanza: Yerba, Té. ${FIN}`,
    );
  },
);

caso("nombres vacíos o sin nombres: texto genérico, sin romper", () => {
  const generico = `Se agotó o no alcanza alguno de los productos. ${FIN}`;
  assert.equal(texto("sin_stock:"), generico);
  assert.equal(texto("sin_stock: | | "), generico);
});

caso("nombres muy largos se recortan y más de 6 se resumen", () => {
  const largo = "x".repeat(200);
  const r = texto(`sin_stock: ${largo}`);
  assert.ok(r.includes("x".repeat(79) + "…") && !r.includes("x".repeat(80)));
  const siete = Array.from({ length: 9 }, (_, i) => `P${i + 1}`).join(" | ");
  assert.equal(
    texto(`sin_stock: ${siete}`),
    `Se agotó o no alcanza: P1, P2, P3, P4, P5, P6 y 3 más. ${FIN}`,
  );
});

caso(
  "los demás errores NO se tocan (devuelve vacío y siguen las ramas de siempre)",
  () => {
    for (const body of [
      { message: "rate_limited" },
      { message: "invalid", details: "consent" },
      { message: "not_found" },
      {
        message: "Tu carrito está vacío",
        hint: "landing_pedido",
        code: "22023",
      },
      { message: "Escribí tu nombre", hint: "landing_pedido" },
      { message: "El producto sin_stock: no cuenta si no está al principio" },
      { message: "sin stock: con espacio" },
      {},
      null,
      undefined,
      "sin_stock: texto suelto",
      5,
      { message: 7 },
      { message: null },
      new TypeError("Failed to fetch"),
    ]) {
      assert.equal(aviso(body), "", JSON.stringify(body) ?? String(body));
    }
  },
);

// Respuesta 200 de los wrappers que atrapan el P0001 para que el tope de envíos quede contado
caso(
  "respuesta 200 con ok: false y el texto «sin_stock: …» (message, mensaje o error)",
  () => {
    for (const clave of ["message", "mensaje", "error"]) {
      assert.equal(
        aviso({ ok: false, [clave]: "sin_stock: Yerba 1kg | Té" }),
        `Se agotó o no alcanza: Yerba 1kg, Té. ${FIN}`,
        clave,
      );
    }
    assert.equal(
      aviso({ ok: false, error: "sin_stock", message: "sin_stock: Yerba" }),
      `Se agotó o no alcanza: Yerba. ${FIN}`,
    );
  },
);

caso(
  "respuesta 200 con ok: false, error «sin_stock» y los nombres como lista",
  () => {
    assert.equal(
      aviso({ ok: false, error: "sin_stock", productos: ["Yerba", "Té"] }),
      `Se agotó o no alcanza: Yerba, Té. ${FIN}`,
    );
    // Un « | » dentro de un nombre no lo parte en dos; lo que no es texto se ignora
    assert.equal(
      aviso({
        ok: false,
        error: "sin_stock",
        productos: ["Pack 6 | 12", 7, null],
      }),
      `Se agotó o no alcanza: Pack 6 / 12. ${FIN}`,
    );
    const generico = `Se agotó o no alcanza alguno de los productos. ${FIN}`;
    assert.equal(aviso({ ok: false, error: "sin_stock" }), generico);
    assert.equal(
      aviso({ ok: false, error: " SIN_STOCK ", productos: "Yerba" }),
      generico,
    );
  },
);

caso(
  "respuestas que NO son sin stock (éxitos y otros rechazos) devuelven vacío",
  () => {
    for (const body of [
      { ok: true },
      { ok: true, pedido_id: 12, total: 100, lineas: [] },
      { pedido_id: 12, total: 100, lineas: [] },
      { ok: false, error: "rate_limited" },
      { ok: false },
      { error: "sin_stock" }, // sin ok: false no es el rechazo de los wrappers
      { ok: false, error: "sin_stockeo" },
    ]) {
      assert.equal(aviso(body), "", JSON.stringify(body));
    }
  },
);

caso(
  "un 200 con ok: false va por la rama de error (refresca el carrito y no cuenta como pedido)",
  () => {
    const envio = pagina.slice(pagina.indexOf("post(payload)"));
    assert.ok(
      /if \(!response\.ok \|\| \(body && body\.ok === false\)\) throw body;/.test(
        envio,
      ),
      "el 200 con ok: false no se desvía al catch",
    );
    // En el catch: primero se refresca el carrito, después se muestra el aviso de sin stock
    const enCatch = envio.slice(envio.indexOf(".catch(function (body)"));
    const refresca = enCatch.indexOf("cartApi.refresh()");
    const avisa = enCatch.indexOf("showError(sinStockText(body))");
    assert.ok(
      refresca >= 0 && avisa > refresca,
      "el catch debe refrescar el carrito y mostrar el aviso",
    );
    // El éxito (clave nueva, trackLead, finish) queda en el then, antes del catch
    const enThen = envio.slice(0, envio.indexOf(".catch(function (body)"));
    assert.ok(
      enThen.includes("finish(answers, body)") &&
        enThen.includes("trackLead()"),
    );
    // finish decide «pedido hecho» por pedido_id numérico: un rechazo no lo trae
    assert.ok(pagina.includes('typeof data.pedido_id === "number"'));
  },
);

caso("un nombre con HTML llega como texto (showError usa textContent)", () => {
  assert.ok(
    texto("sin_stock: <img src=x onerror=alert(1)>").includes(
      "<img src=x onerror=alert(1)>",
    ),
  );
  assert.ok(
    pagina.includes("errorBox.textContent = text"),
    "showError debe seguir usando textContent",
  );
});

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
