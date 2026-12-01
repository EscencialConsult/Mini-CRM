// Verificación de la firma de los webhooks de Kapso. Sin dependencias: solo WebCrypto,
// así corre igual en Deno (la Edge Function) y en Node (la prueba `firma.prueba.mjs`).
//
// Kapso firma con HMAC-SHA256 los bytes del cuerpo TAL COMO LLEGAN y manda el resultado
// en hexadecimal en `X-Webhook-Signature` (sin prefijo ni marca de tiempo). Si el cuerpo
// se parsea y se vuelve a serializar, la firma ya no coincide: se verifica sobre los bytes crudos.

const HEX_SHA256 = /^[0-9a-f]{64}$/i;

const hexABytes = (hex: string): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
};

/**
 * ¿La firma recibida corresponde a este cuerpo y a este secreto?
 * `crypto.subtle.verify` compara en tiempo constante, a diferencia de `===` sobre cadenas.
 * Tolera un prefijo `sha256=` por si Kapso lo agregara alguna vez.
 */
export const firmaValida = async (
  cuerpo: BufferSource,
  firmaRecibida: string | null,
  secreto: string,
): Promise<boolean> => {
  const firma = (firmaRecibida ?? "").trim().replace(/^sha256=/i, "");
  if (!secreto || !HEX_SHA256.test(firma)) return false;
  const clave = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secreto),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify("HMAC", clave, hexABytes(firma), cuerpo);
};

/** Firma de un cuerpo (hex). La usa la prueba y sirve para simular a Kapso en una prueba local. */
export const firmar = async (cuerpo: BufferSource, secreto: string): Promise<string> => {
  const clave = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secreto),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", clave, cuerpo));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
};
