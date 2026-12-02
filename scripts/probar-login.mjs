// Prueba la traducción de los errores del inicio de sesión (sin red):
//   node scripts/probar-login.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const L = await import(
  pathToFileURL(join(raiz, "src", "components", "crm", "login", "mensajes.ts"))
    .href
);
const M = L.MENSAJES_LOGIN;

const casos = [
  [
    "clave mal escrita (por código y por texto)",
    () => {
      assert.equal(
        L.mensajeDeLogin({
          code: "invalid_credentials",
          message: "Invalid login credentials",
          status: 400,
        }),
        M.credenciales,
      );
      assert.equal(
        L.mensajeDeLogin(new Error("Invalid login credentials")),
        M.credenciales,
      );
    },
  ],
  [
    "usuario dado de baja",
    () => {
      assert.equal(
        L.mensajeDeLogin({ code: "user_banned", message: "User is banned" }),
        M.desactivado,
      );
    },
  ],
  [
    "email sin confirmar",
    () => {
      assert.equal(
        L.mensajeDeLogin({ code: "email_not_confirmed" }),
        M.sinConfirmar,
      );
    },
  ],
  [
    "muchos intentos",
    () => {
      assert.equal(
        L.mensajeDeLogin({ code: "over_request_rate_limit" }),
        M.muchosIntentos,
      );
      assert.equal(
        L.mensajeDeLogin({ status: 429, message: "x" }),
        M.muchosIntentos,
      );
    },
  ],
  [
    "sin conexión",
    () => {
      assert.equal(
        L.mensajeDeLogin(new TypeError("Failed to fetch")),
        M.sinConexion,
      );
      assert.equal(
        L.mensajeDeLogin({ name: "AuthRetryableFetchError", status: 0 }),
        M.sinConexion,
      );
    },
  ],
  [
    "cualquier otra cosa: genérico en español, nunca el texto en inglés",
    () => {
      assert.equal(
        L.mensajeDeLogin(new Error("Database error querying schema")),
        M.generico,
      );
      assert.equal(L.mensajeDeLogin(null), M.generico);
      assert.equal(L.mensajeDeLogin("raro"), M.generico);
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
