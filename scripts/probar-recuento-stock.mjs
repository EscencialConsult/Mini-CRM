// Prueba la lógica del recuento de stock desde un archivo (sin red ni base de datos):
//   node scripts/probar-recuento-stock.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const R = await import(
  pathToFileURL(
    join(
      raiz,
      "src",
      "components",
      "crm",
      "stock",
      "recuento",
      "interpretarRecuento.ts",
    ),
  ).href
);

const prod = (id, nombre, extra = {}) => ({
  id,
  nombre,
  codigo_barras: null,
  codigo: null,
  controla_stock: true,
  stock_actual: 10,
  ...extra,
});
const PRODUCTOS = [
  prod(1, "Leche Entera 1 L", {
    codigo_barras: "7793940109003",
    codigo: "000000000101027",
  }),
  prod(2, "Manteca 200 g", { codigo_barras: "7791058000212", stock_actual: 4 }),
  prod(3, "Queso Cremoso", { controla_stock: false, stock_actual: 0 }),
  prod(4, "Dulce de Leche", { codigo_barras: "7790001" }),
  prod(5, "Dulce de Leche Light", { codigo_barras: "7790001" }), // mismo código que el 4: ambiguo
];
const leer = (filas) => R.interpretarRecuento(filas);
const analizar = (filas) => R.analizarRecuento(leer(filas).filas, PRODUCTOS);

const casos = [
  [
    "marca los saltos de 10 veces o más (punto de miles mal leído)",
    () => {
      const r = analizar([
        ["Código de barras", "Cantidad"],
        ["7793940109003", "2.500"], // 10 → 2500
        ["7791058000212", "6"], // 4 → 6: normal
      ]);
      assert.equal(r.saltos.length, 1);
      assert.equal(r.saltos[0].producto.id, 1);
      assert.equal(r.items.length, 2);
    },
  ],
  [
    "si el archivo trae «Stock» (sistema) y «Contado», manda lo contado",
    () => {
      const r = leer([
        ["Código de barras", "Stock", "Contado"],
        ["7793940109003", "10", "7"],
      ]);
      assert.equal(r.filas[0].cantidad, 7);
    },
  ],
  [
    "misma cantidad pero otro mínimo también es un cambio",
    () => {
      const con = [
        prod(1, "Leche", {
          codigo_barras: "7793940109003",
          stock_actual: 10,
          stock_minimo: 2,
        }),
      ];
      const r = R.analizarRecuento(
        leer([
          ["Código de barras", "Cantidad", "Mínimo"],
          ["7793940109003", "10", "5"],
        ]).filas,
        con,
      );
      assert.equal(r.cambian, 1);
      assert.equal(r.items.length, 1);
      assert.equal(r.items[0].minimo, 5);
      const igual = R.analizarRecuento(
        leer([
          ["Código de barras", "Cantidad", "Mínimo"],
          ["7793940109003", "10", "2"],
        ]).filas,
        con,
      );
      assert.equal(igual.sinCambios, 1);
      assert.equal(igual.items.length, 0);
    },
  ],
  [
    "detecta las columnas aunque el archivo traiga un título arriba",
    () => {
      const r = leer([
        ["Control de inventario"],
        [""],
        ["Cod.Barra", "Artículo", "Existencia"],
        ["7793940109003", "Leche", "12"],
      ]);
      assert.equal(r.problema, null);
      assert.equal(r.columnas.barras, true);
      assert.equal(r.columnas.cantidad, true);
      assert.equal(r.filas.length, 1);
      assert.equal(r.filas[0].numero, 4);
      assert.equal(r.filas[0].cantidad, 12);
    },
  ],
  [
    "sin columna de cantidad o sin identificador, explica el problema",
    () => {
      assert.match(
        leer([
          ["Artículo", "Precio"],
          ["Leche", "10"],
        ]).problema,
        /No encontré las columnas/,
      );
      assert.match(
        leer([["Cantidad"], ["5"]]).problema,
        /No encontré las columnas/,
      );
      assert.equal(leer([]).problema !== null, true);
    },
  ],
  [
    "lee cantidades con coma, punto y decimales",
    () => {
      const r = leer([
        ["Código de barras", "Cantidad"],
        ["1", "12,5"],
        ["2", "3.25"],
        ["3", "7"],
      ]);
      assert.deepEqual(
        r.filas.map((f) => f.cantidad),
        [12.5, 3.25, 7],
      );
    },
  ],
  [
    "filas inválidas: sin identificador, sin cantidad, negativa, texto, enorme",
    () => {
      const r = leer([
        ["Código de barras", "Artículo", "Cantidad"],
        ["", "", "5"],
        ["1", "A", ""],
        ["2", "B", "-3"],
        ["3", "C", "abc"],
        ["4", "D", "99999999999"],
        ["5", "E", "4"],
      ]);
      assert.deepEqual(
        r.filas.map((f) => f.error !== ""),
        [true, true, true, true, true, false],
      );
      assert.match(r.filas[0].error, /ni nombre/);
      assert.match(r.filas[1].error, /Falta la cantidad/);
      assert.match(r.filas[2].error, /negativa/);
      assert.match(r.filas[3].error, /no es un número/);
      assert.match(r.filas[4].error, /demasiado grande/);
    },
  ],
  [
    "ignora las filas vacías",
    () => {
      const r = leer([
        ["Código de barras", "Cantidad"],
        ["", ""],
        ["1", "5"],
        ["", ""],
      ]);
      assert.equal(r.filas.length, 1);
    },
  ],
  [
    "claveCodigo ignora ceros a la izquierda, espacios y signos",
    () => {
      assert.equal(R.claveCodigo("000123"), R.claveCodigo("123"));
      assert.equal(R.claveCodigo(" 779-3940 109003 "), "7793940109003");
      assert.equal(R.claveCodigo("000"), "0");
    },
  ],
  [
    "cruza por código de barras; el stock que ya tiene cambia o queda igual",
    () => {
      const a = analizar([
        ["Código de barras", "Cantidad"],
        ["7793940109003", "25"],
        ["7791058000212", "4"],
      ]);
      assert.deepEqual(
        a.filas.map((f) => f.veredicto),
        ["cambia", "sin_cambios"],
      );
      assert.equal(a.cambian, 1);
      assert.equal(a.sinCambios, 1);
      assert.equal(a.sube, 15);
      assert.equal(a.baja, 0);
      assert.deepEqual(a.items, [
        { producto_id: 1, cantidad: 25, minimo: null },
      ]);
    },
  ],
  [
    "si no hay código de barras, cruza por código interno y por nombre (con ceros y mayúsculas distintos)",
    () => {
      const a = analizar([
        ["Código", "Artículo", "Cantidad"],
        ["101027", "", "3"],
        ["", "  manteca   200 G ", "9"],
      ]);
      assert.deepEqual(
        a.filas.map((f) => f.producto?.id),
        [1, 2],
      );
      assert.equal(a.baja, 7); // 10 → 3
      assert.equal(a.sube, 5); // 4 → 9
    },
  ],
  [
    "un producto que no controlaba stock empieza a controlarse con esa cantidad",
    () => {
      const a = analizar([
        ["Artículo", "Cantidad"],
        ["Queso Cremoso", "8"],
      ]);
      assert.equal(a.filas[0].veredicto, "activa");
      assert.equal(a.activan, 1);
      assert.equal(a.cambian, 0);
      assert.deepEqual(a.items, [
        { producto_id: 3, cantidad: 8, minimo: null },
      ]);
    },
  ],
  [
    "un código que coincide con dos productos no se adivina",
    () => {
      const a = analizar([
        ["Código de barras", "Cantidad"],
        ["7790001", "5"],
      ]);
      assert.equal(a.filas[0].veredicto, "ambiguo");
      assert.equal(a.ambiguos, 1);
      assert.equal(a.items.length, 0);
    },
  ],
  [
    "un producto que no existe queda como no encontrado",
    () => {
      const a = analizar([
        ["Código de barras", "Cantidad"],
        ["999", "5"],
      ]);
      assert.equal(a.filas[0].veredicto, "no_encontrado");
      assert.equal(a.noEncontrados, 1);
    },
  ],
  [
    "si el mismo producto está dos veces, vale la última fila",
    () => {
      const a = analizar([
        ["Código de barras", "Cantidad"],
        ["7793940109003", "1"],
        ["7793940109003", "30"],
      ]);
      assert.deepEqual(
        a.filas.map((f) => f.veredicto),
        ["repetido", "cambia"],
      );
      assert.equal(a.repetidos, 1);
      assert.deepEqual(a.items, [
        { producto_id: 1, cantidad: 30, minimo: null },
      ]);
    },
  ],
  [
    "el mínimo del archivo viaja junto con la cantidad",
    () => {
      const a = analizar([
        ["Código de barras", "Cantidad", "Mínimo"],
        ["7793940109003", "20", "6"],
      ]);
      assert.equal(a.items[0].minimo, 6);
      const malo = leer([
        ["Código de barras", "Cantidad", "Mínimo"],
        ["7793940109003", "20", "x"],
      ]);
      assert.match(malo.filas[0].error, /mínimo/);
    },
  ],
  [
    "filasNoAplicadas lista las que hay que corregir, con fila y motivo",
    () => {
      const a = analizar([
        ["Código de barras", "Cantidad"],
        ["999", "1"],
        ["7790001", "2"],
        ["7793940109003", "3"],
      ]);
      const no = R.filasNoAplicadas(a);
      assert.equal(no.length, 2);
      assert.equal(no[0][0], 2); // la fila 1 es el encabezado
      assert.equal(no[1][0], 3);
      assert.match(String(no[0].at(-1)), /ningún producto/);
    },
  ],
  [
    "con más de 5.000 filas pide partir el archivo",
    () => {
      const filas = [
        ["Código de barras", "Cantidad"],
        ...Array.from({ length: 5001 }, (_, i) => [String(i), "1"]),
      ];
      assert.match(leer(filas).problema, /máximo es 5000/);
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
