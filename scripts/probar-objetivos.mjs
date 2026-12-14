// Prueba la lógica pura de Objetivos por vendedor (sin red ni base de datos):
//   node scripts/probar-objetivos.mjs
// El cálculo real lo hacen las RPC objetivos_avance / puntaje / historial (probadas en
// supabase/tests/aislamiento_cuentas.sql); acá se prueba lo que replica la pantalla: el período, la barra,
// la meta, el agrupado y las reglas del puntaje. Los casos de junio de 2026 usan los MISMOS datos que el
// bloque de puntaje de la prueba SQL y tienen que dar los mismos números.
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const O = await import(
  pathToFileURL(
    join(raiz, "src", "components", "crm", "domain", "objetivos.ts"),
  ).href
);

const fila = (extra) => ({
  objetivo_id: 1,
  usuario_id: "u1",
  vendedor: "Ana",
  tipo: "ventas_cantidad",
  periodo: "diario",
  meta: 2,
  desde: "2026-12-04",
  hasta: "2026-12-04",
  logrado: 1,
  porcentaje: 50,
  cumplido: false,
  ...extra,
});

const version = (extra) => ({
  id: 1,
  tipo: "ventas_cantidad",
  periodo: "semanal",
  meta: 1,
  peso: 1,
  dias: [1, 2, 3, 4, 5, 6],
  vigente_desde: "2026-06-15",
  vigente_hasta: "2026-06-21",
  activo: true,
  ...extra,
});

// Datos de junio de 2026 (lunes 1), iguales a los de la prueba SQL.
// Ventas por día: [cantidad de ventas, unidades por venta]; cada unidad vale $ 50
const ventas = {
  p1: {
    "2026-06-15": [2, 1],
    "2026-06-16": [1, 1],
    "2026-06-18": [4, 1],
    "2026-06-19": [2, 1],
    "2026-06-20": [5, 1],
  },
  p2: { "2026-06-17": [8, 1] },
  p3: {
    "2026-06-02": [1, 2],
    "2026-06-09": [1, 1],
    "2026-06-23": [1, 4],
    "2026-06-30": [1, 2],
  },
};
const medir = (usuario) => (tipo, desde, hasta) => {
  if (tipo === "clientes_contactados" || tipo === "tareas_completadas") {
    const hecho =
      usuario === "p2" && desde <= "2026-06-17" && hasta >= "2026-06-17";
    return hecho ? (tipo === "clientes_contactados" ? 3 : 1) : 0;
  }
  return Object.entries(ventas[usuario])
    .filter(([dia]) => dia >= desde && dia <= hasta)
    .reduce(
      (suma, [, [n, unidades]]) =>
        suma + (tipo === "ventas_monto" ? n * unidades * 50 : n),
      0,
    );
};
const lunesAViernes = [1, 2, 3, 4, 5];
const metas = {
  p1: [
    version({
      id: 1,
      periodo: "diario",
      meta: 2,
      dias: lunesAViernes,
      vigente_hasta: "2026-06-17",
    }),
    version({
      id: 2,
      periodo: "diario",
      meta: 4,
      peso: 3,
      dias: lunesAViernes,
      vigente_desde: "2026-06-18",
    }),
    version({ id: 3, meta: 10, vigente_hasta: "2026-06-16" }),
    version({ id: 4, meta: 20, vigente_desde: "2026-06-18" }),
  ],
  p2: [
    version({ id: 5, meta: 10, peso: 3 }),
    version({ id: 6, tipo: "clientes_contactados", meta: 2, peso: 2 }),
    version({ id: 7, tipo: "tareas_completadas", meta: 1 }),
  ],
  p3: [
    version({
      id: 8,
      tipo: "ventas_monto",
      meta: 100,
      vigente_desde: "2026-06-01",
      vigente_hasta: "2026-06-30",
    }),
    version({
      id: 9,
      periodo: "mensual",
      meta: 5,
      vigente_desde: "2026-06-01",
      vigente_hasta: "2026-06-30",
    }),
  ],
};
const puntaje = (usuario, vista, fecha, hoy = "2026-12-07") =>
  O.puntajeDelPeriodo(vista, fecha, hoy, metas[usuario], medir(usuario));

const casos = [
  [
    "periodoDe diario: el mismo día",
    () => {
      assert.deepEqual(O.periodoDe("diario", "2026-12-04"), {
        desde: "2026-12-04",
        hasta: "2026-12-04",
      });
    },
  ],
  [
    "periodoDe semanal: de lunes a domingo (como date_trunc('week'))",
    () => {
      // 2026-12-04 es viernes
      assert.deepEqual(O.periodoDe("semanal", "2026-12-04"), {
        desde: "2026-11-30",
        hasta: "2026-12-06",
      });
      // Domingo: pertenece a la semana que empezó el lunes anterior
      assert.deepEqual(O.periodoDe("semanal", "2026-12-06"), {
        desde: "2026-11-30",
        hasta: "2026-12-06",
      });
      // Lunes: empieza la semana
      assert.deepEqual(O.periodoDe("semanal", "2026-12-07"), {
        desde: "2026-12-07",
        hasta: "2026-12-13",
      });
      // Semana que cruza el año
      assert.deepEqual(O.periodoDe("semanal", "2027-01-01"), {
        desde: "2026-12-28",
        hasta: "2027-01-03",
      });
    },
  ],
  [
    "periodoDe mensual: del primero al último día (bisiesto incluido)",
    () => {
      assert.deepEqual(O.periodoDe("mensual", "2026-12-04"), {
        desde: "2026-12-01",
        hasta: "2026-12-31",
      });
      assert.deepEqual(O.periodoDe("mensual", "2028-02-10"), {
        desde: "2028-02-01",
        hasta: "2028-02-29",
      });
      assert.deepEqual(O.periodoDe("mensual", "2027-02-28"), {
        desde: "2027-02-01",
        hasta: "2027-02-28",
      });
    },
  ],
  [
    "vigenteEn: activo y con una vigencia que toca el período",
    () => {
      const rango = { desde: "2026-12-01", hasta: "2026-12-31" };
      const base = {
        activo: true,
        vigente_desde: "2026-12-15",
        vigente_hasta: null,
      };
      assert.equal(O.vigenteEn(base, rango), true);
      assert.equal(O.vigenteEn({ ...base, activo: false }, rango), false);
      assert.equal(
        O.vigenteEn({ ...base, vigente_desde: "2027-01-01" }, rango),
        false,
      );
      assert.equal(
        O.vigenteEn(
          { ...base, vigente_desde: "2026-10-01", vigente_hasta: "2026-11-30" },
          rango,
        ),
        false,
      );
      assert.equal(
        O.vigenteEn(
          { ...base, vigente_desde: "2026-10-01", vigente_hasta: "2026-12-01" },
          rango,
        ),
        true,
      );
    },
  ],
  [
    "fraccionBarra: entre 0 y 1; pasarse llena la barra; meta 0 no divide",
    () => {
      assert.equal(O.fraccionBarra(1, 2), 0.5);
      assert.equal(O.fraccionBarra(5, 2), 1);
      assert.equal(O.fraccionBarra(0, 2), 0);
      assert.equal(O.fraccionBarra(3, 0), 0);
      assert.equal(O.fraccionBarra(-1, 2), 0);
    },
  ],
  [
    "faltante: lo que falta, nunca negativo",
    () => {
      assert.equal(O.faltante(1, 3), 2);
      assert.equal(O.faltante(5, 3), 0);
    },
  ],
  [
    "errorMeta: obligatoria, mayor que cero, entera para cantidades",
    () => {
      assert.equal(O.errorMeta("ventas_cantidad", ""), "Indicá la meta");
      assert.equal(O.errorMeta("ventas_cantidad", null), "Indicá la meta");
      assert.match(O.errorMeta("ventas_cantidad", 0), /mayor que cero/);
      assert.match(O.errorMeta("ventas_monto", -5), /mayor que cero/);
      assert.match(O.errorMeta("ventas_monto", Number.NaN), /mayor que cero/);
      assert.match(O.errorMeta("tareas_completadas", 1.5), /entero/);
      assert.equal(O.errorMeta("ventas_monto", 1500.5), undefined);
      assert.equal(O.errorMeta("clientes_contactados", 10), undefined);
      assert.match(O.errorMeta("ventas_monto", 1e13), /demasiado grande/);
    },
  ],
  [
    "esMonto: solo ventas_monto es en pesos",
    () => {
      assert.equal(O.esMonto("ventas_monto"), true);
      for (const tipo of [
        "ventas_cantidad",
        "clientes_contactados",
        "tareas_completadas",
      ]) {
        assert.equal(O.esMonto(tipo), false);
      }
    },
  ],
  [
    "los tipos y períodos coinciden con los CHECK de la migración",
    () => {
      assert.deepEqual(
        O.TIPOS_OBJETIVO.map((t) => t.id),
        [
          "ventas_cantidad",
          "ventas_monto",
          "clientes_contactados",
          "tareas_completadas",
          // 20261214110000_objetivos_pedidos.sql
          "pedidos_entregados",
          "pedidos_en_horario",
        ],
      );
      assert.deepEqual(
        O.PERIODOS_OBJETIVO.map((p) => p.id),
        ["diario", "semanal", "mensual"],
      );
    },
  ],
  [
    "periodoDe con vigencia: recorta al inicio y al fin del objetivo (como objetivos_avance)",
    () => {
      // Semana del lunes 8 al domingo 14 de junio de 2026; el objetivo empieza el miércoles 10
      assert.deepEqual(
        O.periodoDe("semanal", "2026-06-12", {
          vigente_desde: "2026-06-10",
          vigente_hasta: null,
        }),
        { desde: "2026-06-10", hasta: "2026-06-14" },
      );
      // Y termina el jueves 11
      assert.deepEqual(
        O.periodoDe("semanal", "2026-06-12", {
          vigente_desde: "2026-06-10",
          vigente_hasta: "2026-06-11",
        }),
        { desde: "2026-06-10", hasta: "2026-06-11" },
      );
      // Una vigencia que abarca el período no lo cambia
      assert.deepEqual(
        O.periodoDe("mensual", "2026-12-04", {
          vigente_desde: "2026-01-01",
          vigente_hasta: "2027-12-31",
        }),
        { desde: "2026-12-01", hasta: "2026-12-31" },
      );
    },
  ],
  [
    "periodoRecortado: solo si el renglón no cubre su período completo",
    () => {
      assert.equal(
        O.periodoRecortado({
          periodo: "semanal",
          desde: "2026-06-08",
          hasta: "2026-06-14",
        }),
        false,
      );
      assert.equal(
        O.periodoRecortado({
          periodo: "semanal",
          desde: "2026-06-10",
          hasta: "2026-06-14",
        }),
        true,
      );
      assert.equal(
        O.periodoRecortado({
          periodo: "mensual",
          desde: "2026-12-01",
          hasta: "2026-12-20",
        }),
        true,
      );
      assert.equal(
        O.periodoRecortado({
          periodo: "diario",
          desde: "2026-12-04",
          hasta: "2026-12-04",
        }),
        false,
      );
    },
  ],
  [
    "opcionesVendedor: al editar, el dueño dado de baja aparece marcado (inactivo)",
    () => {
      const activas = [{ id: "a", name: "Ana" }];
      const todas = [
        { id: "a", name: "Ana" },
        { id: "b", name: "Beto (inactivo)" },
      ];
      assert.deepEqual(O.opcionesVendedor(activas, todas, undefined), activas);
      assert.deepEqual(O.opcionesVendedor(activas, todas, "a"), activas);
      assert.deepEqual(O.opcionesVendedor(activas, todas, "b"), [
        { id: "a", name: "Ana" },
        { id: "b", name: "Beto (inactivo)" },
      ]);
      // Un id que ya no existe no inventa una opción
      assert.deepEqual(O.opcionesVendedor(activas, todas, "z"), activas);
    },
  ],
  [
    "las ayudas dicen qué cuenta de verdad (bot de WhatsApp y clientes contactados)",
    () => {
      const ayuda = (id) => O.TIPOS_OBJETIVO.find((t) => t.id === id).ayuda;
      for (const id of ["ventas_cantidad", "ventas_monto"]) {
        assert.match(ayuda(id), /WhatsApp quedan a nombre del bot y no suman/);
        assert.match(ayuda(id), /marcó como entregados/);
      }
      assert.equal(
        ayuda("clientes_contactados"),
        "Cada cliente distinto al que le registró una llamada, reunión o nota en el período.",
      );
    },
  ],
  [
    "agruparPorVendedor: conserva el orden y cuenta los cumplidos",
    () => {
      const grupos = O.agruparPorVendedor([
        fila({
          objetivo_id: 1,
          usuario_id: "a",
          vendedor: "Ana",
          cumplido: true,
        }),
        fila({
          objetivo_id: 2,
          usuario_id: "a",
          vendedor: "Ana",
          cumplido: false,
        }),
        fila({
          objetivo_id: 3,
          usuario_id: "b",
          vendedor: "Beto",
          cumplido: true,
        }),
      ]);
      assert.deepEqual(
        grupos.map((g) => [g.vendedor, g.filas.length, g.cumplidos]),
        [
          ["Ana", 2, 1],
          ["Beto", 1, 1],
        ],
      );
      assert.deepEqual(O.agruparPorVendedor([]), []);
    },
  ],
  [
    "calcularPuntaje: el ejemplo del plan da 90; hacia abajo; 100 solo si cumplió todas",
    () => {
      const ejemplo = [
        { avance: O.avanceMeta(8, 10), peso: 3 },
        { avance: O.avanceMeta(22, 20), peso: 2 },
        { avance: O.avanceMeta(5, 5), peso: 1 },
      ];
      assert.equal(O.calcularPuntaje(ejemplo), 90);
      assert.equal(
        O.calcularPuntaje([
          { avance: 100, peso: 5 },
          { avance: 99.9, peso: 1 },
        ]),
        99,
      );
      assert.equal(O.calcularPuntaje([{ avance: 100, peso: 2 }]), 100);
      assert.equal(O.calcularPuntaje([]), null);
      // Decimales cortados: (66,67 + 100 + 100) / 3 = 88,89
      assert.equal(
        O.calcularPuntaje(
          [O.avanceMeta(2, 3), 100, 100].map((avance) => ({ avance, peso: 1 })),
        ),
        88,
      );
    },
  ],
  [
    "estadoPuntaje: Cumplió (100), Casi (80 a 99), No cumplió (menos de 80)",
    () => {
      assert.deepEqual(
        [100, 99, 80, 79, 0, null].map((p) =>
          O.nombreEstadoPuntaje(O.estadoPuntaje(p)),
        ),
        ["Cumplió", "Casi", "Casi", "No cumplió", "No cumplió", "Sin datos"],
      );
    },
  ],
  [
    "junio, dos versiones en el mismo rango: cada día contra la suya; en la semana manda la última",
    () => {
      const r = puntaje("p1", "semanal", "2026-06-17");
      assert.equal(r.puntaje, 62);
      assert.deepEqual([r.metas, r.cumplidas], [2, 0]);
      assert.deepEqual(r.detalle[0], {
        objetivo_id: 2,
        tipo: "ventas_cantidad",
        periodo: "diario",
        peso: 3,
        meta: 4,
        logrado: 9,
        avance: 60,
        cumplida: false,
        unidades: 5,
        unidades_cumplidas: 2,
      });
      assert.deepEqual(
        [r.detalle[1].meta, r.detalle[1].logrado, r.detalle[1].avance],
        [20, 14, 70],
      );
      assert.equal(puntaje("p1", "mensual", "2026-06-10").puntaje, 62);
      // El sábado 20 la diaria no cuenta
      assert.equal(puntaje("p1", "diario", "2026-06-20").puntaje, null);
      assert.equal(puntaje("p1", "diario", "2026-06-18").puntaje, 100);
    },
  ],
  [
    "junio, el ejemplo del plan con datos: 90",
    () => {
      assert.equal(puntaje("p2", "semanal", "2026-06-17").puntaje, 90);
      assert.equal(puntaje("p2", "mensual", "2026-06-10").puntaje, 90);
    },
  ],
  [
    "junio, la semanal en el mes: las semanas que terminan en ese mes",
    () => {
      const junio = puntaje("p3", "mensual", "2026-06-10");
      assert.equal(junio.puntaje, 71);
      assert.deepEqual(
        [
          junio.detalle[0].unidades,
          junio.detalle[0].avance,
          junio.detalle[0].logrado,
        ],
        [4, 62.5, 350],
      );
      assert.equal(junio.detalle[1].avance, 80);
      // La semana del 29 de junio termina en julio
      assert.equal(puntaje("p3", "mensual", "2026-07-15").puntaje, 100);
    },
  ],
  [
    "en curso: hoy entra parcial en la vista Día y solo si se cumplió en la semana o el mes",
    () => {
      // Metas que arrancan hoy (miércoles 9 de diciembre de 2026)
      const hoy = "2026-12-09";
      const vigencia = { vigente_desde: hoy, vigente_hasta: null };
      const versiones = [
        version({
          ...vigencia,
          tipo: "tareas_completadas",
          periodo: "diario",
          meta: 2,
        }),
        version({ ...vigencia, id: 2, tipo: "clientes_contactados", meta: 5 }),
      ];
      const con = (tareas, vista, fecha = hoy) =>
        O.puntajeDelPeriodo(vista, fecha, hoy, versiones, (tipo, desde) =>
          tipo === "tareas_completadas" && desde === hoy ? tareas : 0,
        );
      assert.equal(con(1, "diario").puntaje, 50);
      // En la semana: la diaria de hoy sin cumplir no cuenta; la semanal entra parcial
      assert.deepEqual(
        [con(1, "semanal").puntaje, con(1, "semanal").metas],
        [0, 1],
      );
      // En el mes: tampoco la semana en curso sin cumplir
      assert.deepEqual(
        [con(1, "mensual").puntaje, con(1, "mensual").metas],
        [null, 0],
      );
      assert.equal(con(2, "diario").puntaje, 100);
      assert.equal(con(2, "semanal").puntaje, 50);
      assert.equal(con(2, "mensual").puntaje, 100);
      // Lo que todavía no empezó no cuenta
      assert.equal(con(2, "diario", "2026-12-10").puntaje, null);
    },
  ],
  [
    "moverPeriodo: para las flechas, devuelve el primer día",
    () => {
      assert.equal(O.moverPeriodo("diario", "2026-12-01", -1), "2026-11-30");
      assert.equal(O.moverPeriodo("semanal", "2026-12-09", -1), "2026-11-30");
      assert.equal(O.moverPeriodo("mensual", "2026-01-31", 1), "2026-02-01");
      assert.equal(O.moverPeriodo("mensual", "2026-01-15", -1), "2025-12-01");
    },
  ],
  [
    "tablaDePosiciones: de mayor a menor, empates comparten y sin datos al final",
    () => {
      const tabla = O.tablaDePosiciones([
        { vendedor: "Dana", puntaje: null },
        { vendedor: "Beto", puntaje: 90 },
        { vendedor: "Caro", puntaje: 70 },
        { vendedor: "Ana", puntaje: 90 },
      ]);
      assert.deepEqual(
        tabla.map((f) => [f.posicion, f.vendedor]),
        [
          [1, "Ana"],
          [1, "Beto"],
          [3, "Caro"],
          [null, "Dana"],
        ],
      );
    },
  ],
  [
    "armarHistorial: vendedores en filas, períodos en columnas",
    () => {
      const celda = (usuario_id, desde, valor) => ({
        usuario_id,
        vendedor: usuario_id.toUpperCase(),
        desde,
        hasta: desde,
        puntaje: valor,
        metas: 1,
        cumplidas: 0,
        provisional: false,
      });
      const h = O.armarHistorial([
        celda("a", "2026-06-01", 50),
        celda("a", "2026-07-01", null),
        celda("b", "2026-06-01", 100),
        celda("b", "2026-07-01", 80),
      ]);
      assert.deepEqual(
        h.periodos.map((p) => p.desde),
        ["2026-06-01", "2026-07-01"],
      );
      assert.deepEqual(
        h.vendedores.map((v) => [v.vendedor, v.celdas.map((c) => c.puntaje)]),
        [
          ["A", [50, null]],
          ["B", [100, 80]],
        ],
      );
    },
  ],
  [
    "textoDias y faltaMigracion",
    () => {
      assert.equal(O.textoDias(), "Lunes a sábado");
      assert.equal(O.textoDias([1, 2, 3, 4, 5]), "Lunes a viernes");
      assert.equal(O.textoDias([1, 2, 3, 4, 5, 6, 7]), "Todos los días");
      assert.equal(O.textoDias([5, 1, 3]), "Lun, mié, vie");
      assert.equal(O.faltaMigracion({ body: { code: "PGRST202" } }), true);
      assert.equal(O.faltaMigracion({ code: "42703" }), true);
      assert.equal(O.faltaMigracion({ body: { code: "42501" } }), false);
      assert.equal(O.faltaMigracion(null), false);
    },
  ],
];

let fallas = 0;
for (const [nombre, prueba] of casos) {
  try {
    prueba();
    console.log(`✓ ${nombre}`);
  } catch (error) {
    fallas += 1;
    console.error(`✗ ${nombre}\n  ${error.message}`);
  }
}
if (fallas) {
  console.error(`\n${fallas} de ${casos.length} pruebas fallaron`);
  process.exit(1);
}
console.log(`\n${casos.length} pruebas OK`);
