// Prueba la lógica de la pantalla «WhatsApp» (respuesta automática y horario), sin red ni base de datos:
//   node scripts/probar-whatsapp-mensajes.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const L = await import(
  pathToFileURL(join(raiz, "src", "components", "crm", "whatsapp", "logica.ts"))
    .href
);

const semana = (tramos) =>
  Object.fromEntries(
    ["lun", "mar", "mie", "jue", "vie"].map((d) => [d, tramos]),
  );
// Lunes 1/12/2026 12:00 UTC = 09:00 en Buenos Aires (UTC-3)
const lunes9 = new Date(Date.UTC(2026, 11, 1, 12, 0, 0));
const base = {
  ...L.CONFIG_INICIAL,
  usa_horario: true,
  horarios: semana([
    ["08:00", "13:00"],
    ["16:00", "21:00"],
  ]),
};

const casos = [
  [
    "aMinutos entiende H:MM, HH:MM y 24:00; rechaza lo demás",
    () => {
      assert.equal(L.aMinutos("8:30"), 510);
      assert.equal(L.aMinutos("08:30"), 510);
      assert.equal(L.aMinutos("24:00"), 1440);
      assert.equal(L.aMinutos("25:00"), null);
      assert.equal(L.aMinutos("8"), null);
      assert.equal(L.aMinutos(""), null);
    },
  ],
  [
    "validarHorarios: apertura antes que cierre, sin pisarse, máximo 3 por día",
    () => {
      assert.equal(L.validarHorarios({}), null);
      assert.equal(
        L.validarHorarios(
          semana([
            ["08:00", "13:00"],
            ["16:00", "21:00"],
          ]),
        ),
        null,
      );
      assert.match(
        L.validarHorarios({ lun: [["13:00", "08:00"]] }),
        /Lunes: la apertura/,
      );
      assert.match(
        L.validarHorarios({
          mar: [
            ["08:00", "12:00"],
            ["11:00", "14:00"],
          ],
        }),
        /Martes: los horarios se pisan/,
      );
      assert.match(
        L.validarHorarios({ mie: [["", "10:00"]] }),
        /Miércoles: completá/,
      );
      assert.match(
        L.validarHorarios({
          jue: [
            ["01:00", "02:00"],
            ["03:00", "04:00"],
            ["05:00", "06:00"],
            ["07:00", "08:00"],
          ],
        }),
        /Jueves: como máximo 3/,
      );
    },
  ],
  [
    "estaAbierto usa la hora LOCAL de la zona (9:00 en Buenos Aires)",
    () => {
      assert.equal(
        L.estaAbierto(base.horarios, "America/Argentina/Buenos_Aires", lunes9),
        true,
      );
      // la misma hora UTC en Bolivia (UTC-4) son las 8:00: también abierto; en Tokio ya es de noche
      assert.equal(
        L.estaAbierto(base.horarios, "America/La_Paz", lunes9),
        true,
      );
      assert.equal(L.estaAbierto(base.horarios, "Asia/Tokyo", lunes9), false);
    },
  ],
  [
    "el cierre no cuenta como abierto y entre tramos está cerrado",
    () => {
      const a13 = new Date(Date.UTC(2026, 11, 1, 16, 0, 0)); // 13:00 en Buenos Aires
      const a14 = new Date(Date.UTC(2026, 11, 1, 17, 0, 0)); // 14:00
      const a16 = new Date(Date.UTC(2026, 11, 1, 19, 0, 0)); // 16:00
      assert.equal(
        L.estaAbierto(base.horarios, "America/Argentina/Buenos_Aires", a13),
        false,
      );
      assert.equal(
        L.estaAbierto(base.horarios, "America/Argentina/Buenos_Aires", a14),
        false,
      );
      assert.equal(
        L.estaAbierto(base.horarios, "America/Argentina/Buenos_Aires", a16),
        true,
      );
    },
  ],
  [
    "un día sin horarios está cerrado; una zona inexistente no rompe",
    () => {
      const domingo = new Date(Date.UTC(2026, 11, 6, 15, 0, 0));
      assert.equal(
        L.estaAbierto(base.horarios, "America/Argentina/Buenos_Aires", domingo),
        false,
      );
      assert.equal(L.estaAbierto(base.horarios, "No/Existe", lunes9), null);
    },
  ],
  [
    "mensajeDeEjemplo: bienvenida, fuera de horario y desactivada",
    () => {
      const abierto = {
        ...base,
        bienvenida: "Hola, abrimos hasta las 21",
        fuera_de_horario: "Ahora estamos cerrados",
      };
      assert.equal(
        L.mensajeDeEjemplo(abierto, lunes9).texto,
        "Hola, abrimos hasta las 21",
      );
      const noche = new Date(Date.UTC(2026, 11, 2, 2, 0, 0)); // martes 23:00 en Buenos Aires
      assert.equal(
        L.mensajeDeEjemplo(abierto, noche).texto,
        "Ahora estamos cerrados",
      );
      assert.equal(
        L.mensajeDeEjemplo({ ...abierto, fuera_de_horario: "" }, noche).texto,
        "Hola, abrimos hasta las 21",
      );
      assert.equal(
        L.mensajeDeEjemplo({ ...abierto, activo: false }, lunes9).enviaria,
        false,
      );
      assert.equal(
        L.mensajeDeEjemplo({ ...L.CONFIG_INICIAL }, lunes9).texto,
        L.BIENVENIDA_POR_DEFECTO,
      );
    },
  ],
  [
    "copiarADias copia los tramos a los días de semana sin tocar sábado y domingo",
    () => {
      const r = L.copiarADias(
        { lun: [["09:00", "18:00"]], sab: [["10:00", "12:00"]] },
        "lun",
      );
      assert.deepEqual(r.vie, [["09:00", "18:00"]]);
      assert.deepEqual(r.sab, [["10:00", "12:00"]]);
      r.mar[0][0] = "01:00"; // no comparte referencias
      assert.equal(r.lun[0][0], "09:00");
    },
  ],
  [
    "normalizarConfig tolera respuestas incompletas o corruptas",
    () => {
      const c = L.normalizarConfig(null);
      assert.equal(c.activo, true);
      assert.equal(c.zona_horaria, L.ZONA_POR_DEFECTO);
      const d = L.normalizarConfig({
        activo: false,
        usa_horario: true,
        horarios: { lun: [["08:00", "12:00"], "x", [1, 2]] },
        zona_horaria: "",
      });
      assert.equal(d.activo, false);
      assert.deepEqual(d.horarios.lun, [["08:00", "12:00"]]);
      assert.deepEqual(d.horarios.mar, []);
      assert.equal(d.zona_horaria, L.ZONA_POR_DEFECTO);
    },
  ],
  [
    "aPedido recorta textos y deja los días cerrados como arreglo vacío",
    () => {
      const p = L.aPedido({
        ...L.CONFIG_INICIAL,
        usa_horario: true,
        bienvenida: "  Hola  ",
        horarios: { lun: [[" 08:00", "12:00 "]] },
      });
      assert.equal(p.bienvenida, "Hola");
      assert.deepEqual(p.horarios.lun, [["08:00", "12:00"]]);
      assert.deepEqual(p.horarios.dom, []);
      assert.equal(Object.keys(p.horarios).length, 7);
      // Sin horario de atención no se manda nada de horarios (aunque haya algo a medio llenar)
      const q = L.aPedido({
        ...L.CONFIG_INICIAL,
        usa_horario: false,
        horarios: { lun: [["", "12:00"]] },
      });
      assert.equal("horarios" in q, false);
      assert.equal("zona_horaria" in q, false);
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
