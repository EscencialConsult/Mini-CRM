// Prueba la lógica de la sección «WhatsApp» de la ficha de una cuenta (sin red ni base de datos):
//   node scripts/probar-whatsapp-numeros.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const L = await import(
  pathToFileURL(
    join(raiz, "src", "components", "crm", "cuentas", "whatsappNumeros.ts"),
  ).href
);

const casos = [
  [
    "limpiarIdNumero deja solo dígitos (lo pegado trae espacios o saltos)",
    () => {
      assert.equal(
        L.limpiarIdNumero(" 5979 0752\n3413541 "),
        "597907523413541",
      );
      assert.equal(L.limpiarIdNumero("abc"), "");
    },
  ],
  [
    "idNumeroValido: de 8 a 20 dígitos",
    () => {
      assert.equal(L.idNumeroValido("12345678"), true);
      assert.equal(L.idNumeroValido("1234567"), false);
      assert.equal(L.idNumeroValido("1".repeat(20)), true);
      assert.equal(L.idNumeroValido("1".repeat(21)), false);
      assert.equal(L.idNumeroValido(""), false);
    },
  ],
  [
    "numeroVisibleValido: opcional; si viene, con al menos 6 dígitos y hasta 40 caracteres",
    () => {
      assert.equal(L.numeroVisibleValido(""), true);
      assert.equal(L.numeroVisibleValido("   "), true);
      assert.equal(L.numeroVisibleValido("+54 9 11 5555-1234"), true);
      assert.equal(L.numeroVisibleValido("12345"), false);
      assert.equal(L.numeroVisibleValido("+" + "1".repeat(40)), false);
    },
  ],
  [
    "validarVinculo explica qué falta",
    () => {
      assert.match(L.validarVinculo("123", ""), /8 y 20 dígitos/);
      assert.match(L.validarVinculo("597907523413541", "12"), /código de país/);
      assert.equal(L.validarVinculo("597907523413541", ""), null);
      assert.equal(
        L.validarVinculo("597907523413541", "+54 9 11 5555-1234"),
        null,
      );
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
