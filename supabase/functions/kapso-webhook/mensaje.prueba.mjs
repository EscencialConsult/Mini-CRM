// Prueba de la lectura de entregas de Kapso. Corre con Node 24 (sin Deno):
//   node supabase/functions/kapso-webhook/mensaje.prueba.mjs
import assert from "node:assert/strict";
import { agruparPorCliente, leerEntrega, numeroDeLaEntrega, pideBaja } from "./mensaje.ts";

const AHORA = Date.UTC(2026, 11, 1, 12, 0, 0);

const entrante = (extra = {}, kapso = {}) => ({
  phone_number_id: "111",
  message: {
    id: "wamid.A",
    timestamp: "1764590400",
    type: "text",
    from: "5491122334455",
    text: { body: "Hola" },
    kapso: { direction: "inbound", origin: "cloud_api", ...kapso },
    ...extra,
  },
  conversation: { id: "c1", phone_number: "5491122334455", contact_name: "Ana Pérez", phone_number_id: "111" },
});
const cuerpo = (o) => JSON.stringify(o);

const casos = [
  ["un mensaje entrante normal se atiende", () => {
    const r = leerEntrega("whatsapp.message.received", cuerpo(entrante()), AHORA);
    assert.equal(r.mensajes.length, 1);
    assert.deepEqual(
      { t: r.mensajes[0].telefono, n: r.mensajes[0].nombre, x: r.mensajes[0].texto, w: r.mensajes[0].wamid },
      { t: "5491122334455", n: "Ana Pérez", x: "Hola", w: "wamid.A" },
    );
  }],
  // La causa de los «hola» repetidos: el mensaje que manda el bot vuelve como evento y se contestaba a sí mismo
  ["message.sent NO se atiende (el bot no se contesta a sí mismo)", () => {
    const r = leerEntrega("whatsapp.message.sent", cuerpo(entrante({}, { direction: "outbound" })), AHORA);
    assert.equal(r.mensajes.length, 0);
  }],
  ["delivered, read y failed tampoco", () => {
    for (const ev of ["whatsapp.message.delivered", "whatsapp.message.read", "whatsapp.message.failed"]) {
      assert.equal(leerEntrega(ev, cuerpo(entrante()), AHORA).mensajes.length, 0, ev);
    }
  }],
  ["un received marcado outbound se descarta igual", () => {
    assert.equal(leerEntrega("whatsapp.message.received", cuerpo(entrante({}, { direction: "outbound" })), AHORA).mensajes.length, 0);
  }],
  ["sin direction no se atiende (falla cerrado)", () => {
    const m = entrante();
    delete m.message.kapso.direction;
    assert.equal(leerEntrega("whatsapp.message.received", cuerpo(m), AHORA).mensajes.length, 0);
  }],
  ["una reacción no se atiende", () => {
    const m = entrante({ type: "reaction", text: undefined }, { content: "👍" });
    assert.equal(leerEntrega("whatsapp.message.received", cuerpo(m), AHORA).mensajes.length, 0);
  }],
  ["un mensaje pasivo (otra app lo atiende) no se atiende", () => {
    assert.equal(leerEntrega("whatsapp.message.received", cuerpo(entrante({}, { passive: true })), AHORA).mensajes.length, 0);
  }],
  ["la respuesta a un botón de plantilla (type button) se lee", () => {
    const m = entrante({ type: "button", text: undefined, button: { text: "BAJA", payload: "baja" } });
    const r = leerEntrega("whatsapp.message.received", cuerpo(m), AHORA);
    assert.equal(r.mensajes[0].texto, "BAJA");
  }],
  ["imagen o ubicación sin texto se guardan con una marca", () => {
    const img = entrante({ type: "image", text: undefined });
    const ubi = entrante({ id: "wamid.U", type: "location", text: undefined });
    assert.equal(leerEntrega("whatsapp.message.received", cuerpo(img), AHORA).mensajes[0].texto, "[imagen]");
    assert.equal(leerEntrega("whatsapp.message.received", cuerpo(ubi), AHORA).mensajes[0].texto, "[ubicación]");
  }],
  ["el eco de la app WhatsApp Business no se atiende", () => {
    assert.equal(leerEntrega("whatsapp.message.received", cuerpo(entrante({}, { origin: "business_app" })), AHORA).mensajes.length, 0);
  }],
  ["con buffering (lote) se leen todos los mensajes", () => {
    const lote = { type: "whatsapp.message.received", batch: true, data: [entrante(), entrante({ id: "wamid.B", text: { body: "quiero 2" } })], batch_info: { size: 2 } };
    const r = leerEntrega("whatsapp.message.received", cuerpo(lote), AHORA);
    assert.deepEqual(r.mensajes.map((m) => m.wamid), ["wamid.A", "wamid.B"]);
    const g = agruparPorCliente(r.mensajes);
    assert.equal(g.size, 1, "dos mensajes seguidos del mismo cliente = un solo grupo (una sola respuesta)");
  }],
  ["un audio con transcripción usa el texto de Kapso", () => {
    const m = entrante({ type: "audio", text: undefined }, { content: "Audio transcripto: quiero un pedido" });
    assert.equal(leerEntrega("whatsapp.message.received", cuerpo(m), AHORA).mensajes[0].texto, "Audio transcripto: quiero un pedido");
  }],
  ["la respuesta a un botón se lee por su título", () => {
    const m = entrante({ type: "interactive", text: undefined, interactive: { type: "button_reply", button_reply: { id: "ok", title: "Confirmar" } } });
    assert.equal(leerEntrega("whatsapp.message.received", cuerpo(m), AHORA).mensajes[0].texto, "Confirmar");
  }],
  ["sin teléfono pero con BSUID se conserva el BSUID (no se inventa un teléfono)", () => {
    const m = entrante({ from: undefined, from_user_id: "AR.XYZ" });
    m.conversation.phone_number = undefined;
    const r = leerEntrega("whatsapp.message.received", cuerpo(m), AHORA);
    assert.equal(r.mensajes[0].telefono, "");
    assert.equal(r.mensajes[0].bsuid, "AR.XYZ");
  }],
  ["JSON roto o sin id no rompe nada", () => {
    assert.equal(leerEntrega("whatsapp.message.received", "{no es json", AHORA).mensajes.length, 0);
    assert.equal(leerEntrega("whatsapp.message.received", cuerpo({ phone_number_id: "1", message: {} }), AHORA).mensajes.length, 0);
  }],
  ["el teléfono se queda solo con dígitos", () => {
    const m = entrante({ from: "+54 9 11 2233-4455" });
    assert.equal(leerEntrega("whatsapp.message.received", cuerpo(m), AHORA).mensajes[0].telefono, "5491122334455");
  }],
  ["BAJA, STOP y variantes se leen como pedido de baja", () => {
    for (const t of ["BAJA", "baja", "Stop", "STOP.", " Dar de baja ", "No quiero recibir más mensajes", "no me escriban más!"]) {
      assert.equal(pideBaja(t), true, t);
    }
  }],
  ["una frase que solo contiene la palabra NO es una baja", () => {
    for (const t of ["hola", "quiero la baja del producto", "stop, esperá un segundo", "cancelar pedido", "no", ""]) {
      assert.equal(pideBaja(t), false, t);
    }
  }],
  ["la fecha sale del epoch del mensaje", () => {
    assert.equal(leerEntrega("whatsapp.message.received", cuerpo(entrante()), AHORA).mensajes[0].fecha, "2025-12-01T12:00:00.000Z");
  }],
  ["el número de la entrega sale solo si todo es del mismo", () => {
    assert.equal(numeroDeLaEntrega(JSON.stringify(entrante())), "111");
    assert.equal(numeroDeLaEntrega(JSON.stringify({ conversation: { phone_number_id: "222" } })), "222");
    assert.equal(numeroDeLaEntrega(JSON.stringify({ batch: true, data: [entrante(), entrante()] })), "111");
    const mezcla = { batch: true, data: [entrante(), { ...entrante(), phone_number_id: "333" }] };
    assert.equal(numeroDeLaEntrega(JSON.stringify(mezcla)), "");
    assert.equal(numeroDeLaEntrega(JSON.stringify({ phone_number_id: "1=2" })), "");
    assert.equal(numeroDeLaEntrega("no es json"), "");
  }],
];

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
