/**
 * El error del inicio de sesión → un texto en español para la persona. Supabase devuelve sus
 * mensajes en inglés («Invalid login credentials», «User is banned»…): acá se traducen por código
 * y, si no hay código, por el texto. Sin React: se prueba con Node (scripts/probar-login.mjs).
 */
export const MENSAJES_LOGIN = {
  credenciales: "El email o la contraseña no son correctos.",
  desactivado:
    "Tu usuario está desactivado. Hablá con el administrador de tu cuenta.",
  sinConfirmar:
    "Tu email todavía no está confirmado. Hablá con quien te dio el acceso.",
  muchosIntentos:
    "Hiciste muchos intentos seguidos. Esperá unos minutos y probá de nuevo.",
  sinConexion:
    "No hay conexión con el servidor. Revisá tu internet y probá de nuevo.",
  generico: "No se pudo iniciar sesión. Probá de nuevo en un momento.",
} as const;

interface ErrorDeLogin {
  name?: unknown;
  code?: unknown;
  status?: unknown;
  message?: unknown;
}

export const mensajeDeLogin = (error: unknown): string => {
  const e = (error && typeof error === "object" ? error : {}) as ErrorDeLogin;
  const codigo = typeof e.code === "string" ? e.code : "";
  const texto = typeof e.message === "string" ? e.message : "";
  const nombre = typeof e.name === "string" ? e.name : "";
  const status = typeof e.status === "number" ? e.status : undefined;

  if (
    codigo === "invalid_credentials" ||
    /invalid login credentials/i.test(texto)
  ) {
    return MENSAJES_LOGIN.credenciales;
  }
  if (codigo === "user_banned" || /banned/i.test(texto)) {
    return MENSAJES_LOGIN.desactivado;
  }
  if (codigo === "email_not_confirmed" || /email not confirmed/i.test(texto)) {
    return MENSAJES_LOGIN.sinConfirmar;
  }
  if (
    codigo === "over_request_rate_limit" ||
    status === 429 ||
    /rate limit|too many/i.test(texto)
  ) {
    return MENSAJES_LOGIN.muchosIntentos;
  }
  if (
    nombre === "AuthRetryableFetchError" ||
    status === 0 ||
    /failed to fetch|networkerror|load failed|network request failed/i.test(
      texto,
    )
  ) {
    return MENSAJES_LOGIN.sinConexion;
  }
  return MENSAJES_LOGIN.generico;
};
