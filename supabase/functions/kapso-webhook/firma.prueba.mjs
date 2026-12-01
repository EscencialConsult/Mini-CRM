// Prueba de la verificación de firma. Corre con Node 24 (sin Deno):
//   node supabase/functions/kapso-webhook/firma.prueba.mjs
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { firmaValida, firmar } from "./firma.ts";

const secreto = "secreto-de-prueba-0123456789abcdef";
const cuerpo = new TextEncoder().encode('{"phone_number_id":"1","message":{"text":{"body":"Hola ñandú ¿qué tal?"}}}');
const buena = createHmac("sha256", secreto).update(cuerpo).digest("hex"); // referencia independiente de WebCrypto

const casos = [
  ["la firma correcta pasa", () => firmaValida(cuerpo, buena, secreto), true],
  ["coincide con HMAC de node:crypto", async () => (await firmar(cuerpo, secreto)) === buena, true],
  ["en mayúsculas pasa (hex)", () => firmaValida(cuerpo, buena.toUpperCase(), secreto), true],
  ["con prefijo sha256= pasa", () => firmaValida(cuerpo, "sha256=" + buena, secreto), true],
  ["sin firma falla", () => firmaValida(cuerpo, null, secreto), false],
  ["firma vacía falla", () => firmaValida(cuerpo, "", secreto), false],
  ["firma de otro largo falla", () => firmaValida(cuerpo, buena.slice(0, 62), secreto), false],
  ["firma que no es hex falla", () => firmaValida(cuerpo, "z".repeat(64), secreto), false],
  ["un bit distinto falla", () => firmaValida(cuerpo, (buena[0] === "a" ? "b" : "a") + buena.slice(1), secreto), false],
  ["otro secreto falla", () => firmaValida(cuerpo, buena, "otro-secreto"), false],
  ["secreto vacío falla", () => firmaValida(cuerpo, buena, ""), false],
  ["cuerpo alterado falla", () => firmaValida(new TextEncoder().encode('{"x":1}'), buena, secreto), false],
  [
    "re-serializar el JSON rompe la firma (por eso se verifica sobre los bytes crudos)",
    () => firmaValida(new TextEncoder().encode(JSON.stringify(JSON.parse(new TextDecoder().decode(cuerpo)), null, 2)), buena, secreto),
    false,
  ],
];

let fallos = 0;
for (const [nombre, correr, esperado] of casos) {
  const obtenido = await correr();
  try {
    assert.equal(obtenido, esperado);
    console.log("ok   ", nombre);
  } catch {
    fallos++;
    console.log("FALLA", nombre, "→ esperado", esperado, "obtenido", obtenido);
  }
}
if (fallos) {
  console.error(`${fallos} prueba(s) fallaron`);
  process.exit(1);
}
console.log(`${casos.length} pruebas ok`);
