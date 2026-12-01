/**
 * Lógica pura de la sección «WhatsApp» de la ficha de una cuenta (sin React ni red): se prueba con
 * Node (scripts/probar-whatsapp-numeros.mjs). El servidor (función `cuentas`) vuelve a validar todo.
 */

/** Lo que se pega desde Kapso suele traer espacios o saltos de línea: se dejan solo los dígitos. */
export const limpiarIdNumero = (texto: string): string =>
  texto.replace(/\D/g, "");

/** El identificador de Kapso tiene entre 8 y 20 dígitos. */
export const idNumeroValido = (texto: string): boolean => {
  const id = limpiarIdNumero(texto);
  return id.length >= 8 && id.length <= 20;
};

/** El número «como lo lee la gente» es opcional: si viene, 6 a 40 caracteres con al menos 6 dígitos. */
export const numeroVisibleValido = (texto: string): boolean => {
  const t = texto.trim();
  if (!t) return true;
  return t.length <= 40 && t.replace(/\D/g, "").length >= 6;
};

/** Qué falta para poder vincular (null = está bien). */
export const validarVinculo = (
  idKapso: string,
  numeroVisible: string,
): string | null => {
  if (!idNumeroValido(idKapso)) {
    return "El identificador del número tiene entre 8 y 20 dígitos (lo ves en Kapso, en el número conectado)";
  }
  if (!numeroVisibleValido(numeroVisible)) {
    return "Escribí el teléfono con el código de país, por ejemplo +54 9 11 5555-1234";
  }
  return null;
};
