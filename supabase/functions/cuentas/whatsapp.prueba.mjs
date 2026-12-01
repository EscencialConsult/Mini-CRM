// Prueba de la lógica de vincular números de WhatsApp. Corre con Node 24 (sin Deno):
//   node supabase/functions/cuentas/whatsapp.prueba.mjs
import assert from "node:assert/strict";
import {
  camposMezclados, decidirVinculo, leerNumeroVisible, leerPedidoWhatsapp, numerosPorCuenta, publicarNumero,
} from "./whatsapp.ts";

const casos = [];
const caso = (nombre, fn) => casos.push([nombre, fn]);
const codigo = (r) => (r.ok ? "ok" : r.codigo);

caso("vincular: el ID de Kapso son solo dígitos, 8 a 20, y siempre texto", () => {
  const ok = (id) => leerPedidoWhatsapp({ accion: "vincular", kapso_numero_id: id });
  assert.deepEqual(ok("123456789012345"), { ok: true, accion: "vincular", kapsoNumeroId: "123456789012345", numero: null });
  assert.equal(ok("  12345678  ").kapsoNumeroId, "12345678");
  assert.equal(ok("1".repeat(20)).ok, true);
  for (const malo of ["1234567", "1".repeat(21), "12345678a", "+12345678", "1234 5678", "", "   ", null, undefined, 123456789012, {}, []]) {
    assert.equal(codigo(ok(malo)), "invalid_kapso_number", JSON.stringify(malo));
  }
});

caso("vincular: el número para mostrar es opcional y tiene que parecer un teléfono", () => {
  const n = (numero) => leerPedidoWhatsapp({ accion: "vincular", kapso_numero_id: "123456789", numero });
  for (const vacio of [undefined, null, "", "   "]) assert.equal(n(vacio).numero, null);
  assert.equal(n("+54 9 11 5555-1234").numero, "+54 9 11 5555-1234");
  assert.equal(n("  (011)  5555.1234 ").numero, "(011) 5555.1234");
  assert.equal(n("5491155551234").numero, "5491155551234");
  for (const malo of ["hola", "12345", "+54 9 11 5555-1234 ext 5", "5".repeat(41), "++5491155551234", 5491155551234, {}, "1".repeat(21)]) {
    assert.equal(codigo(n(malo)), "invalid_whatsapp_number", JSON.stringify(malo));
  }
  // Límite: 20 dígitos entran, 21 no
  assert.equal(leerNumeroVisible("+" + "1 ".repeat(19) + "1").ok, true);
  assert.equal(leerNumeroVisible("+" + "1 ".repeat(20) + "1").ok, false);
});

caso("quitar: el id del número es un entero positivo", () => {
  const q = (numero_id) => leerPedidoWhatsapp({ accion: "quitar", numero_id });
  assert.deepEqual(q(7), { ok: true, accion: "quitar", numeroId: 7 });
  for (const malo of [0, -1, 1.5, "7", null, undefined, NaN, Infinity, 2 ** 60]) {
    assert.equal(codigo(q(malo)), "invalid_whatsapp_id", String(malo));
  }
});

caso("el bloque whatsapp mal formado o con otra acción se rechaza", () => {
  for (const malo of [null, undefined, "vincular", 5, [], {}, { accion: "otra" }, { accion: "Vincular", kapso_numero_id: "123456789" }]) {
    assert.ok(["invalid_whatsapp", "invalid_whatsapp_action"].includes(codigo(leerPedidoWhatsapp(malo))), JSON.stringify(malo));
  }
});

caso("no se mezcla con los campos de edición de la cuenta", () => {
  assert.deepEqual(camposMezclados({ id: 1, whatsapp: {} }), []);
  assert.deepEqual(camposMezclados({ id: 1, whatsapp: {}, nombre: "x", modulos: [] }), ["nombre", "modulos"]);
  assert.deepEqual(camposMezclados({ id: 1, whatsapp: {}, activa: false }), ["activa"]);
  assert.deepEqual(camposMezclados({ id: 1, whatsapp: {}, usuario_id: "u" }), ["usuario_id"]);
});

const F = (id, cuenta_id, kapso, activo = true) => ({ id, cuenta_id, kapso_numero_id: kapso, activo });

caso("decidirVinculo: nuevo, idempotente, reactivar y otra cuenta", () => {
  assert.deepEqual(decidirVinculo([], 1, "111"), { tipo: "nuevo" });
  // Otros IDs no cuentan
  assert.deepEqual(decidirVinculo([F(1, 2, "222")], 1, "111"), { tipo: "nuevo" });
  assert.deepEqual(decidirVinculo([F(5, 1, "111")], 1, "111"), { tipo: "ya_vinculado", id: 5 });
  assert.deepEqual(decidirVinculo([F(5, 2, "111")], 1, "111"), { tipo: "otra_cuenta", cuentaId: 2 });
  // Desactivado en otra cuenta: está libre
  assert.deepEqual(decidirVinculo([F(5, 2, "111", false)], 1, "111"), { tipo: "nuevo" });
  // Desactivado en la misma cuenta: se reactiva el más reciente
  assert.deepEqual(decidirVinculo([F(3, 1, "111", false), F(8, 1, "111", false)], 1, "111"), { tipo: "reactivar", id: 8 });
  // Activo en otra cuenta manda sobre uno inactivo propio
  assert.deepEqual(decidirVinculo([F(3, 1, "111", false), F(9, 2, "111")], 1, "111"), { tipo: "otra_cuenta", cuentaId: 2 });
  // Activo propio manda sobre uno inactivo propio
  assert.deepEqual(decidirVinculo([F(3, 1, "111", false), F(9, 1, "111")], 1, "111"), { tipo: "ya_vinculado", id: 9 });
});

caso("publicarNumero nunca deja pasar el secreto del webhook ni otras columnas", () => {
  const fila = { id: 4, cuenta_id: 1, numero: "+54 9 11 5555-1234", kapso_numero_id: "111", activo: true, webhook_secreto: "SECRETO", ultimo_error: "x" };
  assert.deepEqual(publicarNumero(fila), { id: 4, numero: "+54 9 11 5555-1234", kapso_numero_id: "111", activo: true });
  assert.ok(!JSON.stringify(publicarNumero(fila)).includes("SECRETO"));
  assert.deepEqual(publicarNumero({ id: 1, activo: undefined }), { id: 1, numero: null, kapso_numero_id: null, activo: false });
});

caso("numerosPorCuenta: todas las cuentas aparecen, ordenado por id, sin el secreto", () => {
  const mapa = numerosPorCuenta(
    [1, 2, 3],
    [
      { id: 9, cuenta_id: 2, numero: null, kapso_numero_id: "222", activo: true, webhook_secreto: "S" },
      { id: 3, cuenta_id: 1, numero: "+54 9 11 1", kapso_numero_id: "111", activo: false, webhook_secreto: "S" },
      { id: 5, cuenta_id: 1, numero: null, kapso_numero_id: "111", activo: true, webhook_secreto: "S" },
      { id: 6, cuenta_id: 99, numero: null, kapso_numero_id: "999", activo: true, webhook_secreto: "S" },
    ],
  );
  assert.deepEqual(mapa.get(1).map((x) => x.id), [3, 5]);
  assert.deepEqual(mapa.get(2).map((x) => x.id), [9]);
  assert.deepEqual(mapa.get(3), []);
  assert.equal(mapa.has(99), false);
  assert.ok(!JSON.stringify([...mapa.values()]).includes("webhook_secreto"));
});

let fallos = 0;
for (const [nombre, fn] of casos) {
  try {
    fn();
    console.log("ok  ", nombre);
  } catch (e) {
    fallos++;
    console.error("FALLA", nombre, "\n   ", e.message.split("\n").slice(0, 6).join("\n    "));
  }
}
if (fallos) process.exit(1);
console.log(`\n${casos.length} casos en verde`);
