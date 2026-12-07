// Prueba las reglas de «última compra» de la lista de Clientes, sin red ni base:
// textos («hace 12 días»), días sin comprar, fecha de corte y la traducción del
// filtro de la pantalla al de la API (src/components/crm/domain/ultimaCompra.ts).
//
//   npm run test:compra
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const {
  DIAS_SIN_COMPRAR,
  NUNCA_COMPRO,
  diasSinComprar,
  fechaCorte,
  filtroSinComprar,
  hoyArgentina,
  textoUltimaCompra,
} = await import(
  pathToFileURL(
    join(raiz, "src", "components", "crm", "domain", "ultimaCompra.ts"),
  ).href
);

const { celdaCsv, telefonoCsv } = await import(
  pathToFileURL(join(raiz, "src", "components", "crm", "shared", "csv.ts")).href
);

const HOY = "2026-12-04";
let pruebas = 0;
const prueba = (nombre, fn) => {
  fn();
  pruebas += 1;
  console.log(`✓ ${nombre}`);
};

prueba("días sin comprar", () => {
  assert.equal(diasSinComprar("2026-12-04", HOY), 0);
  assert.equal(diasSinComprar("2026-12-03", HOY), 1);
  assert.equal(diasSinComprar("2026-11-22", HOY), 12);
  assert.equal(diasSinComprar("2025-12-04", HOY), 365);
  assert.equal(diasSinComprar(null, HOY), null);
  assert.equal(diasSinComprar(undefined, HOY), null);
  assert.equal(diasSinComprar("", HOY), null);
  // Una fecha futura (reloj atrasado) no da días negativos
  assert.equal(diasSinComprar("2026-12-10", HOY), 0);
  // Cruza el cambio de año y un año bisiesto
  assert.equal(diasSinComprar("2023-12-31", "2024-03-01"), 61);
});

prueba("texto de la columna", () => {
  assert.equal(textoUltimaCompra(null, HOY), "Nunca");
  assert.equal(textoUltimaCompra("2026-12-04", HOY), "Hoy");
  assert.equal(textoUltimaCompra("2026-12-03", HOY), "Ayer");
  assert.equal(textoUltimaCompra("2026-11-22", HOY), "hace 12 días");
  assert.equal(textoUltimaCompra("2026-10-06", HOY), "hace 59 días");
  assert.equal(textoUltimaCompra("2026-10-05", HOY), "hace 2 meses");
  assert.equal(textoUltimaCompra("2026-03-04", HOY), "hace 9 meses");
  assert.equal(textoUltimaCompra("2024-12-04", HOY), "hace 2 años");
  // Con hora (por si la API la trajera): se toma el día
  assert.equal(
    textoUltimaCompra("2026-11-22T15:00:00-03:00", HOY),
    "hace 12 días",
  );
});

prueba("fecha de corte", () => {
  assert.equal(fechaCorte(HOY, 15), "2026-11-19");
  assert.equal(fechaCorte(HOY, 30), "2026-11-04");
  assert.equal(fechaCorte(HOY, 90), "2026-09-05");
  assert.equal(fechaCorte("2026-01-10", 15), "2025-12-26");
  assert.equal(fechaCorte("2024-03-01", 1), "2024-02-29");
});

prueba("«más de N días» no incluye justo N días", () => {
  // Compró hace exactamente 30 días: la fecha NO es anterior al corte
  const corte = fechaCorte(HOY, 30);
  assert.ok(!("2026-11-04" < corte));
  assert.ok("2026-11-03" < corte);
});

prueba("filtro de pantalla → filtro de la API", () => {
  assert.deepEqual(filtroSinComprar(NUNCA_COMPRO, HOY), {
    "ultima_compra@is": null,
  });
  assert.deepEqual(filtroSinComprar("30", HOY), {
    "ultima_compra@lt": "2026-11-04",
  });
  assert.deepEqual(filtroSinComprar(60, HOY), {
    "ultima_compra@lt": "2026-10-05",
  });
  for (const raro of ["", "0", "-5", "abc", "1.5", null, undefined]) {
    assert.deepEqual(
      filtroSinComprar(raro, HOY),
      {},
      `valor raro: ${String(raro)}`,
    );
  }
});

prueba("las opciones del filtro son 15 / 30 / 60 / 90", () => {
  assert.deepEqual([...DIAS_SIN_COMPRAR], [15, 30, 60, 90]);
});

prueba("«hoy» es el de Argentina, no el del navegador", () => {
  // 02:30 UTC del 5 = 23:30 del 4 en Buenos Aires
  assert.equal(hoyArgentina(new Date("2026-12-05T02:30:00Z")), "2026-12-04");
  // 03:00 UTC = medianoche en Buenos Aires: ya es el 5
  assert.equal(hoyArgentina(new Date("2026-12-05T03:00:00Z")), "2026-12-05");
  assert.equal(hoyArgentina(new Date("2026-12-04T15:00:00Z")), "2026-12-04");
  assert.equal(hoyArgentina(new Date("2026-01-01T01:00:00Z")), "2025-12-31");
  assert.match(hoyArgentina(), /^\d{4}-\d{2}-\d{2}$/);
  // El corte usa ese día: a las 23:30 del 4, «más de 30 días» es antes del 4 de noviembre
  assert.equal(
    fechaCorte(hoyArgentina(new Date("2026-12-05T02:30:00Z")), 30),
    "2026-11-04",
  );
});

prueba("teléfonos en el CSV: texto legible y sin fórmulas", () => {
  const celda = (t) => celdaCsv(telefonoCsv(t));
  // Sin «+» al principio (Excel lo lee como fórmula): el código de país va primero
  assert.equal(celda("+54 9 11 5555-1201"), "54 9 11 5555-1201");
  assert.equal(celda("+ 54 11 5555 1201"), "54 11 5555 1201");
  assert.equal(celda("0054 9 11 5555-1201"), "54 9 11 5555-1201");
  // Solo cifras: agrupado, para que Excel no lo vuelva «1,16E+09» ni pierda el cero
  assert.equal(celda("1155551201"), "11 5555-1201");
  assert.equal(celda("01155551201"), "011 5555-1201");
  assert.equal(celda("5491155551201"), "54911 5555-1201");
  assert.equal(celda("55551201"), "5555-1201");
  // Lo que ya tiene espacios, guiones o paréntesis se deja como está
  assert.equal(celda("(011) 5555-1201"), "(011) 5555-1201");
  assert.equal(celda("11 5555-1201"), "11 5555-1201");
  assert.equal(celda("4444-1212"), "4444-1212");
  assert.equal(celda(null), "");
  assert.equal(celda("   "), "");
  // Ninguno de los resultados normales empieza con un carácter de fórmula
  for (const t of [
    "+54 9 11 5555-1201",
    "1155551201",
    "0054 11 5555",
    "(011) 5555-1201",
  ]) {
    assert.doesNotMatch(telefonoCsv(t), /^[=+\-@\t\r]/, t);
  }
  // La neutralización de celdaCsv sigue en pie: un «teléfono» con fórmula sale con comilla
  assert.equal(celda("=1+1"), "'=1+1");
  assert.equal(celda("@SUMA(A1)"), "'@SUMA(A1)");
  assert.equal(celda("-cmd|' /C calc'!A0"), "'-cmd|' /C calc'!A0");
});

prueba(
  "orden: «Nunca» queda al final al ordenar de más reciente a más antigua",
  () => {
    // ra-data-postgrest arma `order=<campo>.<sentido>`: el proveedor ya pide `desc.nullslast`
    const fuente = readFileSync(
      join(raiz, "src", "components", "crm", "providers", "dataProvider.ts"),
      "utf8",
    );
    assert.match(fuente, /const ORDEN_DESC = "desc\.nullslast";/);
    assert.match(fuente, /const ORDEN_ASC = "asc";/);
  },
);

console.log(`\n${pruebas} pruebas ok`);
