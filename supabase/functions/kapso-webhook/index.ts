// Edge Function `kapso-webhook`: recibe los webhooks de Kapso (WhatsApp).
//   POST  → entrega de Kapso (evento en `X-Webhook-Event`, firma en `X-Webhook-Signature`)
//   OPTIONS → 200 (CORS)
// Kapso no manda token de Supabase: se publica sin verificación de JWT y cada entrega se
// autentica con la firma HMAC-SHA256 del cuerpo, calculada con el secreto `KAPSO_WEBHOOK_SECRET`.
// Un número de OTRO proyecto de Kapso lleva clave y secreto propios, con su phone_number_id al final
// (`KAPSO_API_KEY_<id>`, `KAPSO_WEBHOOK_SECRET_<id>`); sin ellos usa los generales.
// Kapso exige un 200 en menos de 10 segundos (si no, reintenta a los 10 y a los 40 s). El registro del
// mensaje (y la baja) se hace ANTES de responder: si la base falla se responde 500 y Kapso reintenta, en vez
// de perder el mensaje. Cada llamada a la base tiene timeout y hay un tope total holgado bajo los 10 s. Solo
// los envíos por WhatsApp (respuesta automática y confirmación de baja) siguen en segundo plano.
// La orquestación está en `procesar.ts` (probada con Node).
//
// Qué hace con un mensaje del cliente (`whatsapp.message.received`):
//   1. Descarta todo lo que no sea un mensaje entrante (ver `mensaje.ts`): así el bot nunca
//      se contesta a sí mismo cuando le llegan los eventos de lo que él mismo envió.
//   2. No procesa dos veces lo mismo: la base guarda cada wamid una sola vez por cuenta, y una entrega
//      (X-Idempotency-Key) procesada entera se anota para cortar antes sus reintentos.
//   3. Busca o crea el cliente de la cuenta dueña del número y guarda el mensaje como nota.
//      Una cuenta suspendida o con la prueba vencida no registra ni contesta.
//   4. Contesta UNA vez por cliente cada 30 minutos (no una por mensaje ni por reintento).
//   5. Si el cliente escribe BAJA, STOP o similar, lo marca «No enviar WhatsApp» (las difusiones
//      lo excluyen) y le confirma la baja (una confirmación por cliente cada 30 minutos).
//
// Secretos (se cargan con `npx supabase secrets set`; los valores NO se pegan en ningún chat):
//   KAPSO_WEBHOOK_SECRET   obligatorio  secreto de firma del webhook
//   KAPSO_API_KEY          para contestar (sin ella solo registra)
//   KAPSO_API_KEY_<id>, KAPSO_WEBHOOK_SECRET_<id>   los de un número de otro proyecto (ver arriba)
//   KAPSO_RESPUESTA_AUTOMATICA=no   apaga la respuesta automática (solo registra)
//   KAPSO_MENSAJE_BIENVENIDA        texto de la respuesta automática por defecto (cuentas sin configuración propia)
//   Cada empresa puede tener su propia respuesta, con horario, en `whatsapp_mensajes` (ver `respuesta.ts`):
//   sin fila o fila ilegible = el texto por defecto; `activo = false` = no se contesta (la baja se confirma igual).
//   KAPSO_API_URL          opcional, por defecto https://api.kapso.ai/meta/whatsapp/v24.0
//   KAPSO_PHONE_NUMBER_ID + KAPSO_CUENTA_ID   atajo de un solo número: si el número no está en
//                          `whatsapp_numeros`, se asigna a esa cuenta (sin KAPSO_CUENTA_ID, la principal)
//
// Despliegue:
//   npx supabase functions deploy kapso-webhook --project-ref dzabqnznnotkztrdextl --use-api --no-verify-jwt
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { firmaValida } from "./firma.ts";
import { leerEntrega, numeroDeLaEntrega, type MensajeEntrante } from "./mensaje.ts";
import { codigoDeError, contestar, registrarEntrega, type Registro, type ResultadoRegistro } from "./procesar.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "content-type, x-webhook-event, x-webhook-signature, x-idempotency-key, x-webhook-payload-version, x-webhook-batch, x-batch-size",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Cada llamada a la base tiene su timeout: una base colgada no puede comerse los 10 s de Kapso. */
const TIMEOUT_BASE_MS = 2000;
/**
 * Desde que llega la entrega, pasado este tiempo no se empieza otra llamada a la base y se responde 500.
 * Peor caso: una llamada que arranca justo en el límite (5 s) y es la búsqueda de cuenta con su segunda
 * consulta (2 × 2 s) → unos 9 s, bajo los 10 s de Kapso. Lo normal es que todo tarde unos cientos de ms.
 */
const PRESUPUESTO_MS = 5000;

const admin = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(TIMEOUT_BASE_MS) }),
    },
  },
);

const responder = (cuerpo: string, status: number) =>
  new Response(cuerpo, { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...corsHeaders } });

const MENSAJE_BIENVENIDA_POR_DEFECTO =
  "¡Hola! Recibimos tu mensaje. En breve te responde alguien del equipo.";
const MENSAJE_BAJA =
  "Listo, no te vamos a enviar más mensajes por este medio. Si querés volver a recibirlos, escribinos.";
const API_POR_DEFECTO = "https://api.kapso.ai/meta/whatsapp/v24.0";
/** Una sola respuesta automática (o confirmación de baja) por cliente dentro de esta ventana (deslizante). */
const VENTANA_RESPUESTA_MS = 30 * 60 * 1000;

/** Del error de la base solo se registra el código y el mensaje: `details` puede traer la fila (nombre, teléfono). */
const errorSeguro = (error: unknown) => {
  const e = (error ?? {}) as { code?: unknown; message?: unknown };
  return { code: e.code ?? null, message: typeof e.message === "string" ? e.message.slice(0, 200) : null };
};

/** De una clave como `respuesta:7:5491122334455` solo se muestra el tipo: el resto lleva el teléfono. */
const tipoDeClave = (clave: string) => clave.split(":")[0];

const aviso = (evento: string, datos?: Record<string, unknown>) => console.error(evento, datos ?? {});

/**
 * Anota una clave de "esto ya lo hice". Devuelve true si es la primera vez y false si ya estaba.
 * Es atómico en la base (insert … on conflict do nothing): dos entregas simultáneas no pasan las dos.
 * Si la base no responde NO se asume que es nueva: es preferible no contestar a contestar dos veces.
 */
const esPrimeraVez = async (clave: string, evento: string, cuentaId: number | null): Promise<boolean> => {
  try {
    const { data, error } = await admin.rpc("kapso_entrega_registrar", {
      p_clave: clave,
      p_evento: evento,
      p_cuenta: cuentaId,
    });
    if (error) {
      console.error("kapso-webhook.idempotencia_fallida", { tipo: tipoDeClave(clave), error: errorSeguro(error) });
      return false;
    }
    return data === true;
  } catch (error) {
    console.error("kapso-webhook.idempotencia_fallida", { tipo: tipoDeClave(clave), error: errorSeguro(error) });
    return false;
  }
};

/** Suelta claves anotadas, para que un envío que falló se vuelva a intentar con el próximo mensaje. */
const soltar = async (claves: string[]) => {
  if (!claves.length) return;
  const { error } = await admin.from("kapso_entregas").delete().in("idempotency_key", claves);
  if (error) console.error("kapso-webhook.no_se_pudo_soltar", { cantidad: claves.length, error: errorSeguro(error) });
};

/**
 * Reserva el derecho a contestar (respuesta automática o confirmación de baja): una sola vez por cliente en una
 * ventana DESLIZANTE de 30 min desde el último envío. Primero se libera la reserva vencida (un solo DELETE
 * atómico) y después se anota; entre varios que compiten gana uno.
 */
const reservarVentana = async (clave: string, cuentaId: number): Promise<boolean> => {
  const corte = new Date(Date.now() - VENTANA_RESPUESTA_MS).toISOString();
  const { error } = await admin.from("kapso_entregas").delete().eq("idempotency_key", clave).lt("recibida_en", corte);
  if (error) console.error("kapso-webhook.ventana_no_liberada", { tipo: tipoDeClave(clave), error: errorSeguro(error) });
  return esPrimeraVez(clave, tipoDeClave(clave) === "baja" ? "confirmacion_baja" : "respuesta_automatica", cuentaId);
};

/** ¿Esta entrega ya se procesó entera? Ante un error, no: la base deduplica igual por wamid. */
const entregaYaProcesada = async (clave: string): Promise<boolean> => {
  try {
    const { data, error } = await admin
      .from("kapso_entregas")
      .select("idempotency_key")
      .eq("idempotency_key", clave)
      .maybeSingle();
    if (error) {
      console.error("kapso-webhook.entrega_no_leida", { error: errorSeguro(error) });
      return false;
    }
    return data !== null;
  } catch (error) {
    console.error("kapso-webhook.entrega_no_leida", { error: errorSeguro(error) });
    return false;
  }
};

/**
 * Cuenta dueña del número de Kapso (phone_number_id): el id, null si no hay cuenta vigente (la función de la
 * base ya descarta cuentas suspendidas o con la prueba vencida) o "error" si la base no respondió.
 */
const cuentaDelNumero = async (phoneNumberId: string): Promise<number | null | "error"> => {
  try {
    const { data, error } = await admin.rpc("whatsapp_numero_cuenta", { p_kapso_numero_id: phoneNumberId });
    if (error) {
      console.error("kapso-webhook.numero_no_leido", errorSeguro(error));
      return "error";
    }
    if (typeof data === "number") return data;

    // Atajo de un solo número, declarado de forma explícita en los secretos
    if (phoneNumberId && Deno.env.get("KAPSO_PHONE_NUMBER_ID") === phoneNumberId) {
      const fija = Number.parseInt(Deno.env.get("KAPSO_CUENTA_ID") ?? "", 10);
      if (Number.isFinite(fija)) return fija;
      const { data: principal, error: errorPrincipal } = await admin.rpc("cuenta_principal");
      if (errorPrincipal) {
        console.error("kapso-webhook.principal_no_leida", errorSeguro(errorPrincipal));
        return "error";
      }
      return typeof principal === "number" ? principal : null;
    }
    return null;
  } catch (error) {
    console.error("kapso-webhook.numero_no_leido", errorSeguro(error));
    return "error";
  }
};

/**
 * La respuesta automática configurada por la empresa (`whatsapp_mensajes`), o null si no hay o no se pudo leer.
 * Un error de lectura NUNCA frena el procesamiento: se contesta como siempre.
 */
const configuracionDeRespuesta = async (cuentaId: number): Promise<unknown> => {
  try {
    const { data, error } = await admin
      .from("whatsapp_mensajes")
      .select("activo, bienvenida, fuera_de_horario, usa_horario, horarios, zona_horaria")
      .eq("cuenta_id", cuentaId)
      .maybeSingle();
    if (error) {
      console.error("kapso-webhook.mensajes_no_leidos", errorSeguro(error));
      return null;
    }
    return data ?? null;
  } catch (error) {
    console.error("kapso-webhook.mensajes_no_leidos", errorSeguro(error));
    return null;
  }
};

/** El secreto o la clave propios del número (`NOMBRE_<phone_number_id>`); si no tiene, el general. */
const delNumero = (nombre: string, phoneNumberId: string): string =>
  (/^\d+$/.test(phoneNumberId) ? Deno.env.get(`${nombre}_${phoneNumberId}`) : "") || Deno.env.get(nombre) || "";

/** Contesta por la API de Kapso. Un solo reintento si hay un envío en curso (409) o tope por minuto (429). */
const enviarTexto = async (phoneNumberId: string, telefono: string, texto: string): Promise<boolean> => {
  const apiKey = delNumero("KAPSO_API_KEY", phoneNumberId);
  if (!apiKey) {
    console.warn("kapso-webhook.sin_api_key: se registra el mensaje pero no se contesta");
    return false;
  }
  const base = (Deno.env.get("KAPSO_API_URL") ?? API_POR_DEFECTO).replace(/\/$/, "");
  const cuerpo = JSON.stringify({ messaging_product: "whatsapp", to: telefono, type: "text", text: { body: texto } });

  for (let intento = 1; intento <= 2; intento++) {
    let r: Response;
    try {
      r = await fetch(`${base}/${phoneNumberId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
        body: cuerpo,
        // Un envío colgado no frena al resto del lote
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      // Red cortada o timeout: se cuenta como no enviado, sin tirar abajo el procesamiento
      console.error("kapso-webhook.envio_sin_respuesta", { intento });
      return false;
    }
    if (r.ok) return true;
    if (intento === 1 && (r.status === 409 || r.status === 429)) {
      const espera = Math.min(Number(r.headers.get("Retry-After")) || 1.5, 3) * 1000;
      await new Promise((res) => setTimeout(res, espera));
      continue;
    }
    // Estado y código (402 waba_access_lost = Kapso pausó los envíos por facturación). Nunca el texto del
    // cuerpo: Meta a veces repite el número de destino. No se reintenta: contestar() suelta la ventana y el
    // próximo mensaje de esa persona vuelve a probar una sola vez.
    const codigo = codigoDeError(await r.text().catch(() => ""));
    console.error("kapso-webhook.envio_fallido", { status: r.status, codigo });
    return false;
  }
  return false;
};

/** Guarda el mensaje (cliente + nota). La base es idempotente por wamid: un reintento da «duplicado». */
const registrarMensaje = async (cuentaId: number, m: MensajeEntrante): Promise<Registro> => {
  try {
    const { data, error } = await admin.rpc("kapso_registrar_mensaje", {
      p_cuenta: cuentaId,
      p_telefono: m.telefono,
      p_nombre: m.nombre,
      p_texto: m.texto,
      p_wamid: m.wamid,
      p_fecha: m.fecha,
    });
    if (error) {
      console.error("kapso-webhook.registro_fallido", { error: errorSeguro(error) });
      return "error";
    }
    const duplicado = (data as { duplicado?: unknown } | null)?.duplicado;
    if (duplicado === true) return "duplicado";
    if (duplicado === false) return "nuevo";
    console.error("kapso-webhook.registro_respuesta_inesperada");
    return "error";
  } catch (error) {
    console.error("kapso-webhook.registro_fallido", { error: errorSeguro(error) });
    return "error";
  }
};

/** Marca al cliente «No enviar WhatsApp» en la base (etiqueta + nota). */
const marcarBaja = async (cuentaId: number, telefono: string, limite: number): Promise<boolean> => {
  // La función de la base es idempotente: se reintenta una vez (si queda tiempo) porque perder una baja es lo más grave
  for (let intento = 1; intento <= 2; intento++) {
    if (intento === 2 && Date.now() > limite) break;
    try {
      const { data, error } = await admin.rpc("kapso_marcar_baja", { p_cuenta: cuentaId, p_telefono: telefono });
      if (!error) {
        if (data !== true) console.error("kapso-webhook.baja_sin_marcar");
        return data === true;
      }
      console.error("kapso-webhook.baja_fallida", { intento, error: errorSeguro(error) });
    } catch (error) {
      console.error("kapso-webhook.baja_fallida", { intento, error: errorSeguro(error) });
    }
  }
  return false;
};

Deno.serve(async (req) => {
  const inicio = Date.now();
  if (req.method === "OPTIONS") return responder("ok", 200);
  if (req.method !== "POST") return responder("method not allowed", 405);

  // Un cuerpo enorme sin autenticar solo consume memoria: los webhooks de Kapso pesan unos pocos KB
  const largo = Number(req.headers.get("content-length") ?? 0);
  if (largo > 1_000_000) return responder("payload too large", 413);

  // La firma se calcula sobre los bytes crudos: se leen UNA vez y no se re-serializan.
  const crudo = new Uint8Array(await req.arrayBuffer());
  const cuerpo = new TextDecoder().decode(crudo);
  const secreto = delNumero("KAPSO_WEBHOOK_SECRET", numeroDeLaEntrega(cuerpo));
  if (!secreto) {
    // Falta configurar el secreto: no se puede autenticar a nadie. Kapso va a reintentar.
    console.error("kapso-webhook.sin_secreto: falta KAPSO_WEBHOOK_SECRET");
    return responder("server misconfigured", 500);
  }
  const firma = req.headers.get("X-Webhook-Signature");
  if (!(await firmaValida(crudo, firma, secreto))) {
    console.warn("kapso-webhook.firma_invalida", { conFirma: !!firma });
    return responder("invalid signature", 401);
  }

  const evento = req.headers.get("X-Webhook-Event") ?? "desconocido";
  const idempotencia = req.headers.get("X-Idempotency-Key") ?? "";
  const version = req.headers.get("X-Webhook-Payload-Version") ?? "";

  let resultado: ResultadoRegistro;
  try {
    const { mensajes: leidos, descartados } = leerEntrega(evento, cuerpo, Date.now());
    // En un lote con números mezclados, la firma general no alcanza para un número que tiene secreto propio
    const mensajes = leidos.filter((m) => delNumero("KAPSO_WEBHOOK_SECRET", m.phoneNumberId) === secreto);
    if (!mensajes.length) {
      // Estados (sent, delivered, read, failed) y conversaciones llegan siempre: no es un error
      console.log("kapso-webhook.ignorado", { evento, version, motivos: descartados.slice(0, 3) });
      return responder("ok", 200);
    }
    resultado = await registrarEntrega(mensajes, idempotencia, inicio + PRESUPUESTO_MS, {
      entregaYaProcesada,
      anotarEntrega: async (clave) => {
        await esPrimeraVez(clave, evento, null);
      },
      cuentaDelNumero,
      registrarMensaje,
      marcarBaja,
      ahora: Date.now,
      aviso,
    });
  } catch (error) {
    console.error("kapso-webhook.proceso_fallido", { evento, error: errorSeguro(error) });
    return responder("error", 500);
  }

  // Los envíos van en segundo plano. Lo ya guardado se contesta aunque la entrega falle: el reintento lo ve
  // como duplicado y no lo contesta otra vez. Con KAPSO_RESPUESTA_AUTOMATICA=no no se envía nada.
  if (
    Deno.env.get("KAPSO_RESPUESTA_AUTOMATICA") !== "no" &&
    (resultado.bajas.length > 0 || resultado.conversaciones.length > 0)
  ) {
    EdgeRuntime.waitUntil(
      contestar(
        resultado,
        { reservarVentana, soltar, configuracion: configuracionDeRespuesta, enviar: enviarTexto, aviso },
        {
          textoPorDefecto: Deno.env.get("KAPSO_MENSAJE_BIENVENIDA")?.trim() || MENSAJE_BIENVENIDA_POR_DEFECTO,
          mensajeBaja: MENSAJE_BAJA,
          ahora: new Date(),
        },
      ).catch((error) => console.error("kapso-webhook.respuesta_fallida", errorSeguro(error))),
    );
  }

  if (resultado.status === 500) {
    console.error("kapso-webhook.entrega_fallida: Kapso la va a reintentar", { evento, ms: Date.now() - inicio });
    return responder("error", 500);
  }
  return responder("ok", 200);
});
