// Prueba la lógica de la carga masiva de productos (sin red ni base de datos):
//   node scripts/probar-importacion-productos.mjs
// Si existe el CSV real de «El Turquito» en Descargas, también lo recorre entero.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const L = await import(
  pathToFileURL(
    join(
      raiz,
      "src",
      "components",
      "crm",
      "productos",
      "importacion",
      "interpretar.ts",
    ),
  ).href
);

const filasDe = (texto) => L.interpretarArchivo(L.leerCsv(texto));
const opciones = (extra = {}) => ({
  actualizarPrecios: false,
  desde: null,
  precioMinimo: null,
  ...extra,
});
const analizarTexto = (texto, existentes = [], extra = {}) =>
  L.analizar(filasDe(texto).filas, existentes, opciones(extra));

const casos = [
  [
    "leerNumero: coma o punto decimal, miles con punto, símbolos",
    () => {
      const n = L.leerNumero;
      assert.equal(n("8,75"), 8.75);
      assert.equal(n("8.75"), 8.75);
      assert.equal(n("1.234,56"), 1234.56);
      assert.equal(n("1,234.56"), 1234.56);
      assert.equal(n("1.250"), 1250); // un punto y tres cifras: miles
      assert.equal(n("12.500"), 12500);
      assert.equal(n("0.125"), 0.13); // empieza con 0: es decimal
      assert.equal(n("1.234.567"), 1234567);
      assert.equal(n("1,234,567"), 1234567);
      assert.equal(n("$ 1.299,90"), 1299.9);
      assert.equal(n("  150  "), 150);
      assert.equal(n("12.5"), 12.5);
      assert.equal(n("150.50"), 150.5);
      assert.equal(n("-5"), -5);
      assert.equal(n("(5,00)"), -5);
      assert.equal(n("0"), 0);
      assert.equal(n("0,00"), 0);
      assert.equal(n("1,239"), 1.24); // solo una coma: es decimal, se redondea a 2
    },
  ],
  [
    "leerNumero: lo que no es un número",
    () => {
      for (const t of [
        "",
        "  ",
        "abc",
        "s/d",
        "-",
        "...",
        ",",
        null,
        undefined,
      ]) {
        assert.equal(L.leerNumero(t), null, String(t));
      }
    },
  ],
  [
    "leerFecha: día/mes/año argentino y año primero",
    () => {
      assert.equal(L.leerFecha("14/06/2013"), "2013-06-14");
      assert.equal(L.leerFecha("1/2/2024"), "2024-02-01");
      assert.equal(L.leerFecha("31-12-24"), "2024-12-31");
      assert.equal(L.leerFecha("2024-12-31"), "2024-12-31");
      assert.equal(L.leerFecha("2024/12/31 10:30"), "2024-12-31");
      assert.equal(L.leerFecha("14/06/2013 08:00:00"), "2013-06-14");
      assert.equal(L.leerFecha("31/02/2024"), null);
      assert.equal(L.leerFecha("13/13/2024"), null);
      assert.equal(L.leerFecha("ayer"), null);
      assert.equal(L.leerFecha(""), null);
    },
  ],
  [
    "hace: fecha de hace N meses",
    () => {
      assert.equal(L.hace(12, new Date(2026, 11, 3)), "2025-12-03");
      assert.equal(L.hace(1, new Date(2026, 0, 15)), "2025-12-15");
    },
  ],
  [
    "leerCsv: ; o , o tabulación, comillas, saltos dentro de comillas, BOM y CRLF",
    () => {
      assert.deepEqual(L.leerCsv("\uFEFFa;b;c\r\n1;2;3\r\n"), [
        ["a", "b", "c"],
        ["1", "2", "3"],
      ]);
      assert.deepEqual(L.leerCsv("a,b\n1,2"), [
        ["a", "b"],
        ["1", "2"],
      ]);
      assert.deepEqual(L.leerCsv("a\tb\n1\t2"), [
        ["a", "b"],
        ["1", "2"],
      ]);
      assert.deepEqual(L.leerCsv('a;b\n"x;y";"dice ""hola"""\n'), [
        ["a", "b"],
        ["x;y", 'dice "hola"'],
      ]);
      assert.deepEqual(L.leerCsv('a;b\n"uno\ndos";2'), [
        ["a", "b"],
        ["uno\ndos", "2"],
      ]);
      // Una coma decimal en un archivo con «;» no cambia el separador
      assert.deepEqual(L.leerCsv("a;b\nx;1,5"), [
        ["a", "b"],
        ["x", "1,5"],
      ]);
      // Una coma dentro de un encabezado entre comillas tampoco
      assert.deepEqual(L.leerCsv('"Precio, venta";Nombre\n1;x'), [
        ["Precio, venta", "Nombre"],
        ["1", "x"],
      ]);
      // Sin filas vacías
      assert.deepEqual(L.leerCsv("a;b\n\n;\n1;2\n"), [
        ["a", "b"],
        ["1", "2"],
      ]);
    },
  ],
  [
    "decodificar: UTF-8 y Windows-1252 (ñ y tildes de un sistema viejo)",
    () => {
      const texto = "Artículo;Año;Café con leche ñandú";
      assert.equal(L.decodificar(new TextEncoder().encode(texto)), texto);
      // Windows-1252: í=0xED, ñ=0xF1, é=0xE9
      const w = Uint8Array.from([
        ...Buffer.from("Art", "latin1"),
        0xed,
        ...Buffer.from("culo;A", "latin1"),
        0xf1,
        ...Buffer.from("o;Caf", "latin1"),
        0xe9,
      ]);
      assert.equal(L.decodificar(w), "Artículo;Año;Café");
    },
  ],
  [
    "encabezados: se reconocen sin tildes ni mayúsculas y con sinónimos",
    () => {
      const r = filasDe(
        "CÓDIGO;ARTÍCULO;COD.BARRA;PRECIO VENTA;ACTUALIZADO;Existencia;Mínimo;Rubro\nA1;Leche;779;10,5;01/06/2025;4;2;Lácteos\n",
      );
      assert.equal(r.problema, null);
      assert.deepEqual(r.columnas, {
        nombre: 1,
        precio: 3,
        codigo_barras: 2,
        codigo: 0,
        vigencia: 4,
        stock: 5,
        minimo: 6,
        etiquetas: 7, // «Rubro» se lee como etiquetas
      });
      assert.deepEqual(r.ignoradas, []);
      assert.equal(r.conEtiquetas, true);
      assert.equal(r.columnaEtiquetas, "Rubro");
      assert.deepEqual(r.filas[0].etiquetas, ["Lácteos"]);
      assert.equal(r.conVigencia, true);
      assert.equal(r.conStock, true);
      const f = r.filas[0];
      assert.equal(f.nombre, "Leche");
      assert.equal(f.precio, 10.5);
      assert.equal(f.codigoBarras, "779");
      assert.equal(f.codigo, "A1");
      assert.equal("descripcion" in f, false);
      assert.equal(f.vigencia, "2025-06-01");
      assert.equal(f.stock, 4);
      assert.equal(f.minimo, 2);
      assert.equal(f.numero, 2);
    },
  ],
  [
    "encabezados: con «Artículo» y «Descripción», el nombre es el artículo; el resto se ignora",
    () => {
      const r = filasDe(
        "Descripción;Artículo;Precio\nuna descripción larga;Coca 500;100\n",
      );
      assert.equal(r.filas[0].nombre, "Coca 500");
      assert.deepEqual(r.ignoradas, ["Descripción"]);
      const solo = filasDe("Descripción;Precio\nPan;5\n");
      assert.equal(solo.filas[0].nombre, "Pan");
    },
  ],
  [
    "faltan columnas imprescindibles o el archivo no sirve",
    () => {
      assert.match(filasDe("Código;Precio\n1;2").problema, /nombre/);
      assert.match(filasDe("Nombre;Stock\nx;1").problema, /precio/);
      assert.match(filasDe("Nombre;Precio").problema, /ninguna fila/);
      assert.match(L.interpretarArchivo([]).problema, /vacío/);
      const mucho =
        "Nombre;Precio\n" +
        Array.from({ length: L.MAXIMO_FILAS + 1 }, (_, i) => `P${i};1`).join(
          "\n",
        );
      assert.match(filasDe(mucho).problema, /máximo/);
      const justo =
        "Nombre;Precio\n" +
        Array.from({ length: L.MAXIMO_FILAS }, (_, i) => `P${i};1`).join("\n");
      assert.equal(filasDe(justo).problema, null);
    },
  ],
  [
    "rechazos con su motivo: nombre, precio vacío / 0 / negativo / texto, nombre largo",
    () => {
      const largo = "x".repeat(L.NOMBRE_MAXIMO + 1);
      const justo = "y".repeat(L.NOMBRE_MAXIMO);
      const r = filasDe(
        `Nombre;Precio\n;5\nSin precio;\nCero;0\nNegativo;-3\nTexto;abc\n${largo};5\n${justo};5\nBien;1.500,50\n`,
      );
      assert.deepEqual(
        r.filas.map((f) => f.error),
        [
          "Falta el nombre",
          "Falta el precio",
          "El precio es 0",
          "El precio es negativo",
          "El precio no es un número",
          `El nombre tiene más de ${L.NOMBRE_MAXIMO} caracteres`,
          null,
          null,
        ],
      );
      assert.equal(r.filas[7].precio, 1500.5);
      assert.equal(
        filasDe("Nombre;Precio\nGrande;99999999999999\n").filas[0].error,
        "El precio es demasiado grande",
      );
    },
  ],
  [
    "el nombre se deja prolijo (espacios simples) y sin códigos la descripción queda vacía",
    () => {
      const r = filasDe("Nombre;Precio\n  Leche   entera  ;5\n");
      assert.equal(r.filas[0].nombre, "Leche entera");
      assert.equal(r.filas[0].codigoBarras, null);
      assert.equal(r.filas[0].codigo, null);
      assert.equal(L.descripcionConCodigos(r.filas[0]), null);
      assert.equal(
        L.descripcionConCodigos({ codigoBarras: "779", codigo: "A1" }),
        "Cód. barras 779 · Cód. artículo A1",
      );
      const solo = filasDe("Nombre;Precio;Código\nLeche;5;L1\n");
      assert.equal(solo.filas[0].codigo, "L1");
      assert.equal(solo.filas[0].codigoBarras, null);
      // Para bases sin las columnas, los códigos todavía pueden ir en la descripción
      assert.equal(L.descripcionConCodigos(solo.filas[0]), "Cód. artículo L1");
    },
  ],
  [
    "stock y mínimo inválidos no rechazan el producto",
    () => {
      const r = filasDe(
        "Nombre;Precio;Stock;Mínimo\nA;5;-3;x\nB;5;12,5;2\nC;5;;\n",
      );
      assert.deepEqual(
        r.filas.map((f) => f.error),
        [null, null, null],
      );
      assert.deepEqual(
        r.filas.map((f) => f.stock),
        [null, 12.5, null],
      );
      assert.deepEqual(
        r.filas.map((f) => f.minimo),
        [null, 2, null],
      );
    },
  ],
  [
    "repetidos dentro del archivo: gana la vigencia más nueva; sin fechas, la última",
    () => {
      const a = analizarTexto(
        "Nombre;Precio;Vigencia\nLeche;5;01/01/2024\nLECHE ;6;01/01/2025\n leche;7;01/06/2023\nPan;1;\n",
      );
      assert.deepEqual(
        a.crear.map((f) => f.fila.numero),
        [3, 5],
      );
      assert.equal(a.crear[0].fila.precio, 6);
      assert.deepEqual(
        a.repetidas.map((f) => f.fila.numero),
        [2, 4],
      );
      assert.match(a.repetidas[0].motivo, /fila 3/);
      // Sin fechas: se queda la última
      const b = analizarTexto("Nombre;Precio\nLeche;5\nleche;6\nLeche;7\n");
      assert.deepEqual(
        b.crear.map((f) => f.fila.precio),
        [7],
      );
      assert.equal(b.repetidas.length, 2);
      // Con fecha y sin fecha: gana la que tiene fecha
      const c = analizarTexto(
        "Nombre;Precio;Vigencia\nLeche;5;01/01/2024\nLeche;9;\n",
      );
      assert.deepEqual(
        c.crear.map((f) => f.fila.precio),
        [5],
      );
      // Misma fecha: la última
      const d = analizarTexto(
        "Nombre;Precio;Vigencia\nLeche;5;01/01/2024\nLeche;9;01/01/2024\n",
      );
      assert.deepEqual(
        d.crear.map((f) => f.fila.precio),
        [9],
      );
    },
  ],
  [
    "ya existen en el CRM: sin importar mayúsculas ni espacios; opción de actualizar el precio",
    () => {
      const existentes = [
        { id: 1, nombre: "Leche entera", precio: 5 },
        { id: 2, nombre: "Pan", precio: 3 },
      ];
      const texto = "Nombre;Precio\nLECHE   ENTERA;5\npan;4\nQueso;9\n";
      const sin = analizarTexto(texto, existentes);
      assert.deepEqual(
        sin.crear.map((f) => f.fila.nombre),
        ["Queso"],
      );
      assert.deepEqual(
        sin.existen.map((f) => f.fila.numero),
        [2, 3],
      );
      assert.equal(sin.actualizar.length, 0);
      const con = analizarTexto(texto, existentes, { actualizarPrecios: true });
      assert.deepEqual(
        con.actualizar.map((f) => [f.fila.nombre, f.idExistente]),
        [["pan", 2]],
      );
      assert.deepEqual(
        con.existen.map((f) => [f.fila.numero, f.motivo]),
        [[2, "Ya existe con el mismo precio"]],
      );
      assert.deepEqual(
        con.crear.map((f) => f.fila.nombre),
        ["Queso"],
      );
    },
  ],
  [
    "filtros: desde una fecha (sin fecha de vigencia también queda afuera) y precio mínimo",
    () => {
      const texto =
        "Nombre;Precio;Vigencia\nViejo;50;01/01/2020\nNuevo;60;15/06/2025\nSinFecha;70;\nBarato;5;01/07/2025\n";
      const a = analizarTexto(texto, [], { desde: "2025-01-01" });
      assert.deepEqual(
        a.crear.map((f) => f.fila.nombre),
        ["Nuevo", "Barato"],
      );
      assert.deepEqual(
        a.filtradas.map((f) => f.fila.nombre),
        ["Viejo", "SinFecha"],
      );
      assert.match(
        a.filtradas[0].motivo,
        /01\/01\/2020, anterior al 01\/01\/2025/,
      );
      assert.match(a.filtradas[1].motivo, /Sin fecha/);
      const b = analizarTexto(texto, [], { precioMinimo: 55 });
      assert.deepEqual(
        b.crear.map((f) => f.fila.nombre),
        ["Nuevo", "SinFecha"],
      );
      assert.equal(b.filtradas.length, 2);
      const c = analizarTexto(texto, [], {
        desde: "2025-01-01",
        precioMinimo: 55,
      });
      assert.deepEqual(
        c.crear.map((f) => f.fila.nombre),
        ["Nuevo"],
      );
    },
  ],
  [
    "los repetidos se resuelven ANTES de filtrar (gana el más nuevo aunque el filtro lo deje afuera)",
    () => {
      const a = analizarTexto(
        "Nombre;Precio;Vigencia\nLeche;5;01/01/2020\nLeche;6;01/01/2019\n",
        [],
        { desde: "2025-01-01" },
      );
      assert.equal(a.crear.length, 0);
      assert.deepEqual(
        a.repetidas.map((f) => f.fila.numero),
        [3],
      );
      assert.deepEqual(
        a.filtradas.map((f) => f.fila.numero),
        [2],
      );
    },
  ],
  [
    "aviso de precios viejos: más del 30 % bajo $100 (no bloquea)",
    () => {
      const mucho = analizarTexto("Nombre;Precio\nA;5\nB;6\nC;7\nD;500\n");
      assert.equal(mucho.preciosBajos, 3);
      assert.equal(mucho.avisoPreciosViejos, true);
      const justo = analizarTexto(
        "Nombre;Precio\nA;5\nB;6\nC;300\nD;500\nE;600\nF;700\nG;800\nH;900\nI;1000\nJ;2000\n",
      );
      assert.equal(justo.preciosBajos, 2);
      assert.equal(justo.avisoPreciosViejos, false);
      const treinta = analizarTexto(
        "Nombre;Precio\nA;5\nB;6\nC;7\nD;500\nE;600\nF;700\nG;800\nH;900\nI;1000\nJ;2000\n",
      );
      assert.equal(
        treinta.avisoPreciosViejos,
        false,
        "exactamente 30 % no alcanza",
      );
      assert.equal(
        analizarTexto("Nombre;Precio\nA;5\n", [
          { id: 1, nombre: "A", precio: 5 },
        ]).avisoPreciosViejos,
        false,
      );
    },
  ],
  [
    "cada fila tiene un solo veredicto y los conteos cierran con el archivo",
    () => {
      const texto =
        "Nombre;Precio;Vigencia\n;5;\nOk;10;01/01/2025\nOk;11;01/01/2024\nViejo;10;01/01/2000\nExiste;10;01/01/2025\nCero;0;\n";
      const a = analizarTexto(texto, [{ id: 9, nombre: "existe", precio: 1 }], {
        desde: "2020-01-01",
      });
      const suma =
        a.crear.length +
        a.actualizar.length +
        a.existen.length +
        a.repetidas.length +
        a.invalidas.length +
        a.filtradas.length;
      assert.equal(suma, 6);
      assert.equal(a.filas.length, 6);
      assert.equal(a.noCargadas.length, 5);
      assert.deepEqual(
        a.filas.map((f) => f.veredicto),
        ["invalida", "crear", "repetida", "filtrada", "existe", "invalida"],
      );
    },
  ],
  [
    "filasNoCargadas arma el CSV de rechazados con fila y motivo",
    () => {
      const r = filasDe("Nombre;Precio\n;5\nA;x\n");
      const a = L.analizar(r.filas, [], opciones());
      const salida = L.filasNoCargadas(r.encabezado, a.noCargadas);
      assert.deepEqual(salida[0], ["Nombre", "Precio", "Fila", "Motivo"]);
      assert.deepEqual(salida[1], ["", "5", "2", "Falta el nombre"]);
      assert.deepEqual(salida[2], ["A", "x", "3", "El precio no es un número"]);
    },
  ],
  [
    "stock_cargar: se lee lo que devolvió (procesados y errores por ítem), no solo que no falló",
    () => {
      const r = L.resumirResultadoStock;
      // Todo bien
      assert.deepEqual(r({ procesados: 500, errores: [] }, 500), {
        cargados: 500,
        fallidos: 0,
        error: null,
      });
      // Algunos ítems rechazados: la función no lanza error, los informa
      assert.deepEqual(
        r(
          {
            procesados: 497,
            errores: [
              { producto_id: 5, motivo: "El producto no existe" },
              { producto_id: 6, motivo: "otro" },
              { producto_id: 7, motivo: "x" },
            ],
          },
          500,
        ),
        { cargados: 497, fallidos: 3, error: "El producto no existe" },
      );
      // Sin motivo en los errores
      assert.deepEqual(r({ procesados: 0, errores: [] }, 10), {
        cargados: 0,
        fallidos: 10,
        error: "No se pudo cargar el stock de algunos productos",
      });
      // Una versión sin resultado (null, vacío, otro formato): se da por cargada la tanda
      for (const raro of [
        null,
        undefined,
        "ok",
        7,
        {},
        { procesados: "5" },
        { errores: [] },
      ]) {
        assert.deepEqual(
          r(raro, 20),
          { cargados: 20, fallidos: 0, error: null },
          String(JSON.stringify(raro)),
        );
      }
      // Números absurdos no rompen las cuentas
      assert.deepEqual(r({ procesados: 9999, errores: [] }, 20), {
        cargados: 20,
        fallidos: 0,
        error: null,
      });
      assert.equal(r({ procesados: -4, errores: [] }, 20).fallidos, 20);
    },
  ],
  [
    "tandas parte una lista",
    () => {
      assert.deepEqual(L.tandas([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
      assert.deepEqual(L.tandas([], 200), []);
      assert.equal(
        L.tandas(
          Array.from({ length: 2001 }, (_, i) => i),
          200,
        ).length,
        11,
      );
    },
  ],
  [
    "códigos: «Código de barras» y «Código»/«Cod.Artículo» se leen en su campo, sin tocar la descripción",
    () => {
      for (const encabezado of [
        "Código;Artículo;Código de barras;Precio;Vigencia",
        "Cod.Artículo;Nombre;Cód. Barras;Precio;Vigencia",
        "SKU;Producto;EAN13;Precio venta;Fecha",
      ]) {
        const r = filasDe(`${encabezado}\n00013;Leche entera;7791234567890;1.250,50;01/06/2026\n`);
        assert.equal(r.problema, null, encabezado);
        assert.equal(r.filas[0].codigo, "00013", encabezado);
        assert.equal(r.filas[0].codigoBarras, "7791234567890", encabezado);
        assert.equal(r.filas[0].precio, 1250.5);
        assert.equal(r.filas[0].error, null);
      }
      // Los ceros a la izquierda se conservan (son texto)
      assert.equal(filasDe("Nombre;Precio;Código\nA;1;000000000131114\n").filas[0].codigo, "000000000131114");
      // Espacios de más
      const e = filasDe("Nombre;Precio;Código de barras;Código\nA;1;  779 123 ;  X 1  \n").filas[0];
      assert.equal(e.codigoBarras, "779 123");
      assert.equal(e.codigo, "X 1");
    },
  ],
  [
    "códigos: demasiado largos (más de 40) o en notación científica invalidan la fila",
    () => {
      const largo = "1".repeat(41);
      assert.match(
        filasDe(`Nombre;Precio;Código de barras\nA;1;${largo}\n`).filas[0].error,
        /código de barras tiene más de 40/,
      );
      assert.match(filasDe(`Nombre;Precio;Código\nA;1;${largo}\n`).filas[0].error, /código tiene más de 40/);
      assert.equal(filasDe(`Nombre;Precio;Código\nA;1;${"1".repeat(40)}\n`).filas[0].error, null);
      assert.match(
        filasDe("Nombre;Precio;Código de barras\nA;1;7,79134E+12\n").filas[0].error,
        /notación científica/,
      );
      assert.match(filasDe("Nombre;Precio;Código\nA;1;1.23E+14\n").filas[0].error, /notación científica/);
      // Códigos con letras que parecen ciencia pero no lo son
      assert.equal(filasDe("Nombre;Precio;Código\nA;1;E5\n").filas[0].error, null);
      assert.equal(filasDe("Nombre;Precio;Código\nA;1;12E\n").filas[0].error, null);
    },
  ],
  [
    "ya existe: por código de barras (aunque cambie el nombre) antes que por nombre",
    () => {
      const existentes = [
        { id: 1, nombre: "Leche Entera 1L", precio: 5, codigoBarras: "779111", codigo: null },
        { id: 2, nombre: "Pan", precio: 3, codigoBarras: null, codigo: null },
      ];
      const texto = "Nombre;Precio;Código de barras\nLECHE ENTERA LITRO;7;779111\nPan;3;\nQueso;9;779999\n";
      const a = analizarTexto(texto, existentes, { actualizarPrecios: true });
      assert.deepEqual(a.actualizar.map((f) => [f.fila.nombre, f.idExistente, f.coincidencia]), [
        ["LECHE ENTERA LITRO", 1, "barras"],
      ]);
      // Sin código en la fila: por nombre, como hoy
      assert.deepEqual(a.existen.map((f) => [f.fila.nombre, f.idExistente, f.coincidencia, f.motivo]), [
        ["Pan", 2, "nombre", "Ya existe con el mismo precio"],
      ]);
      assert.deepEqual(a.crear.map((f) => f.fila.nombre), ["Queso"]);
      // Sin actualizar precios: existe y lo dice
      const b = analizarTexto(texto, existentes);
      assert.equal(b.existen.length, 2);
      assert.equal(b.existen[0].motivo, "Ya existe en el CRM (mismo código de barras)");
      assert.equal(b.actualizar.length, 0);
    },
  ],
  [
    "ya existe: con código de barras que no está en el CRM, el nombre igual lo reconoce (el nombre es único en la base)",
    () => {
      const existentes = [{ id: 1, nombre: "Leche", precio: 5, codigoBarras: null, codigo: null }];
      const a = analizarTexto("Nombre;Precio;Código de barras\nleche;6;779111\n", existentes, { actualizarPrecios: true });
      assert.deepEqual(a.actualizar.map((f) => [f.idExistente, f.coincidencia]), [[1, "nombre"]]);
      assert.equal(a.crear.length, 0);
      // Y un código de barras de OTRO producto manda sobre el nombre
      const dos = [
        { id: 1, nombre: "Leche", precio: 5, codigoBarras: "111", codigo: null },
        { id: 2, nombre: "Leche descremada", precio: 5, codigoBarras: "222", codigo: null },
      ];
      const b = analizarTexto("Nombre;Precio;Código de barras\nLeche;9;222\n", dos, { actualizarPrecios: true });
      assert.deepEqual(b.actualizar.map((f) => [f.idExistente, f.coincidencia]), [[2, "barras"]]);
    },
  ],
  [
    "actualizar precios por código interno cuando no hay código de barras",
    () => {
      const existentes = [
        { id: 7, nombre: "Aceite 900cc", precio: 100, codigoBarras: null, codigo: "000123" },
        { id: 8, nombre: "Aceite 1,5L", precio: 100, codigoBarras: null, codigo: "000124" },
      ];
      const a = analizarTexto(
        "Cod.Artículo;Artículo;Precio\n000123;ACEITE GIRASOL 900;150\n000124;ACEITE GIRASOL 1.5;250\n000125;Otro;10\n",
        existentes,
        { actualizarPrecios: true },
      );
      assert.deepEqual(a.actualizar.map((f) => [f.idExistente, f.coincidencia, f.fila.precio]), [
        [7, "codigo", 150],
        [8, "codigo", 250],
      ]);
      assert.deepEqual(a.crear.map((f) => f.fila.nombre), ["Otro"]);
    },
  ],
  [
    "códigos repetidos en el CRM (la base no los obliga únicos): desempata el nombre; si ninguno coincide, no se adivina",
    () => {
      const existentes = [
        { id: 1, nombre: "Gaseosa 500", precio: 5, codigoBarras: "555", codigo: null },
        { id: 2, nombre: "Gaseosa 1L", precio: 5, codigoBarras: "555", codigo: null },
      ];
      const por = (nombre) =>
        analizarTexto(`Nombre;Precio;Código de barras\n${nombre};9;555\n`, existentes, { actualizarPrecios: true });
      assert.deepEqual(por("gaseosa 1l").actualizar.map((f) => f.idExistente), [2]);
      assert.deepEqual(por("Gaseosa 500").actualizar.map((f) => f.idExistente), [1]);
      // Ninguno se llama así: es un producto nuevo (no se pisa uno al azar)
      assert.deepEqual(por("Gaseosa 2L").crear.map((f) => f.fila.nombre), ["Gaseosa 2L"]);
    },
  ],
  [
    "dos filas del archivo que apuntan al mismo producto del CRM: la segunda no pisa el precio de la primera",
    () => {
      const existentes = [{ id: 1, nombre: "Leche", precio: 5, codigoBarras: "111", codigo: null }];
      const a = analizarTexto("Nombre;Precio;Código de barras\nLeche entera;7;111\nLeche larga vida;8;111\n", existentes, {
        actualizarPrecios: true,
      });
      assert.deepEqual(a.actualizar.map((f) => [f.fila.numero, f.fila.precio]), [[2, 7]]);
      assert.equal(a.repetidas.length, 1);
      assert.match(a.repetidas[0].motivo, /mismo producto del CRM que la fila 2/);
    },
  ],
  [
    "los productos nuevos se guardan con sus códigos en columnas (descripción vacía); sin las columnas, en la descripción",
    async () => {
      const C = await import(
        pathToFileURL(
          join(raiz, "src", "components", "crm", "productos", "importacion", "cargarProductos.ts"),
        ).href
      ).catch(() => null);
      // cargarProductos importa el cliente de Supabase (alias @/ y navegador): si no carga en Node, se prueba la
      // misma regla con descripcionConCodigos, que es la que usa
      const fila = filasDe("Código;Nombre;Código de barras;Precio\nA1;Leche;779;5\n").filas[0];
      if (C) {
        assert.deepEqual(C.aRegistro(fila, true), {
          nombre: "Leche", precio: 5, activo: true, etiquetas: [], descripcion: null, codigo_barras: "779", codigo: "A1",
        });
        assert.deepEqual(C.aRegistro(fila, false), {
          nombre: "Leche", precio: 5, activo: true, etiquetas: [], descripcion: "Cód. barras 779 · Cód. artículo A1",
        });
        assert.equal(C.PRODUCTOS_CON_CODIGOS, false);
      }
      assert.equal(L.descripcionConCodigos(fila), "Cód. barras 779 · Cód. artículo A1");
    },
  ],
];

// El archivo real (si está): se recorre entero como lo haría el diálogo
const REAL =
  "C:/Users/User1/Downloads/PasosFinalesCRM/productos-el-turquito-completo.csv";
if (existsSync(REAL)) {
  casos.push([
    "CSV real «El Turquito»: se lee entero, con tildes y sin rechazos inesperados",
    () => {
      const bytes = readFileSync(REAL);
      const texto = L.decodificar(bytes);
      assert.ok(!texto.includes("\uFFFD"), "el texto trae caracteres rotos");
      const lectura = L.interpretarArchivo(L.leerCsv(texto));
      assert.equal(lectura.problema, null);
      assert.ok(lectura.conVigencia);
      assert.ok(
        lectura.columnas.codigo !== undefined &&
          lectura.columnas.codigo_barras !== undefined,
      );
      const a = L.analizar(lectura.filas, [], opciones({ desde: L.hace(12) }));
      const cuenta = (v) => a.filas.filter((f) => f.veredicto === v).length;
      console.log(
        `   (real) filas=${lectura.filas.length} crear=${cuenta("crear")} repetidas=${cuenta("repetida")} ` +
          `invalidas=${cuenta("invalida")} filtradas=${cuenta("filtrada")} bajos=${a.preciosBajos} aviso=${a.avisoPreciosViejos}`,
      );
      assert.equal(a.filas.length, lectura.filas.length);
      assert.equal(
        a.crear.length +
          a.repetidas.length +
          a.invalidas.length +
          a.filtradas.length,
        a.filas.length,
      );
      const sinFiltro = L.analizar(lectura.filas, [], opciones());
      assert.ok(sinFiltro.crear.length > 0);
      // Las tildes llegaron bien
      assert.ok(
        lectura.filas.some((f) => /[áéíóúñÁÉÍÓÚÑ]/.test(f.nombre)),
        "no se vio ninguna tilde/ñ en los nombres",
      );
    },
  ]);
}

// El archivo actual de «El Turquito» (con «Código», «Artículo», «Código de barras», «Precio», «Vigencia»)
const ACTUAL =
  "C:/Users/User1/Downloads/PasosFinalesCRM/productos-el-turquito-actuales.csv";
if (existsSync(ACTUAL)) {
  casos.push([
    "CSV real «actuales»: códigos en su columna y cruce con un catálogo ya cargado (por barras, por código y por nombre)",
    () => {
      const lectura = L.interpretarArchivo(L.leerCsv(L.decodificar(readFileSync(ACTUAL))));
      assert.equal(lectura.problema, null);
      assert.deepEqual(lectura.columnas, { nombre: 1, precio: 3, codigo_barras: 2, codigo: 0, vigencia: 4 });
      const filas = lectura.filas;
      assert.equal(filas.length, 429);
      assert.equal(filas.filter((f) => f.error).length, 0);
      assert.equal(filas.filter((f) => f.codigo).length, 429);
      assert.equal(filas.filter((f) => f.codigoBarras).length, 355);
      // Ninguna fila lleva ya los códigos adentro de otro texto
      assert.ok(filas.every((f) => !("descripcion" in f)));
      assert.ok(filas.every((f) => (f.codigoBarras ?? "").length <= 40 && (f.codigo ?? "").length <= 40));

      // Sin catálogo: todo se crea
      assert.equal(L.analizar(filas, [], opciones()).crear.length, 429);

      // Un catálogo cargado ANTES de esta versión: nombres distintos (alguien los retocó), códigos de barras
      // (los de la migración) y sin código interno: los que tienen barras se reconocen por barras, y los que no
      // tienen barras, por nombre
      const catalogo = filas.map((f, i) => ({
        id: i + 1,
        nombre: f.codigoBarras ? `${f.nombre} (retocado)` : f.nombre,
        precio: (f.precio ?? 0) + 1,
        codigoBarras: f.codigoBarras,
        codigo: null,
      }));
      const a = L.analizar(filas, catalogo, opciones({ actualizarPrecios: true }));
      assert.equal(a.crear.length, 0, "no debería crear duplicados");
      assert.equal(a.actualizar.length, 429);
      assert.equal(a.actualizar.filter((f) => f.coincidencia === "barras").length, 355);
      assert.equal(a.actualizar.filter((f) => f.coincidencia === "nombre").length, 74);
      assert.ok(a.actualizar.every((f) => f.idExistente === filas.indexOf(f.fila) + 1));

      // Un catálogo solo con código interno (sin barras, nombres retocados): por código
      const soloCodigo = filas.map((f, i) => ({
        id: i + 1, nombre: `${f.nombre} x`, precio: (f.precio ?? 0) + 1, codigoBarras: null, codigo: f.codigo,
      }));
      const b = L.analizar(filas, soloCodigo, opciones({ actualizarPrecios: true }));
      assert.equal(b.crear.length, 0);
      assert.equal(b.actualizar.filter((f) => f.coincidencia === "codigo").length, 429);

      // Sin los campos de códigos en lo existente (base vieja): solo por nombre, como siempre
      const vieja = filas.map((f, i) => ({ id: i + 1, nombre: f.nombre, precio: f.precio }));
      const c = L.analizar(filas, vieja, opciones());
      assert.equal(c.existen.length, 429);
      assert.ok(c.existen.every((f) => f.coincidencia === "nombre"));
    },
  ]);
}

casos.push(
  [
    "etiquetas: se leen varias por celda, sin repetidas ni vacías, y «Fiambres/Quesos» es una sola",
    () => {
      assert.deepEqual(L.leerEtiquetas("Lácteos | Oferta"), ["Lácteos", "Oferta"]);
      assert.deepEqual(L.leerEtiquetas("a;b,c|d"), ["a", "b", "c", "d"]);
      assert.deepEqual(L.leerEtiquetas("Lácteos| lacteos |LÁCTEOS"), ["Lácteos"]);
      assert.deepEqual(L.leerEtiquetas(" ; |  , "), []);
      assert.deepEqual(L.leerEtiquetas("Fiambres/Quesos"), ["Fiambres/Quesos"]);
      assert.deepEqual(L.leerEtiquetas(undefined), []);
      assert.equal(L.claveEtiqueta("  LÁCTEOS  frescos "), "lacteos frescos");
    },
  ],
  [
    "etiquetas: más de 10 por producto o una de más de 40 caracteres rechaza la fila, con el motivo",
    () => {
      const once = Array.from({ length: 11 }, (_, i) => `e${i}`).join("|");
      const larga = "x".repeat(41);
      const r = filasDe(`Nombre;Precio;Etiquetas\nA;10;${once}\nB;10;${larga}\nC;10;e1|e2\n`);
      assert.match(r.filas[0].error, /11 etiquetas y el máximo es 10/);
      assert.match(r.filas[1].error, /más de 40 caracteres/);
      assert.equal(r.filas[2].error, null);
    },
  ],
  [
    "la plantilla de columnas que se le muestra a la persona se reconoce de verdad",
    () => {
      for (const col of L.COLUMNAS_ARCHIVO) {
        for (const nombre of col.nombres) {
          const base = col.campo === "nombre" ? ["Precio"] : col.campo === "precio" ? ["Nombre"] : ["Nombre", "Precio"];
          const encabezado = col.campo === "nombre" || col.campo === "precio" ? [nombre, ...base] : [...base, nombre];
          const r = L.interpretarArchivo([encabezado, encabezado.map(() => "x")]);
          assert.equal(r.problema, null, `«${nombre}» (${col.campo}): ${r.problema}`);
          assert.notEqual(r.columnas[col.campo], undefined, `«${nombre}» no se reconoce como ${col.campo}`);
        }
      }
      assert.equal(L.COLUMNAS_ARCHIVO.filter((c) => c.obligatoria).length, 2);
    },
  ],
  [
    "avisos: un stock o un mínimo que no sirven y una vigencia ilegible avisan, pero la fila se carga",
    () => {
      const r = filasDe("Nombre;Precio;Stock;Mínimo;Vigencia\nA;10;-5;abc;ayer\nB;10;3;1;01/06/2026\n");
      const [a, b] = r.filas;
      assert.equal(a.error, null);
      assert.equal(a.avisos.length, 3);
      assert.match(a.avisos[0], /stock «-5» no sirve/);
      assert.match(a.avisos[1], /mínimo «abc» no sirve/);
      assert.match(a.avisos[2], /vigencia «ayer» no se entendió/);
      assert.equal(a.vigenciaIlegible, true);
      assert.deepEqual(b.avisos, []);
      const an = L.analizar(r.filas, [], opciones());
      assert.equal(an.crear.length, 2);
      assert.equal(an.conAvisos.length, 1);
      assert.equal(an.conAvisos[0].fila.fila.numero, 2);
      // Con el filtro de fecha, la ilegible dice que no se entendió (no que «falta»)
      const f = L.analizar(r.filas, [], opciones({ desde: "2026-01-01" }));
      assert.match(f.filtradas[0].motivo, /no se entendió/);
    },
  ],
  [
    "avisos: el mismo código de barras en dos productos nuevos avisa en las dos filas",
    () => {
      const an = analizarTexto("Nombre;Precio;Código de barras\nA;10;7790001\nB;10;7790001\nC;10;7790002\n");
      assert.equal(an.crear.length, 3);
      assert.equal(an.conAvisos.length, 2);
      assert.match(an.conAvisos[0].avisos[0], /también está en la fila 3/);
      assert.match(an.conAvisos[1].avisos[0], /también está en la fila 2/);
    },
  ],
  [
    "etiquetas en el análisis: nuevas vs existentes, y se ignoran si no se piden",
    () => {
      const texto = "Nombre;Precio;Etiquetas\nLeche;10;Lácteos|Oferta\nQueso;20;lacteos\nPan;5;\n";
      const catalogo = new Map([["lacteos", 7]]);
      // Sin pedirlas: nada
      assert.deepEqual(analizarTexto(texto, [], { etiquetasCatalogo: catalogo }).etiquetas, []);
      // Pedidas, sin crear las que faltan
      const a = analizarTexto(texto, [], { usarEtiquetas: true, etiquetasCatalogo: catalogo });
      assert.equal(a.etiquetas.length, 2);
      const lacteos = a.etiquetas.find((e) => e.clave === "lacteos");
      assert.deepEqual([lacteos.existe, lacteos.seAplica, lacteos.productos], [true, true, 2]);
      const oferta = a.etiquetas.find((e) => e.clave === "oferta");
      assert.deepEqual([oferta.existe, oferta.seAplica, oferta.productos], [false, false, 1]);
      // Creando las que faltan
      const b = analizarTexto(texto, [], { usarEtiquetas: true, etiquetasCatalogo: catalogo, crearEtiquetas: true });
      assert.equal(b.etiquetas.find((e) => e.clave === "oferta").seAplica, true);
    },
  ],
  [
    "etiquetas en productos que ya existían: se suman sin duplicar, y solo-etiquetar no cuenta como «no cargado»",
    () => {
      const texto =
        "Nombre;Precio;Etiquetas\nLeche;10;Lácteos\nQueso;20;Lácteos\nPan;5;Lácteos\nYogur;7;Oferta\n";
      const existentes = [
        { id: 1, nombre: "Leche", precio: 10, etiquetas: [7] }, // ya la tiene
        { id: 2, nombre: "Queso", precio: 20, etiquetas: [] }, // le falta
        { id: 3, nombre: "Pan", precio: 4, etiquetas: [] }, // le falta y cambia el precio
      ];
      const base = { usarEtiquetas: true, etiquetasCatalogo: new Map([["lacteos", 7]]), crearEtiquetas: false };
      // Sin pedir etiquetar los existentes: los tres «existen» y no se tocan
      const a = analizarTexto(texto, existentes, { ...base, actualizarPrecios: true });
      assert.equal(a.etiquetar.length, 0);
      assert.equal(a.noCargadas.length, 2); // Leche y Queso existen sin cambios
      // Pidiéndolo
      const b = analizarTexto(texto, existentes, { ...base, actualizarPrecios: true, etiquetarExistentes: true });
      assert.deepEqual(b.etiquetar.map((f) => f.fila.nombre), ["Pan", "Queso"]);
      assert.deepEqual(b.soloEtiquetar.map((f) => f.fila.nombre), ["Queso"]);
      assert.equal(b.actualizar.length, 1); // Pan: precio
      // Leche ya tenía la etiqueta: sigue «no cargada»; Queso (solo etiquetar) ya no lo es
      assert.deepEqual(b.noCargadas.map((f) => f.fila.nombre), ["Leche"]);
      // Yogur es nuevo con una etiqueta que no existe y no se crea: se carga, sin etiqueta
      assert.equal(b.crear.length, 1);
      assert.equal(b.etiquetas.find((e) => e.clave === "oferta").seAplica, false);
    },
  ],
  [
    "motivos: se agrupan sin el número de fila ni las fechas",
    () => {
      const g = L.agruparMotivos([
        { motivo: "Repetido en el archivo: se queda la fila 4" },
        { motivo: "Repetido en el archivo: se queda la fila 9" },
        { motivo: "Precio de 01/01/2024, anterior al 01/01/2026" },
        { motivo: "Precio de 02/03/2024, anterior al 01/01/2026" },
        { motivo: "Precio de 02/03/2023, anterior al 01/01/2026" },
        { motivo: "El precio es 0" },
      ]);
      assert.deepEqual(g[0], { motivo: "Precio con fecha anterior a la elegida", filas: 3 });
      assert.deepEqual(g[1], { motivo: "Repetido en el archivo (se usa la otra fila)", filas: 2 });
      assert.deepEqual(g[2], { motivo: "El precio es 0", filas: 1 });
    },
  ],
);

let fallos = 0;
for (const [nombre, fn] of casos) {
  try {
    await fn();
    console.log("ok  ", nombre);
  } catch (e) {
    fallos++;
    console.error("FALLA", nombre, "\n   ", e.message);
  }
}
if (fallos) process.exit(1);
console.log(`\n${casos.length} casos en verde`);
