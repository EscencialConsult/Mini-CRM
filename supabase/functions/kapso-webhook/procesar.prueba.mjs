// Prueba de la orquestación del webhook (registro antes de responder, reintentos de Kapso, ventanas de envío).
// Corre con Node 24 (sin Deno):
//   node supabase/functions/kapso-webhook/procesar.prueba.mjs
import assert from "node:assert/strict";
import { codigoDeError, contestar, registrarEntrega } from "./procesar.ts";

const casos = [];
const caso = (nombre, fn) => casos.push([nombre, fn]);

const msg = (wamid, extra = {}) => ({
  wamid, telefono: "5491122334455", nombre: "Ana", texto: "Hola", fecha: "2026-12-02T12:00:00Z",
  phoneNumberId: "111", tipo: "text", bsuid: "", ...extra,
});

/** Base falsa: guarda wamids por cuenta (como el índice único), claves de kapso_entregas y bajas. */
const base = () => {
  const b = {
    wamids: new Set(), claves: new Map(), bajas: new Set(), llamadas: [], enviados: [],
    caida: false, fallaRegistroDe: new Set(), fallaBaja: false, reloj: 0, avisos: [],
  };
  b.reg = {
    entregaYaProcesada: async (c) => !b.caida && b.claves.has(c),
    anotarEntrega: async (c) => { if (!b.caida) b.claves.set(c, b.reloj); },
    cuentaDelNumero: async (n) => (b.caida ? "error" : n === "111" ? 7 : null),
    registrarMensaje: async (cuenta, m) => {
      b.llamadas.push(m.wamid);
      if (b.caida || b.fallaRegistroDe.has(m.wamid)) return "error";
      const k = `${cuenta}:${m.wamid}`;
      if (b.wamids.has(k)) return "duplicado";
      b.wamids.add(k);
      return "nuevo";
    },
    marcarBaja: async (cuenta, tel) => {
      if (b.caida || b.fallaBaja) return false;
      b.bajas.add(`${cuenta}:${tel}`);
      return true;
    },
    ahora: () => b.reloj,
    aviso: (e) => b.avisos.push(e),
  };
  b.resp = {
    reservarVentana: async (c) => {
      const t = b.claves.get(c);
      if (t !== undefined && b.reloj - t < 30 * 60 * 1000) return false;
      b.claves.set(c, b.reloj);
      return true;
    },
    soltar: async (cs) => cs.forEach((c) => b.claves.delete(c)),
    configuracion: async () => null,
    enviar: async (_n, tel, texto) => { b.enviados.push({ tel, texto }); return true; },
    aviso: (e) => b.avisos.push(e),
  };
  return b;
};
const OPC = { textoPorDefecto: "BIENVENIDA", mensajeBaja: "BAJA OK", ahora: new Date("2026-12-02T15:00:00Z") };
const LIMITE = 5000;

caso("un mensaje nuevo se guarda, se responde 200 y recibe la bienvenida", async () => {
  const b = base();
  const r = await registrarEntrega([msg("w1")], "k1", LIMITE, b.reg);
  assert.equal(r.status, 200);
  assert.equal(r.conversaciones.length, 1);
  assert.ok(b.claves.has("entrega:k1"));
  await contestar(r, b.resp, OPC);
  assert.deepEqual(b.enviados.map((e) => e.texto), ["BIENVENIDA"]);
});

caso("base caída: 500, nada queda anotado y el reintento entra y guarda", async () => {
  const b = base();
  b.caida = true;
  const r1 = await registrarEntrega([msg("w1")], "k1", LIMITE, b.reg);
  assert.equal(r1.status, 500);
  assert.equal(b.claves.size, 0, "una entrega fallida no deja la clave tomada");
  b.caida = false;
  const r2 = await registrarEntrega([msg("w1")], "k1", LIMITE, b.reg);
  assert.equal(r2.status, 200);
  assert.equal(r2.conversaciones.length, 1);
  assert.ok(b.wamids.has("7:w1"));
});

caso("reintento tras un lote a medias: no duplica lo guardado ni lo vuelve a contestar", async () => {
  const b = base();
  b.fallaRegistroDe.add("w2");
  const r1 = await registrarEntrega([msg("w1"), msg("w2", { telefono: "5491100000000" })], "k1", LIMITE, b.reg);
  assert.equal(r1.status, 500);
  assert.equal(r1.conversaciones.length, 1, "lo que sí se guardó se contesta igual");
  assert.ok(!b.claves.has("entrega:k1"));
  await contestar(r1, b.resp, OPC);
  b.fallaRegistroDe.clear();
  const r2 = await registrarEntrega([msg("w1"), msg("w2", { telefono: "5491100000000" })], "k1", LIMITE, b.reg);
  assert.equal(r2.status, 200);
  assert.deepEqual(r2.conversaciones.map((c) => c.mensaje.wamid), ["w2"], "w1 ya estaba: duplicado, sin respuesta");
  await contestar(r2, b.resp, OPC);
  assert.equal(b.enviados.length, 2, "una bienvenida por cliente");
  assert.equal(b.wamids.size, 2);
});

caso("una entrega ya procesada entera se corta sin tocar la base", async () => {
  const b = base();
  await registrarEntrega([msg("w1")], "k1", LIMITE, b.reg);
  b.llamadas.length = 0;
  const r = await registrarEntrega([msg("w1")], "k1", LIMITE, b.reg);
  assert.equal(r.status, 200);
  assert.equal(r.motivo, "repetida");
  assert.equal(b.llamadas.length, 0);
});

caso("sin X-Idempotency-Key la base igual deduplica por wamid", async () => {
  const b = base();
  await registrarEntrega([msg("w1")], "", LIMITE, b.reg);
  const r = await registrarEntrega([msg("w1")], "", LIMITE, b.reg);
  assert.equal(r.status, 200);
  assert.equal(r.conversaciones.length, 0);
});

caso("número sin cuenta vigente o sin teléfono: 200 (reintentar no cambia nada) y nada que contestar", async () => {
  const b = base();
  const r = await registrarEntrega([msg("w1", { phoneNumberId: "999" }), msg("w2", { telefono: "", bsuid: "AR.x" })], "k1", LIMITE, b.reg);
  assert.equal(r.status, 200);
  assert.equal(r.conversaciones.length + r.bajas.length, 0);
});

caso("baja: se marca antes de responder; si falla, 500", async () => {
  const b = base();
  b.fallaBaja = true;
  const r1 = await registrarEntrega([msg("w1", { texto: "BAJA" })], "k1", LIMITE, b.reg);
  assert.equal(r1.status, 500);
  assert.equal(r1.bajas.length, 0);
  b.fallaBaja = false;
  // El reintento: el mensaje ya está guardado (duplicado) pero la baja se marca igual
  const r2 = await registrarEntrega([msg("w1", { texto: "BAJA" })], "k1", LIMITE, b.reg);
  assert.equal(r2.status, 200);
  assert.ok(b.bajas.has("7:5491122334455"));
  assert.equal(r2.bajas.length, 1);
  assert.equal(r2.conversaciones.length, 0, "una baja no recibe la bienvenida");
});

caso("BAJA repetido: una sola confirmación cada 30 minutos", async () => {
  const b = base();
  for (const [i, w] of ["w1", "w2", "w3"].entries()) {
    b.reloj = i * 60 * 1000;
    const r = await registrarEntrega([msg(w, { texto: "baja" })], `k${w}`, b.reloj + LIMITE, b.reg);
    await contestar(r, b.resp, OPC);
  }
  assert.deepEqual(b.enviados.map((e) => e.texto), ["BAJA OK"]);
  b.reloj = 31 * 60 * 1000;
  const r = await registrarEntrega([msg("w4", { texto: "STOP" })], "kw4", b.reloj + LIMITE, b.reg);
  await contestar(r, b.resp, OPC);
  assert.deepEqual(b.enviados.map((e) => e.texto), ["BAJA OK", "BAJA OK"]);
});

caso("si el envío de la confirmación falla, se suelta la ventana", async () => {
  const b = base();
  b.resp.enviar = async () => false;
  const r = await registrarEntrega([msg("w1", { texto: "baja" })], "k1", LIMITE, b.reg);
  await contestar(r, b.resp, OPC);
  assert.ok(!b.claves.has("baja:7:5491122334455"));
});

caso("sin tiempo: deja de llamar a la base y devuelve 500", async () => {
  const b = base();
  const reg = { ...b.reg, registrarMensaje: async (c, m) => { b.reloj += 3000; return b.reg.registrarMensaje(c, m); } };
  const r = await registrarEntrega([msg("w1"), msg("w2"), msg("w3")], "k1", LIMITE, reg);
  assert.equal(r.status, 500);
  assert.deepEqual(b.llamadas, ["w1", "w2"], "el tercero no se empieza pasado el límite");
  assert.ok(!b.claves.has("entrega:k1"));
});

caso("respuesta apagada por la empresa: no se envía ni se reserva la ventana", async () => {
  const b = base();
  b.resp.configuracion = async () => ({ activo: false, bienvenida: null, fuera_de_horario: null, usa_horario: false, horarios: {}, zona_horaria: "America/Argentina/Buenos_Aires" });
  const r = await registrarEntrega([msg("w1")], "k1", LIMITE, b.reg);
  await contestar(r, b.resp, OPC);
  assert.equal(b.enviados.length, 0);
  assert.ok(![...b.claves.keys()].some((k) => k.startsWith("respuesta:")));
});

caso("envío rechazado (402 de facturación): un intento por mensaje, suelta la ventana y el próximo reintenta una vez", async () => {
  const b = base();
  let intentos = 0;
  b.resp.enviar = async () => { intentos++; return false; };
  const r1 = await registrarEntrega([msg("w1")], "k1", LIMITE, b.reg);
  await contestar(r1, b.resp, OPC);
  assert.equal(intentos, 1, "sin reintentos en el mismo mensaje");
  assert.ok(![...b.claves.keys()].some((k) => k.startsWith("respuesta:")), "la ventana quedó libre");
  const r2 = await registrarEntrega([msg("w2")], "k2", LIMITE, b.reg);
  await contestar(r2, b.resp, OPC);
  assert.equal(intentos, 2, "el mensaje siguiente prueba una sola vez más");
});

caso("codigoDeError: el código de Kapso o Meta, nunca el texto", () => {
  assert.equal(codigoDeError('{"error":"Paid WhatsApp sends are paused until the billing issue is resolved","code":"waba_access_lost"}'), "waba_access_lost");
  assert.equal(codigoDeError('{"error":{"message":"(#131047) +5491122334455","code":131047}}'), "131047");
  assert.equal(codigoDeError('{"error":"Recipient +54 9 11 2233-4455 invalid"}'), undefined);
  assert.equal(codigoDeError('{"code":"+54 9 11 2233 4455"}'), undefined, "un texto con espacios no pasa como código");
  assert.equal(codigoDeError("<html>502</html>"), undefined);
  assert.equal(codigoDeError(""), undefined);
  // Nunca algo con forma de teléfono: números de más de 7 dígitos o texto con 8 dígitos seguidos
  assert.equal(codigoDeError('{"code":5491122334455}'), undefined);
  assert.equal(codigoDeError('{"code":"5491122334455"}'), undefined);
  assert.equal(codigoDeError('{"error":{"code":12345678}}'), undefined);
  assert.equal(codigoDeError('{"code":"wa_5491122334455"}'), undefined);
  assert.equal(codigoDeError('{"error":{"code":1234567}}'), "1234567");
});

let fallas = 0;
for (const [nombre, fn] of casos) {
  try {
    await fn();
    console.log(`ok    ${nombre}`);
  } catch (e) {
    fallas++;
    console.log(`FALLA ${nombre}\n      ${e.message}`);
  }
}
console.log(fallas ? `\n${fallas} de ${casos.length} fallaron` : `\n${casos.length} casos ok`);
if (fallas) process.exit(1);
