// Prueba de la respuesta automática por empresa y con horario. Corre con Node 24 (sin Deno):
//   node supabase/functions/kapso-webhook/respuesta.prueba.mjs
import assert from "node:assert/strict";
import { elegirRespuesta, estaAbierto, horaLocal, leerHora } from "./respuesta.ts";

const DEF = "TEXTO POR DEFECTO";
const casos = [];
const caso = (nombre, fn) => casos.push([nombre, fn]);

// Buenos Aires es UTC-3 todo el año. Lunes 2026-12-07 10:00 en Buenos Aires = 13:00 UTC.
const ba = (iso) => new Date(`${iso}-03:00`);
const tramos = [["08:00", "13:00"], ["16:00", "21:00"]];
const HOR = { lun: tramos, mar: tramos, mie: tramos, jue: tramos, vie: tramos, sab: [["09:00", "13:00"]] }; // dom ausente = cerrado
const fila = (extra = {}) => ({
  cuenta_id: 1, activo: true, bienvenida: "Hola, estamos abiertos", fuera_de_horario: "Estamos cerrados",
  usa_horario: true, horarios: HOR, zona_horaria: "America/Argentina/Buenos_Aires", ...extra,
});
const r = (f, fecha) => elegirRespuesta(f, fecha, DEF);

caso("leerHora: formatos válidos e inválidos", () => {
  assert.equal(leerHora("00:00"), 0);
  assert.equal(leerHora("8:30"), 510);
  assert.equal(leerHora(" 23:59 "), 1439);
  assert.equal(leerHora("24:00"), 1440);
  for (const mal of ["24:01", "25:00", "12:60", "12", "12:5", "", "ab:cd", null, 12, undefined, {}, "-1:00", "12:00:00"]) {
    assert.equal(leerHora(mal), null, String(mal));
  }
});

caso("horaLocal: día y minutos en la zona (Buenos Aires, Kolkata, Kiritimati, St. John's)", () => {
  const t = new Date("2026-12-07T13:00:00Z"); // lunes
  assert.deepEqual(horaLocal(t, "America/Argentina/Buenos_Aires"), { dia: 1, minutos: 10 * 60 });
  assert.deepEqual(horaLocal(t, "UTC"), { dia: 1, minutos: 13 * 60 });
  assert.deepEqual(horaLocal(t, "Asia/Kolkata"), { dia: 1, minutos: 18 * 60 + 30 }); // +5:30
  assert.deepEqual(horaLocal(t, "Pacific/Kiritimati"), { dia: 2, minutos: 3 * 60 }); // +14: ya es martes
  assert.deepEqual(horaLocal(t, "America/St_Johns"), { dia: 1, minutos: 9 * 60 + 30 }); // -3:30
  assert.deepEqual(horaLocal(t, "Pacific/Pago_Pago"), { dia: 1, minutos: 2 * 60 }); // -11
});

caso("horaLocal: zona inexistente o fecha inválida → null, sin lanzar", () => {
  const t = new Date("2026-12-07T13:00:00Z");
  for (const zona of ["Mars/Olympus", "", "  ", "buenos aires", "UTC+3x", "../../etc"]) assert.equal(horaLocal(t, zona), null, zona);
  assert.equal(horaLocal(new Date("nada"), "UTC"), null);
});

caso("medianoche: 00:00 es el día que empieza (no 24:00 del anterior)", () => {
  // Domingo 2026-12-06 23:59 y lunes 2026-12-07 00:00 en Buenos Aires
  assert.deepEqual(horaLocal(ba("2026-12-06T23:59:00"), "America/Argentina/Buenos_Aires"), { dia: 0, minutos: 1439 });
  assert.deepEqual(horaLocal(ba("2026-12-07T00:00:00"), "America/Argentina/Buenos_Aires"), { dia: 1, minutos: 0 });
});

caso("tramos partidos: mañana y tarde abiertas, el mediodía cerrado; inicio incluido, fin excluido", () => {
  const abierto = (iso) => r(fila(), ba(iso)).motivo;
  assert.equal(abierto("2026-12-07T07:59:00"), "fuera");
  assert.equal(abierto("2026-12-07T08:00:00"), "dentro");
  assert.equal(abierto("2026-12-07T12:59:00"), "dentro");
  assert.equal(abierto("2026-12-07T13:00:00"), "fuera");
  assert.equal(abierto("2026-12-07T15:59:00"), "fuera");
  assert.equal(abierto("2026-12-07T16:00:00"), "dentro");
  assert.equal(abierto("2026-12-07T20:59:00"), "dentro");
  assert.equal(abierto("2026-12-07T21:00:00"), "fuera");
});

caso("días de la semana: sábado con otro horario y domingo cerrado (clave ausente)", () => {
  const m = (iso) => r(fila(), ba(iso)).motivo;
  assert.equal(m("2026-12-12T10:00:00"), "dentro"); // sábado 10:00
  assert.equal(m("2026-12-12T14:00:00"), "fuera"); // sábado 14:00
  assert.equal(m("2026-12-12T17:00:00"), "fuera"); // sábado 17:00 (el sábado no tiene tarde)
  assert.equal(m("2026-12-13T10:00:00"), "fuera"); // domingo: cerrado
  for (const [dia, iso] of [["lun", "07"], ["mar", "08"], ["mie", "09"], ["jue", "10"], ["vie", "11"]]) {
    assert.equal(m(`2026-12-${iso}T10:00:00`), "dentro", dia);
  }
});

caso("arreglo vacío = cerrado ese día", () => {
  const f = fila({ horarios: { ...HOR, mar: [] } });
  assert.equal(r(f, ba("2026-12-08T10:00:00")).motivo, "fuera");
  assert.equal(r(f, ba("2026-12-07T10:00:00")).motivo, "dentro");
});

caso("tramo que cruza la medianoche: 22:00–02:00 vale hasta la madrugada del día siguiente", () => {
  const f = fila({ horarios: { vie: [["22:00", "02:00"]] } });
  assert.equal(r(f, ba("2026-12-11T21:59:00")).motivo, "fuera"); // viernes 21:59
  assert.equal(r(f, ba("2026-12-11T22:00:00")).motivo, "dentro"); // viernes 22:00
  assert.equal(r(f, ba("2026-12-11T23:59:00")).motivo, "dentro");
  assert.equal(r(f, ba("2026-12-12T00:00:00")).motivo, "dentro"); // sábado 00:00 viene del viernes
  assert.equal(r(f, ba("2026-12-12T01:59:00")).motivo, "dentro");
  assert.equal(r(f, ba("2026-12-12T02:00:00")).motivo, "fuera");
  assert.equal(r(f, ba("2026-12-11T01:00:00")).motivo, "fuera"); // el viernes de madrugada NO (el jueves no abrió)
});

caso("el domingo a la madrugada viene del sábado (la semana da la vuelta)", () => {
  const f = fila({ horarios: { sab: [["20:00", "03:00"]] } });
  assert.equal(r(f, ba("2026-12-13T01:00:00")).motivo, "dentro"); // domingo 01:00
  assert.equal(r(f, ba("2026-12-13T03:00:00")).motivo, "fuera");
  const g = fila({ horarios: { dom: [["20:00", "03:00"]] } });
  assert.equal(r(g, ba("2026-12-07T01:00:00")).motivo, "dentro"); // lunes 01:00 viene del domingo
});

caso("24:00 y 00:00–24:00: todo el día abierto", () => {
  const f = fila({ horarios: { lun: [["00:00", "24:00"]] } });
  assert.equal(r(f, ba("2026-12-07T00:00:00")).motivo, "dentro");
  assert.equal(r(f, ba("2026-12-07T23:59:00")).motivo, "dentro");
  assert.equal(r(f, ba("2026-12-08T00:00:00")).motivo, "fuera");
});

caso("tramo vacío (inicio = fin) no abre nada", () => {
  const f = fila({ horarios: { lun: [["10:00", "10:00"]] } });
  assert.equal(r(f, ba("2026-12-07T10:00:00")).motivo, "fuera");
});

caso("zona horaria rara: la empresa en otra zona usa SU hora local", () => {
  // 13:00 UTC del lunes: 18:30 en Kolkata (abierto de 16 a 21), 10:00 en Buenos Aires
  const t = new Date("2026-12-07T13:00:00Z");
  assert.equal(r(fila({ zona_horaria: "Asia/Kolkata" }), t).motivo, "dentro");
  assert.equal(r(fila({ zona_horaria: "Pacific/Kiritimati" }), t).motivo, "fuera"); // martes 03:00
  // Cambio de horario de verano: Nueva York en enero (UTC-5) y julio (UTC-4)
  const ny = fila({ zona_horaria: "America/New_York", horarios: { mie: [["08:00", "09:00"]], mar: [["08:00", "09:00"]] } });
  assert.equal(r(ny, new Date("2026-01-14T13:30:00Z")).motivo, "dentro"); // mié 08:30 EST
  assert.equal(r(ny, new Date("2026-07-15T12:30:00Z")).motivo, "dentro"); // mié 08:30 EDT
  assert.equal(r(ny, new Date("2026-07-15T13:30:00Z")).motivo, "fuera"); // mié 09:30 EDT
  // Sin zona o vacía: Buenos Aires
  assert.equal(r(fila({ zona_horaria: null }), ba("2026-12-07T10:00:00")).motivo, "dentro");
  assert.equal(r(fila({ zona_horaria: "  " }), ba("2026-12-07T10:00:00")).motivo, "dentro");
});

caso("textos: bienvenida dentro, fuera_de_horario fuera; vacíos caen al otro y al por defecto", () => {
  assert.deepEqual(r(fila(), ba("2026-12-07T10:00:00")), { responder: true, texto: "Hola, estamos abiertos", motivo: "dentro" });
  assert.deepEqual(r(fila(), ba("2026-12-07T14:00:00")), { responder: true, texto: "Estamos cerrados", motivo: "fuera" });
  // fuera_de_horario vacío → la bienvenida
  assert.equal(r(fila({ fuera_de_horario: "  " }), ba("2026-12-07T14:00:00")).texto, "Hola, estamos abiertos");
  assert.equal(r(fila({ fuera_de_horario: null }), ba("2026-12-07T14:00:00")).texto, "Hola, estamos abiertos");
  // bienvenida vacía → el por defecto (y fuera sin texto propio también)
  assert.equal(r(fila({ bienvenida: "" }), ba("2026-12-07T10:00:00")).texto, DEF);
  assert.equal(r(fila({ bienvenida: null, fuera_de_horario: "" }), ba("2026-12-07T14:00:00")).texto, DEF);
  assert.equal(r(fila({ bienvenida: "", fuera_de_horario: "Cerrado" }), ba("2026-12-07T14:00:00")).texto, "Cerrado");
  // se recorta y se limita a 4096
  assert.equal(r(fila({ bienvenida: "  Hola  " }), ba("2026-12-07T10:00:00")).texto, "Hola");
  assert.equal(r(fila({ bienvenida: "x".repeat(5000) }), ba("2026-12-07T10:00:00")).texto.length, 4096);
});

caso("sin horario (usa_horario = false): siempre la bienvenida, sin mirar horarios corruptos", () => {
  const f = fila({ usa_horario: false, horarios: "basura" });
  assert.deepEqual(r(f, ba("2026-12-13T03:00:00")), { responder: true, texto: "Hola, estamos abiertos", motivo: "sin_horario" });
  assert.equal(r(fila({ usa_horario: false, bienvenida: "" }), new Date()).texto, DEF);
});

caso("activo = false: no se contesta (sea cual sea el resto)", () => {
  assert.deepEqual(r(fila({ activo: false }), ba("2026-12-07T10:00:00")), { responder: false, texto: "", motivo: "apagada" });
  assert.equal(r({ activo: false, horarios: 5 }, new Date()).responder, false);
});

caso("sin fila (null, undefined): comportamiento de siempre", () => {
  for (const sinFila of [null, undefined]) {
    assert.deepEqual(r(sinFila, new Date()), { responder: true, texto: DEF, motivo: "sin_fila" });
  }
});

caso("fila corrupta: comportamiento por defecto, sin lanzar", () => {
  const ahora = ba("2026-12-07T10:00:00");
  const corruptas = [
    "texto", 5, [], true,
    fila({ activo: "si" }), fila({ activo: null }), fila({ activo: undefined }),
    fila({ usa_horario: "true" }), fila({ usa_horario: 1 }),
    fila({ zona_horaria: "Mars/Olympus" }), fila({ zona_horaria: 7 }),
    fila({ horarios: null }), fila({ horarios: "lun" }), fila({ horarios: [] }), fila({ horarios: 5 }),
    fila({ horarios: { lun: "08:00-13:00" } }),
    fila({ horarios: { lun: [["08:00"]] } }),
    fila({ horarios: { lun: [["08:00", "13:00", "x"]] } }),
    fila({ horarios: { lun: [["8h", "13:00"]] } }),
    fila({ horarios: { lun: [["08:00", "25:00"]] } }),
    fila({ horarios: { lun: [[8, 13]] } }),
    fila({ horarios: { lun: [null] } }),
    // un día corrupto invalida todo aunque hoy esté bien
    fila({ horarios: { lun: [["08:00", "13:00"]], jue: "mal" } }),
  ];
  for (const c of corruptas) {
    const res = r(c, ahora);
    assert.deepEqual(res, { responder: true, texto: DEF, motivo: "fila_invalida" }, JSON.stringify(c)?.slice(0, 80));
  }
  assert.doesNotThrow(() => r(fila(), new Date("nada")));
  assert.equal(r(fila(), new Date("nada")).motivo, "fila_invalida");
});

caso("estaAbierto: horarios vacíos {} = cerrado siempre; claves raras se ignoran", () => {
  assert.equal(estaAbierto({}, 1, 600), false);
  assert.equal(estaAbierto({ lunes: [["08:00", "13:00"]] }, 1, 600), false);
  assert.equal(estaAbierto({ lun: [["08:00", "13:00"]], otra: "x" }, 1, 600), true);
  assert.equal(estaAbierto({ lun: null }, 1, 600), false);
});

let fallos = 0;
for (const [nombre, fn] of casos) {
  try {
    fn();
    console.log("ok  ", nombre);
  } catch (e) {
    fallos++;
    console.error("FALLA", nombre, "\n   ", e.message.split("\n").slice(0, 8).join("\n    "));
  }
}
if (fallos) process.exit(1);
console.log(`\n${casos.length} casos en verde`);
