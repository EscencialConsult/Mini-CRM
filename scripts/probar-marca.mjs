// Prueba la lógica de los colores y el logo de marca por cuenta (sin red ni base de datos):
//   node scripts/probar-marca.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const M = await import(
  pathToFileURL(join(raiz, "src", "components", "crm", "marca", "colores.ts"))
    .href
);

const casos = [
  [
    "suavizar: baja la saturación de colores chillones y deja los sobrios",
    () => {
      const rojo = M.aOklch(M.suavizar("#c62828"));
      assert.ok(rojo.c <= M.CROMA_MAXIMO + 0.005);
      assert.ok(
        Math.abs(rojo.h - M.aOklch("#c62828").h) < 6,
        "conserva el tono",
      );
      assert.equal(M.suavizar("#37474f"), "#37474f");
      for (const hex of ["#c62828", "#00e676", "#ff1744", "#2962ff"]) {
        const v = M.variablesDeMarca(hex);
        for (const modo of [v.claro, v.oscuro]) {
          assert.ok(
            M.aOklch(modo["--primary"]).c <= M.CROMA_MAXIMO + 0.01,
            hex,
          );
          assert.ok(M.aOklch(modo["--background"]).c <= 0.008, hex);
        }
      }
    },
  ],
  [
    "OKLCH: ida y vuelta conserva el color",
    () => {
      for (const hex of [
        "#c62828",
        "#1565c0",
        "#2e7d32",
        "#ffffff",
        "#000000",
      ]) {
        const { l, c, h } = M.aOklch(hex);
        assert.equal(M.deOklch(l, c, h), hex, hex);
      }
    },
  ],
  [
    "con marca roja, el fondo y el menú se tiñen de rojo suave (no lavanda) y se leen",
    () => {
      const v = M.variablesDeMarca("#c62828");
      const tonoMarca = M.aOklch("#c62828").h;
      for (const modo of [v.claro, v.oscuro]) {
        const fondo = M.aOklch(modo["--background"]);
        const dif = Math.abs(((fondo.h - tonoMarca + 540) % 360) - 180);
        assert.ok(dif < 15, `tono del fondo ${fondo.h} vs marca ${tonoMarca}`);
        assert.ok(M.contraste(modo["--primary"], modo["--accent"]) >= 4.5);
        assert.ok(
          M.contraste(modo["--primary-foreground"], modo["--primary"]) >= 4.5,
        );
      }
      assert.ok(M.contraste("#1a181d", v.claro["--background"]) >= 12);
      assert.ok(M.contraste("#fefeff", v.oscuro["--background"]) >= 12);
      assert.ok(
        M.contraste(v.claro["--muted-foreground"], v.claro["--background"]) >=
          4.5,
      );
      assert.ok(
        M.contraste(v.oscuro["--muted-foreground"], v.oscuro["--background"]) >=
          4.5,
      );
    },
  ],
  [
    "una marca gris o negra deja los grises neutros (sin tinte)",
    () => {
      const v = M.variablesDeMarca("#37474f".replace("37474f", "444444"));
      const [r, g, b] = v.claro["--background"]
        .slice(1)
        .match(/../g)
        .map((x) => parseInt(x, 16));
      assert.ok(
        Math.max(r, g, b) - Math.min(r, g, b) <= 2,
        v.claro["--background"],
      );
    },
  ],
  [
    "esLogoAncho: un logo con el nombre escrito (ancho) se distingue de uno cuadrado",
    () => {
      assert.equal(M.esLogoAncho(512, 512), false);
      assert.equal(M.esLogoAncho(600, 400), false);
      assert.equal(M.esLogoAncho(800, 200), true);
      assert.equal(M.esLogoAncho(100, 0), false);
    },
  ],
  [
    "normalizarHex acepta #abc, abc y mayúsculas; rechaza lo demás",
    () => {
      assert.equal(M.normalizarHex("#ABC"), "#aabbcc");
      assert.equal(M.normalizarHex(" 1565C0 "), "#1565c0");
      assert.equal(M.normalizarHex("#1565c0"), "#1565c0");
      assert.equal(M.normalizarHex("#12345"), null);
      assert.equal(M.normalizarHex("rojo"), null);
      assert.equal(M.normalizarHex(null), null);
    },
  ],
  [
    "contraste: negro sobre blanco es 21 y un color consigo mismo es 1",
    () => {
      assert.equal(Math.round(M.contraste("#000000", "#ffffff")), 21);
      assert.equal(M.contraste("#1565c0", "#1565c0"), 1);
    },
  ],
  [
    "un color muy claro (amarillo) se oscurece hasta leerse sobre blanco",
    () => {
      const v = M.variablesDeMarca("#ffeb3b");
      assert.ok(M.contraste(v.claro["--primary"], v.claro["--accent"]) >= 4.5);
      // y el texto del botón se lee sobre el botón
      assert.ok(
        M.contraste(v.claro["--primary-foreground"], v.claro["--primary"]) >=
          4.5,
      );
    },
  ],
  [
    "un color muy oscuro (azul marino) se aclara en modo oscuro",
    () => {
      const v = M.variablesDeMarca("#0d1b3e");
      assert.equal(v.claro["--primary"], "#0d1b3e"); // en claro ya se lee: no se toca
      assert.ok(
        M.contraste(v.oscuro["--primary"], v.oscuro["--accent"]) >= 4.5,
      );
      assert.ok(
        M.contraste(v.oscuro["--primary-foreground"], v.oscuro["--primary"]) >=
          4.5,
      );
    },
  ],
  [
    "todos los colores sugeridos dan botones legibles en claro y en oscuro",
    () => {
      for (const { hex } of M.COLORES_SUGERIDOS) {
        const v = M.variablesDeMarca(hex);
        for (const modo of [v.claro, v.oscuro]) {
          assert.ok(
            M.contraste(modo["--primary-foreground"], modo["--primary"]) >= 4.5,
            hex,
          );
        }
      }
    },
  ],
  [
    "cssDeMarca arma :root y .dark (en ese orden, para que el oscuro gane)",
    () => {
      const css = M.cssDeMarca("#2e7d32");
      assert.match(css, /^:root\{--[a-z-]+:#[0-9a-f]{6};/);
      assert.match(css, /--primary:#[0-9a-f]{6};/);
      assert.ok(css.indexOf(".dark{") > css.indexOf(":root{"));
      assert.ok(!/[<>]/.test(css)); // nada que pueda cerrar la etiqueta <style>
    },
  ],
  [
    "avisoDeColor avisa con colores extremos y no con uno normal",
    () => {
      assert.match(M.avisoDeColor("#fff59d"), /muy claro/);
      assert.match(M.avisoDeColor("#050505"), /muy oscuro/);
      assert.equal(M.avisoDeColor("#1565c0"), null);
    },
  ],
  [
    "problemaDeLogo: solo PNG, JPG o WEBP y hasta 512 KB (SVG no)",
    () => {
      assert.equal(M.problemaDeLogo({ type: "image/png", size: 1000 }), null);
      assert.match(
        M.problemaDeLogo({ type: "image/svg+xml", size: 1000 }),
        /PNG, JPG o WEBP/,
      );
      assert.match(
        M.problemaDeLogo({ type: "image/png", size: 600 * 1024 }),
        /512 KB/,
      );
    },
  ],
  [
    "rutaDeLogo arma <cuenta>/<único>.<ext> con caracteres seguros",
    () => {
      assert.equal(M.rutaDeLogo(12, "image/png", "abc-123"), "12/abc-123.png");
      assert.equal(M.rutaDeLogo(12, "image/jpeg", "a/b.c"), "12/abc.jpg");
      assert.equal(M.rutaDeLogo(3, "image/webp", "../"), "3/logo.webp");
      assert.match(
        M.rutaDeLogo(12, "image/png", crypto.randomUUID()),
        /^12\/[A-Za-z0-9_-]{1,64}\.png$/,
      );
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
    console.error("FALLA", nombre, "\n   ", e.message);
  }
}
if (fallos) process.exit(1);
console.log(`\n${casos.length} casos en verde`);
