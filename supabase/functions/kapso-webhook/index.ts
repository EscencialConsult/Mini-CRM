// Edge Function `kapso-webhook`: recibe los webhooks de Kapso (WhatsApp).
//   POST  → entrega de Kapso (evento en `X-Webhook-Event`, firma en `X-Webhook-Signature`)
//   OPTIONS → 200 (CORS)
// Kapso no manda token de Supabase: se publica sin verificación de JWT y cada entrega se
// autentica con la firma HMAC-SHA256 del cuerpo, calculada con el secreto `KAPSO_WEBHOOK_SECRET`.
// Es UN solo secreto para todos los números: los webhooks de cada número se crean con el mismo.
// Kapso exige un 200 en menos de 10 segundos (si no, reintenta a los 10 y a los 40 s):
// se responde enseguida y el procesamiento sigue en segundo plano.
//
// Qué hace con un mensaje del cliente (`whatsapp.message.received`):
//   1. Descarta todo lo que no sea un mensaje entrante (ver `mensaje.ts`): así el bot nunca
//      se contesta a sí mismo cuando le llegan los eventos de lo que él mismo envió.
//   2. No procesa dos veces lo mismo: por entrega (X-Idempotency-Key) y por mensaje (wamid).
//   3. Busca o crea el cliente de la cuenta dueña del número y guarda el mensaje como nota.
//      Una cuenta suspendida o con la prueba vencida no registra ni contesta.
//   4. Contesta UNA vez por cliente cada 30 minutos (no una por mensaje ni por reintento).
//   5. Si el cliente escribe BAJA, STOP o similar, lo marca «No enviar WhatsApp» (las difusiones
//      lo excluyen) y le confirma la baja.
//
// Secretos (se cargan con `npx supabase secrets set`; los valores NO se pegan en ningún chat):
//   KAPSO_WEBHOOK_SECRET   obligatorio  secreto de firma del webhook
//   KAPSO_API_KEY          para contestar (sin ella solo registra)
//   KAPSO_RESPUESTA_AUTOMATICA=no   apaga la respuesta automática (solo registra)
//   KAPSO_MENSAJE_BIENVENIDA        texto de la respuesta automática
//   KAPSO_API_URL          opcional, por defecto https://api.kapso.ai/meta/whatsapp/v24.0
//   KAPSO_PHONE_NUMBER_ID + KAPSO_CUENTA_ID   atajo de un solo número: si el número no está en
//                          `whatsapp_numeros`, se asigna a esa cuenta (sin KAPSO_CUENTA_ID, la principal)
//
// Despliegue:
//   npx supabase functions deploy kapso-webhook --project-ref dzabqnznnotkztrdextl --use-api --no-verify-jwt
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { firmaValida } from "./firma.ts";
import { agruparPorCliente, leerEntrega, pideBaja, type MensajeEntrante } from "./mensaje.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "content-type, x-webhook-event, x-webhook-signature, x-idempotency-key, x-webhook-payload-version, x-webhook-batch, x-batch-size",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const admin = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const responder = (cuerpo: string, status: number) =>
  new Response(cuerpo, { status, headers: { "Content-Type": "text/plain; charset=utf-8", ...corsHeaders } });

const MENSAJE_BIENVENIDA_POR_DEFECTO =
  "¡Hola! Recibimos tu mensaje. En breve te responde alguien del equipo.";
const MENSAJE_BAJA =
  "Listo, no te vamos a enviar más mensajes por este medio. Si querés volver a recibirlos, escribinos.";
const API_POR_DEFECTO = "https://api.kapso.ai/meta/whatsapp/v24.0";
/** Una sola respuesta automática por cliente dentro de esta ventana (deslizante). */
const VENTANA_RESPUESTA_MS = 30 * 60 * 1000;

interface Entrega {
  evento: string;
  idempotencia: string;
  version: string;
  cuerpo: string;
}

/** Del error de la base solo se registra el código y el mensaje: `details` puede traer la fila (nombre, teléfono). */
const errorSeguro = (error: unknown) => {
  const e = (error ?? {}) as { code?: unknown; message?: unknown };
  return { code: e.code ?? null, message: typeof e.message === "string" ? e.message.slice(0, 200) : null };
};

/** De una clave como `respuesta:7:5491122334455` solo se muestra el tipo: el resto lleva el teléfono. */
const tipoDeClave = (clave: string) => clave.split(":")[0];

/**
 * Anota una clave de "esto ya lo hice". Devuelve true si es la primera vez y false si ya estaba.
 * Es atómico en la base (insert … on conflict do nothing): dos entregas simultáneas no pasan las dos.
 * Si la base no responde NO se asume que es nueva: es preferible no contestar a contestar dos veces.
 */
const esPrimeraVez = async (clave: string, evento: string, cuentaId: number | null): Promise<boolean> => {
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
};

/** Suelta claves anotadas, para que un mensaje que no se pudo registrar pueda reprocesarse. */
const soltar = async (claves: string[]) => {
  if (!claves.length) return;
  const { error } = await admin.from("kapso_entregas").delete().in("idempotency_key", claves);
  if (error) console.error("kapso-webhook.no_se_pudo_soltar", { cantidad: claves.length, error: errorSeguro(error) });
};

/**
 * Reserva el derecho a contestar a este cliente: una sola vez por ventana DESLIZANTE (30 min
 * desde la última respuesta, no desde un corte fijo del reloj). Primero se libera la reserva
 * vencida (un solo DELETE atómico) y después se anota; entre varios que compiten gana uno.
 */
const reservarRespuesta = async (clave: string, cuentaId: number): Promise<boolean> => {
  const corte = new Date(Date.now() - VENTANA_RESPUESTA_MS).toISOString();
  const { error } = await admin.from("kapso_entregas").delete().eq("idempotency_key", clave).lt("recibida_en", corte);
  if (error) console.error("kapso-webhook.ventana_no_liberada", { error: errorSeguro(error) });
  return esPrimeraVez(clave, "respuesta_automatica", cuentaId);
};

/**
 * Cuenta dueña del número de Kapso (phone_number_id). Sin número conocido no se escribe nada.
 * La función de la base ya descarta cuentas suspendidas o con la prueba vencida.
 */
const cuentaDelNumero = async (phoneNumberId: string): Promise<number | null> => {
  const { data, error } = await admin.rpc("whatsapp_numero_cuenta", { p_kapso_numero_id: phoneNumberId });
  if (error) {
    console.error("kapso-webhook.numero_no_leido", errorSeguro(error));
    return null;
  }
  if (typeof data === "number") return data;

  // Atajo de un solo número, declarado de forma explícita en los secretos
  if (phoneNumberId && Deno.env.get("KAPSO_PHONE_NUMBER_ID") === phoneNumberId) {
    const fija = Number.parseInt(Deno.env.get("KAPSO_CUENTA_ID") ?? "", 10);
    if (Number.isFinite(fija)) return fija;
    const { data: principal } = await admin.rpc("cuenta_principal");
    return typeof principal === "number" ? principal : null;
  }
  return null;
};

/** Contesta por la API de Kapso. Un solo reintento si hay un envío en curso (409) o tope por minuto (429). */
const enviarTexto = async (phoneNumberId: string, telefono: string, texto: string): Promise<boolean> => {
  const apiKey = Deno.env.get("KAPSO_API_KEY");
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
    // Solo el estado: el cuerpo del error de Meta a veces repite el número de destino
    console.error("kapso-webhook.envio_fallido", { status: r.status });
    return false;
  }
  return false;
};

/** Guarda el mensaje (cliente + nota). Devuelve true solo si es un mensaje nuevo para la cuenta. */
const registrarMensaje = async (cuentaId: number, m: MensajeEntrante): Promise<boolean> => {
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
    return false;
  }
  // La función devuelve un objeto: lo que importa es que NO sea un duplicado
  return (data as { duplicado?: boolean } | null)?.duplicado === false;
};

/** Marca al cliente «No enviar WhatsApp» en la base (etiqueta + nota). */
const marcarBaja = async (cuentaId: number, telefono: string): Promise<boolean> => {
  // La función de la base es idempotente: se reintenta una vez porque perder una baja es lo más grave
  for (let intento = 1; intento <= 2; intento++) {
    const { data, error } = await admin.rpc("kapso_marcar_baja", { p_cuenta: cuentaId, p_telefono: telefono });
    if (!error) return data === true;
    console.error("kapso-webhook.baja_fallida", { intento, error: errorSeguro(error) });
  }
  return false;
};

/**
 * Procesa una entrega ya autenticada. Corre después de haber respondido 200: un error acá
 * solo se registra, nunca vuelve a Kapso (reintentaría una entrega que ya recibimos).
 */
const procesar = async ({ evento, idempotencia, version, cuerpo }: Entrega) => {
  const reservadas: string[] = [];
  try {
    const { mensajes, descartados } = leerEntrega(evento, cuerpo, Date.now());
    if (!mensajes.length) {
      // Estados (sent, delivered, read, failed) y conversaciones llegan siempre: no es un error
      console.log("kapso-webhook.ignorado", { evento, version, motivos: descartados.slice(0, 3) });
      return;
    }

    // 1) La misma entrega no se procesa dos veces (los reintentos de Kapso traen la misma clave)
    const claveEntrega = `entrega:${idempotencia}`;
    if (idempotencia) {
      if (!(await esPrimeraVez(claveEntrega, evento, null))) {
        console.log("kapso-webhook.entrega_repetida");
        return;
      }
      reservadas.push(claveEntrega);
    }

    // 2) Ni el mismo mensaje, aunque llegue por otra entrega (por ejemplo, dos webhooks en el mismo número)
    const nuevos: MensajeEntrante[] = [];
    for (const m of mensajes) {
      const clave = `recibido:${m.wamid}`;
      if (await esPrimeraVez(clave, evento, null)) {
        nuevos.push(m);
        reservadas.push(clave);
      }
    }
    if (!nuevos.length) {
      console.log("kapso-webhook.mensajes_repetidos", { cantidad: mensajes.length });
      return;
    }

    // 3) Cada mensaje queda como nota en el cliente de SU cuenta (un lote nunca mezcla cuentas)
    const cuentas = new Map<string, number | null>();
    const registrados: { cuentaId: number; mensaje: MensajeEntrante }[] = [];
    // Todos los que tienen cuenta y teléfono, estuvieran o no ya guardados: una baja se procesa siempre
    const atendibles: { cuentaId: number; mensaje: MensajeEntrante }[] = [];
    const fallidos: string[] = [];
    for (const m of nuevos) {
      if (!cuentas.has(m.phoneNumberId)) cuentas.set(m.phoneNumberId, await cuentaDelNumero(m.phoneNumberId));
      const cuentaId = cuentas.get(m.phoneNumberId) ?? null;
      if (cuentaId === null) {
        console.error("kapso-webhook.numero_sin_cuenta_vigente");
        fallidos.push(`recibido:${m.wamid}`);
        continue;
      }
      if (!m.telefono) {
        // Cliente con username de WhatsApp: llega solo el BSUID y el CRM todavía no lo guarda
        console.warn("kapso-webhook.sin_telefono", { conBsuid: !!m.bsuid });
        continue;
      }
      try {
        atendibles.push({ cuentaId, mensaje: m });
        if (await registrarMensaje(cuentaId, m)) registrados.push({ cuentaId, mensaje: m });
        else if (!pideBaja(m.texto)) fallidos.push(`recibido:${m.wamid}`);
      } catch (error) {
        // Un mensaje que falla no frena a los siguientes del lote
        console.error("kapso-webhook.mensaje_fallido", errorSeguro(error));
        fallidos.push(`recibido:${m.wamid}`);
      }
    }

    // Lo que no se pudo guardar se suelta para poder reprocesarlo (Kapso no reintenta: ya se le dio 200)
    if (fallidos.length) {
      await soltar([...fallidos, ...(idempotencia ? [claveEntrega] : [])]);
    }

    // Con KAPSO_RESPUESTA_AUTOMATICA=no no se contesta nada, pero la baja se marca igual
    const contestar = Deno.env.get("KAPSO_RESPUESTA_AUTOMATICA") !== "no";

    // 4) Pedidos de baja: se marca al cliente y se le confirma. Se mira TODO mensaje de baja, también uno que
    // ya estaba guardado (por ejemplo, si un intento anterior falló antes de marcarla): la base es idempotente
    const conversaciones: { cuentaId: number; mensaje: MensajeEntrante }[] = [];
    for (const r of atendibles) {
      if (!pideBaja(r.mensaje.texto)) continue;
      try {
        const hecha = await marcarBaja(r.cuentaId, r.mensaje.telefono);
        if (hecha && contestar) await enviarTexto(r.mensaje.phoneNumberId, r.mensaje.telefono, MENSAJE_BAJA);
        if (!hecha) console.error("kapso-webhook.baja_sin_marcar");
      } catch (error) {
        console.error("kapso-webhook.baja_con_error", errorSeguro(error));
      }
    }
    for (const r of registrados) if (!pideBaja(r.mensaje.texto)) conversaciones.push(r);
    if (!contestar) return;

    // 5) Una sola respuesta automática por cliente cada 30 minutos desde la última
    const texto = Deno.env.get("KAPSO_MENSAJE_BIENVENIDA")?.trim() || MENSAJE_BIENVENIDA_POR_DEFECTO;
    const porCliente = agruparPorCliente(conversaciones.map((c) => c.mensaje));
    for (const [, grupo] of porCliente) {
      const ultimo = grupo[grupo.length - 1];
      const cuentaId = conversaciones.find((c) => c.mensaje === ultimo)!.cuentaId;
      const clave = `respuesta:${cuentaId}:${ultimo.telefono}`;
      try {
        if (!(await reservarRespuesta(clave, cuentaId))) continue;
        // Si el envío falla se suelta la reserva: el próximo mensaje del cliente vuelve a intentarlo
        if (!(await enviarTexto(ultimo.phoneNumberId, ultimo.telefono, texto))) await soltar([clave]);
      } catch (error) {
        console.error("kapso-webhook.respuesta_fallida", errorSeguro(error));
        await soltar([clave]).catch(() => undefined);
      }
    }
  } catch (error) {
    console.error("kapso-webhook.proceso_fallido", { evento, error: errorSeguro(error) });
    // Algo inesperado: se sueltan las claves de esta entrega para no dar por visto lo que no se atendió
    await soltar(reservadas).catch(() => undefined);
  }
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return responder("ok", 200);
  if (req.method !== "POST") return responder("method not allowed", 405);

  const secreto = Deno.env.get("KAPSO_WEBHOOK_SECRET") ?? "";
  if (!secreto) {
    // Falta configurar el secreto: no se puede autenticar a nadie. Kapso va a reintentar.
    console.error("kapso-webhook.sin_secreto: falta KAPSO_WEBHOOK_SECRET");
    return responder("server misconfigured", 500);
  }

  // Un cuerpo enorme sin autenticar solo consume memoria: los webhooks de Kapso pesan unos pocos KB
  const largo = Number(req.headers.get("content-length") ?? 0);
  if (largo > 1_000_000) return responder("payload too large", 413);

  // La firma se calcula sobre los bytes crudos: se leen UNA vez y no se re-serializan.
  const crudo = new Uint8Array(await req.arrayBuffer());
  const firma = req.headers.get("X-Webhook-Signature");
  if (!(await firmaValida(crudo, firma, secreto))) {
    console.warn("kapso-webhook.firma_invalida", { conFirma: !!firma });
    return responder("invalid signature", 401);
  }

  const entrega: Entrega = {
    evento: req.headers.get("X-Webhook-Event") ?? "desconocido",
    idempotencia: req.headers.get("X-Idempotency-Key") ?? "",
    version: req.headers.get("X-Webhook-Payload-Version") ?? "",
    cuerpo: new TextDecoder().decode(crudo),
  };

  // Responde 200 ya y sigue procesando en segundo plano
  EdgeRuntime.waitUntil(procesar(entrega));
  return responder("ok", 200);
});
