// Prueba la lógica de la pantalla de Stock (sin red ni base de datos):
//   node scripts/probar-stock.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const L = await import(
  pathToFileURL(join(raiz, "src", "components", "crm", "stock", "logica.ts"))
    .href
);

const casos = [
  [
    "stockResultante: entrada suma, salida resta, ajuste fija el total",
    () => {
      assert.equal(L.stockResultante(10, "entrada", 5), 15);
      assert.equal(L.stockResultante(10, "salida", 3), 7);
      assert.equal(L.stockResultante(10, "ajuste", 4), 4);
    },
  ],
  [
    "una salida puede dejar el stock negativo (se avisa, no se bloquea)",
    () => {
      assert.equal(L.stockResultante(2, "salida", 5), -3);
    },
  ],
  [
    "diferencia guarda lo que falta o sobra",
    () => {
      assert.equal(L.diferencia(10, "ajuste", 7), -3);
      assert.equal(L.diferencia(10, "ajuste", 12), 2);
      assert.equal(L.diferencia(10, "entrada", 5), 5);
      assert.equal(L.diferencia(10, "salida", 5), -5);
    },
  ],
  [
    "leerCantidad: es-AR (punto de miles, coma decimal), como el recuento; máximo dos decimales",
    () => {
      assert.equal(L.leerCantidad("12"), 12);
      assert.equal(L.leerCantidad("12,5"), 12.5);
      assert.equal(L.leerCantidad(" 12.25 "), 12.25);
      // Punto de miles: igual que leerNumero del recuento por archivo
      assert.equal(L.leerCantidad("1.250"), 1250);
      assert.equal(L.leerCantidad("12.345"), 12345);
      assert.equal(L.leerCantidad("1.250,5"), 1250.5);
      assert.equal(L.leerCantidad("1.250,75"), 1250.75);
      assert.equal(L.leerCantidad("1.000.000"), 1000000);
      assert.equal(L.leerCantidad("1 250"), 1250);
      assert.equal(L.leerCantidad("-1.250"), -1250);
      // Lo ambiguo o mal escrito no se adivina
      assert.equal(L.leerCantidad("1.25,5"), null);
      assert.equal(L.leerCantidad("1,250.5"), null);
      assert.equal(L.leerCantidad("12,345"), null);
      assert.equal(L.leerCantidad("0.250"), null);
      assert.equal(L.leerCantidad("1..250"), null);
      assert.equal(L.leerCantidad("abc"), null);
      assert.equal(L.leerCantidad(""), null);
      assert.equal(L.leerCantidad("1e3"), null);
      assert.equal(L.leerCantidad("1000000000"), null);
      assert.equal(L.leerCantidad("999999999.99"), 999999999.99);
    },
  ],
  [
    "validarMovimiento: cantidad inválida o no positiva",
    () => {
      assert.match(
        L.validarMovimiento("entrada", "", "", 0),
        /cantidad válida/,
      );
      assert.match(L.validarMovimiento("entrada", "0", "", 0), /mayor a cero/);
      assert.match(L.validarMovimiento("entrada", "-2", "", 0), /mayor a cero/);
      assert.equal(L.validarMovimiento("entrada", "5", "", 0), null);
    },
  ],
  [
    "una salida pide motivo; una entrada no",
    () => {
      assert.match(
        L.validarMovimiento("salida", "2", "  ", 10),
        /por qué salió/,
      );
      assert.equal(L.validarMovimiento("salida", "2", "Rotura", 10), null);
      assert.equal(L.validarMovimiento("entrada", "2", "", 10), null);
    },
  ],
  [
    "un ajuste pide motivo, no acepta el mismo total ni uno negativo",
    () => {
      assert.match(
        L.validarMovimiento("ajuste", "10", "Recuento", 10),
        /misma cantidad/,
      );
      assert.match(
        L.validarMovimiento("ajuste", "-1", "Recuento", 10),
        /negativo/,
      );
      assert.match(L.validarMovimiento("ajuste", "8", "", 10), /motivo/);
      assert.equal(L.validarMovimiento("ajuste", "8", "Recuento", 10), null);
      assert.equal(L.validarMovimiento("ajuste", "0", "Recuento", 10), null);
    },
  ],
  [
    "resumirStock cuenta controlados, bajos, sin stock y valor",
    () => {
      const r = L.resumirStock([
        {
          controla_stock: true,
          stock_actual: 10,
          stock_minimo: 2,
          valor: 1000,
          estado: "ok",
        },
        {
          controla_stock: true,
          stock_actual: 1,
          stock_minimo: 2,
          valor: 200,
          estado: "bajo",
        },
        {
          controla_stock: true,
          stock_actual: -2,
          stock_minimo: 0,
          valor: -400,
          estado: "sin_stock",
        },
        {
          controla_stock: false,
          stock_actual: null,
          stock_minimo: 0,
          valor: null,
          estado: "sin_control",
        },
      ]);
      assert.deepEqual(r, {
        controlados: 3,
        sinStock: 1,
        bajos: 1,
        sinControl: 1,
        valor: 1200,
      });
    },
  ],
  [
    "todos los estados tienen etiqueta y tono",
    () => {
      for (const e of ["ok", "bajo", "sin_stock", "sin_control"])
        assert.ok(L.ESTADOS_STOCK[e].etiqueta, e);
    },
  ],
  [
    "tipos de movimiento: hay tres y cada uno explica qué pregunta",
    () => {
      assert.deepEqual(
        L.TIPOS_MOVIMIENTO.map((t) => t.valor),
        ["entrada", "salida", "ajuste"],
      );
      for (const t of L.TIPOS_MOVIMIENTO) assert.ok(t.ayuda && t.cantidad);
    },
  ],
  [
    "los movimientos del sistema tienen nombre en el historial",
    () => {
      for (const t of ["inicial", "venta", "devolucion_venta", "ajuste"])
        assert.ok(L.NOMBRE_TIPO[t], t);
    },
  ],
  [
    "avisoDeStock: informa, avisa si no alcanza y alerta si no hay",
    () => {
      assert.equal(L.avisoDeStock(10, 3).tono, "info");
      assert.match(L.avisoDeStock(10, 3).texto, /Hay 10 unidades/);
      const falta = L.avisoDeStock(4, 6);
      assert.equal(falta.tono, "aviso");
      assert.match(falta.texto, /Solo hay 4 unidades.*faltarían 2 unidades/);
      assert.equal(L.avisoDeStock(0, 1).tono, "peligro");
      assert.equal(L.avisoDeStock(-3, 1).tono, "peligro");
      assert.equal(L.avisoDeStock(10, 10).tono, "info");
    },
  ],
  [
    "textoUnidades respeta singular y plural",
    () => {
      assert.equal(L.textoUnidades(1), "1 unidad");
      assert.equal(L.textoUnidades(3), "3 unidades");
      assert.equal(L.textoUnidades(2.5), "2,5 unidades");
    },
  ],
  [
    "nivelDeStock: la barra mide hasta 3 veces el mínimo y sin mínimo no hay barra",
    () => {
      assert.equal(L.nivelDeStock(10, 0), null);
      assert.equal(L.nivelDeStock(10, -1), null);
      assert.deepEqual(L.nivelDeStock(0, 5), { relleno: 0, marca: 1 / 3 });
      assert.deepEqual(L.nivelDeStock(-4, 5), { relleno: 0, marca: 1 / 3 });
      assert.equal(L.nivelDeStock(5, 5).relleno, 1 / 3);
      assert.equal(L.nivelDeStock(15, 5).relleno, 1);
      assert.equal(L.nivelDeStock(500, 5).relleno, 1);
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
