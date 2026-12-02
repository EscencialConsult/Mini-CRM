// Prueba los colores sugeridos a partir del logo (función pura, sin navegador):
//   node scripts/probar-colores-logo.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const { coloresDominantes } = await import(
  pathToFileURL(
    join(raiz, "src", "components", "crm", "marca", "coloresDeLogo.ts"),
  ).href
);

/** Arma píxeles RGBA: cada tramo es [r, g, b, a, cantidad]. */
const pixeles = (...tramos) => {
  const salida = [];
  for (const [r, g, b, a, n] of tramos) {
    for (let i = 0; i < n; i++) salida.push(r, g, b, a);
  }
  return new Uint8ClampedArray(salida);
};

const ROJO = [220, 30, 40, 255];
const AZUL = [20, 60, 200, 255];
const BLANCO = [255, 255, 255, 255];

/** Tono en grados, para afirmar «es un rojo» sin atarse al tono exacto. */
const tono = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const max = Math.max(r, g, b);
  const c = max - Math.min(r, g, b);
  const h =
    max === r
      ? ((g - b) / c) % 6
      : max === g
        ? (b - r) / c + 2
        : (r - g) / c + 4;
  return (h * 60 + 360) % 360;
};
const esRojo = (hex) => {
  const t = tono(hex);
  return t < 20 || t > 340;
};

const casos = [
  [
    "un logo rojo sobre blanco da rojo",
    () => {
      assert.deepEqual(
        coloresDominantes(pixeles([...BLANCO, 800], [...ROJO, 200])),
        ["#dc1e28"],
      );
    },
  ],
  [
    "rojo y azul en 70/30 da [rojo, azul]",
    () => {
      assert.deepEqual(
        coloresDominantes(pixeles([...AZUL, 300], [...ROJO, 700])),
        ["#dc1e28", "#143cc8"],
      );
    },
  ],
  [
    "transparente más verde da verde (lo transparente no cuenta, aunque sea mayoría)",
    () => {
      assert.deepEqual(
        coloresDominantes(
          pixeles([255, 0, 0, 0, 900], [30, 160, 60, 255, 100]),
        ),
        ["#1ea03c"],
      );
    },
  ],
  [
    "todo negro da negro",
    () => {
      assert.deepEqual(coloresDominantes(pixeles([0, 0, 0, 255, 500])), [
        "#000000",
      ]);
    },
  ],
  [
    "texto negro sobre blanco da el negro, nunca el blanco del fondo",
    () => {
      assert.deepEqual(
        coloresDominantes(pixeles([...BLANCO, 900], [10, 10, 10, 255, 100])),
        ["#0a0a0a"],
      );
    },
  ],
  [
    "un logo solo blanco no sugiere nada",
    () => {
      assert.deepEqual(coloresDominantes(pixeles([...BLANCO, 100])), []);
    },
  ],
  [
    "un degradé de rojos da un solo rojo",
    () => {
      const tramos = [];
      for (let i = 0; i < 64; i++)
        tramos.push([120 + i * 2, 10 + (i % 8), 15, 255, 10]);
      const r = coloresDominantes(pixeles(...tramos));
      assert.equal(r.length, 1, `salió ${r.join(", ")}`);
      assert.ok(esRojo(r[0]), r[0]);
    },
  ],
  [
    "un arreglo vacío o todo transparente da []",
    () => {
      assert.deepEqual(coloresDominantes(new Uint8ClampedArray(0)), []);
      assert.deepEqual(coloresDominantes(pixeles([10, 200, 10, 0, 50])), []);
    },
  ],
  [
    "el borde suavizado entre dos colores no aparece como un tercero",
    () => {
      // 600 rojos, 380 azules y 20 violetas de borde (2 %)
      const r = coloresDominantes(
        pixeles([...ROJO, 600], [...AZUL, 380], [120, 45, 120, 255, 20]),
      );
      assert.deepEqual(r, ["#dc1e28", "#143cc8"]);
    },
  ],
  [
    "respeta el máximo, devuelve minúsculas y es determinista",
    () => {
      const px = pixeles(
        [...ROJO, 400],
        [...AZUL, 300],
        [30, 160, 60, 255, 200],
        [240, 200, 20, 255, 150],
        [150, 40, 200, 255, 100],
      );
      const r = coloresDominantes(px, 3);
      assert.equal(r.length, 3);
      assert.deepEqual(r, coloresDominantes(px, 3));
      for (const hex of r) assert.match(hex, /^#[0-9a-f]{6}$/);
      assert.deepEqual(coloresDominantes(px, 0), []);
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
