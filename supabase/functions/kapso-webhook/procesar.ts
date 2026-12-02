// Orquestación del webhook, sin Deno ni base: index.ts le pasa las funciones que tocan la base y la API.
// Así se prueba con Node (procesar.prueba.mjs).
//
// Dos fases:
//  1. registrarEntrega (ANTES de contestarle a Kapso): guarda cada mensaje como nota y marca las bajas. Si algo
//     falla (base caída, timeout) devuelve 500 y Kapso reintenta la entrega (a los 10 y a los 40 s). No se
//     reserva nada antes de guardar: la idempotencia la da la base (un wamid por cuenta, insert … on conflict),
//     así que un reintento no duplica lo que el intento anterior sí guardó y nunca queda una clave «tomada» por
//     un intento que falló. La clave de la entrega se anota recién al final, cuando todo salió bien, y solo para
//     cortar antes los reintentos que lleguen igual.
//  2. contestar (en segundo plano, después del 200/500): respuesta automática y confirmación de baja, cada una
//     una sola vez por cliente cada 30 minutos.
import { agruparPorCliente, pideBaja, type MensajeEntrante } from "./mensaje.ts";
import { elegirRespuesta } from "./respuesta.ts";

export type Registro = "nuevo" | "duplicado" | "error";

export interface Pendiente {
  cuentaId: number;
  mensaje: MensajeEntrante;
}

export interface DependenciasRegistro {
  /** true si la entrega ya se procesó entera antes. Ante un error de lectura, false (la base deduplica igual). */
  entregaYaProcesada(clave: string): Promise<boolean>;
  /** Anota la entrega como procesada. Puede fallar sin consecuencias. */
  anotarEntrega(clave: string): Promise<void>;
  /** Cuenta dueña del número; null = número sin cuenta vigente; "error" = no se pudo saber. */
  cuentaDelNumero(phoneNumberId: string): Promise<number | null | "error">;
  registrarMensaje(cuentaId: number, m: MensajeEntrante): Promise<Registro>;
  /** true si quedó marcada (la base es idempotente). `limite`: no reintentar pasado ese instante. */
  marcarBaja(cuentaId: number, telefono: string, limite: number): Promise<boolean>;
  ahora(): number;
  aviso(evento: string, datos?: Record<string, unknown>): void;
}

export interface ResultadoRegistro {
  status: 200 | 500;
  motivo: "ignorado" | "repetida" | "ok" | "fallo";
  /** Bajas marcadas: se confirman en segundo plano. */
  bajas: Pendiente[];
  /** Mensajes nuevos que no son baja: reciben la respuesta automática. */
  conversaciones: Pendiente[];
}

/**
 * Guarda los mensajes de una entrega. `limite` (epoch ms): pasado ese instante no se empieza ninguna llamada
 * más a la base y la entrega se da por fallida (500), para contestarle a Kapso antes de sus 10 s.
 * Aunque devuelva 500, lo que sí se guardó vuelve en `bajas`/`conversaciones` para contestarlo: el reintento
 * lo va a ver como duplicado y no lo contesta otra vez.
 */
export const registrarEntrega = async (
  mensajes: MensajeEntrante[],
  idempotencia: string,
  limite: number,
  deps: DependenciasRegistro,
): Promise<ResultadoRegistro> => {
  const bajas: Pendiente[] = [];
  const conversaciones: Pendiente[] = [];
  if (!mensajes.length) return { status: 200, motivo: "ignorado", bajas, conversaciones };

  const claveEntrega = idempotencia ? `entrega:${idempotencia}` : "";
  if (claveEntrega && (await deps.entregaYaProcesada(claveEntrega))) {
    deps.aviso("kapso-webhook.entrega_repetida");
    return { status: 200, motivo: "repetida", bajas, conversaciones };
  }

  const quedaTiempo = () => deps.ahora() <= limite;
  const cuentas = new Map<string, number | null>();
  let fallo = false;

  for (const m of mensajes) {
    if (!quedaTiempo()) {
      deps.aviso("kapso-webhook.sin_tiempo", { pendientes: mensajes.length - mensajes.indexOf(m) });
      fallo = true;
      break;
    }
    let cuentaId = cuentas.get(m.phoneNumberId);
    if (cuentaId === undefined) {
      const leida = await deps.cuentaDelNumero(m.phoneNumberId);
      if (leida === "error") {
        fallo = true;
        continue;
      }
      cuentas.set(m.phoneNumberId, leida);
      cuentaId = leida;
    }
    if (cuentaId === null) {
      // Número desconocido o cuenta suspendida: no es un error transitorio, un reintento no cambia nada
      deps.aviso("kapso-webhook.numero_sin_cuenta_vigente");
      continue;
    }
    if (!m.telefono) {
      // Cliente con username de WhatsApp: llega solo el BSUID y el CRM todavía no lo guarda
      deps.aviso("kapso-webhook.sin_telefono", { conBsuid: !!m.bsuid });
      continue;
    }
    if (!quedaTiempo()) {
      fallo = true;
      break;
    }
    const registro = await deps.registrarMensaje(cuentaId, m);
    if (registro === "error") {
      fallo = true;
      continue;
    }
    if (pideBaja(m.texto)) {
      // También si ya estaba guardado: un intento anterior pudo fallar antes de marcar la baja
      if (!quedaTiempo()) {
        fallo = true;
        break;
      }
      if (await deps.marcarBaja(cuentaId, m.telefono, limite)) bajas.push({ cuentaId, mensaje: m });
      else fallo = true;
    } else if (registro === "nuevo") {
      conversaciones.push({ cuentaId, mensaje: m });
    }
  }

  if (fallo) return { status: 500, motivo: "fallo", bajas, conversaciones };
  if (claveEntrega && quedaTiempo()) await deps.anotarEntrega(claveEntrega);
  return { status: 200, motivo: "ok", bajas, conversaciones };
};

export interface DependenciasRespuesta {
  /** Reserva una ventana deslizante para la clave; true si se pudo (nadie contestó en la ventana). */
  reservarVentana(clave: string, cuentaId: number): Promise<boolean>;
  soltar(claves: string[]): Promise<void>;
  configuracion(cuentaId: number): Promise<unknown>;
  enviar(phoneNumberId: string, telefono: string, texto: string): Promise<boolean>;
  aviso(evento: string, datos?: Record<string, unknown>): void;
}

export interface OpcionesRespuesta {
  textoPorDefecto: string;
  mensajeBaja: string;
  ahora: Date;
}

/** Envía y, si el envío falla, suelta la ventana para que el próximo mensaje lo vuelva a intentar. */
const enviarConVentana = async (
  deps: DependenciasRespuesta,
  clave: string,
  p: Pendiente,
  texto: string,
): Promise<void> => {
  try {
    if (!(await deps.reservarVentana(clave, p.cuentaId))) return;
    if (!(await deps.enviar(p.mensaje.phoneNumberId, p.mensaje.telefono, texto))) await deps.soltar([clave]);
  } catch (error) {
    deps.aviso("kapso-webhook.respuesta_fallida", { tipo: clave.split(":")[0], error: String(error).slice(0, 200) });
    await deps.soltar([clave]).catch(() => undefined);
  }
};

/** Confirmaciones de baja y respuestas automáticas. Nunca tira: todo error queda registrado. */
export const contestar = async (
  r: Pick<ResultadoRegistro, "bajas" | "conversaciones">,
  deps: DependenciasRespuesta,
  opciones: OpcionesRespuesta,
): Promise<void> => {
  // Bajas: UNA confirmación por cliente cada 30 minutos (escribir BAJA tres veces no manda tres)
  for (const p of r.bajas) {
    await enviarConVentana(deps, `baja:${p.cuentaId}:${p.mensaje.telefono}`, p, opciones.mensajeBaja);
  }

  // Respuesta automática: una por cliente cada 30 minutos desde la última, al último mensaje del lote
  const respuestas = new Map<number, ReturnType<typeof elegirRespuesta>>();
  for (const [, grupo] of agruparPorCliente(r.conversaciones.map((c) => c.mensaje))) {
    const ultimo = grupo[grupo.length - 1];
    const p = r.conversaciones.find((c) => c.mensaje === ultimo)!;
    try {
      if (!respuestas.has(p.cuentaId)) {
        respuestas.set(p.cuentaId, elegirRespuesta(await deps.configuracion(p.cuentaId), opciones.ahora, opciones.textoPorDefecto));
      }
    } catch (error) {
      deps.aviso("kapso-webhook.respuesta_fallida", { error: String(error).slice(0, 200) });
      continue;
    }
    const respuesta = respuestas.get(p.cuentaId)!;
    // Respuesta apagada por la empresa: ni se reserva la ventana
    if (!respuesta.responder) continue;
    await enviarConVentana(deps, `respuesta:${p.cuentaId}:${ultimo.telefono}`, p, respuesta.texto);
  }
};

/**
 * El código de un error de Kapso o Meta para el registro, solo si tiene forma de código (nunca el texto, que
 * puede repetir el teléfono). Kapso: `{ error: "texto", code: "waba_access_lost" }`; Meta: `{ error: { code: 131047 } }`.
 */
/** Forma de código: un número de hasta 7 dígitos o un texto con al menos una letra y sin 8 dígitos seguidos (nunca un teléfono). */
const FORMA_DE_CODIGO = /^(?:\d{1,7}|(?=[\w.-]*[A-Za-z])(?![\w.-]*\d{8})[\w.-]{1,64})$/;
export const codigoDeError = (bruto: string): string | undefined => {
  let cuerpo: unknown;
  try {
    cuerpo = JSON.parse(bruto);
  } catch {
    return undefined;
  }
  if (!cuerpo || typeof cuerpo !== "object") return undefined;
  const c = cuerpo as { code?: unknown; error?: unknown };
  const anidado = c.error && typeof c.error === "object" ? (c.error as { code?: unknown }).code : undefined;
  for (const v of [c.code, anidado]) {
    const texto = typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v.trim() : "";
    if (FORMA_DE_CODIGO.test(texto)) return texto;
  }
  return undefined;
};
