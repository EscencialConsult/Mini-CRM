// Prueba la lógica pura de Objetivos por vendedor (sin red ni base de datos):
//   node scripts/probar-objetivos.mjs
// El cálculo real lo hace public.objetivos_avance (probado en supabase/tests/aislamiento_cuentas.sql);
// acá se prueba lo que replica la pantalla: el período, la barra, la meta y el agrupado.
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
