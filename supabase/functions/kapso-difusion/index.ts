// Edge Function `kapso-difusion`: difusiones (envío masivo) de WhatsApp por las Broadcasts de Kapso.
// Pueden usarla los administradores de la cuenta y los vendedores a quienes un administrador les cedió el módulo
// «difusiones» (la cuenta además tiene que tenerlo activado). Ver DIFUSION.md (decisión, consentimiento y tablas).
// Contrato (igual que `users` y `cuentas`): éxito → { data: … }; error → { message, code } con el HTTP que corresponde.
//   POST { accion: "plantillas", numero_id? }
//        → { data: { numero_id, plantillas: [{ id, nombre, idioma, categoria, cuerpo, variables[], formato, compatible, motivo_incompatible? }] } }
//   POST { accion?: "enviar", nombre, plantilla_id, cliente_ids[], parametros?, numero_id?, simular? }
//        → filtra por consentimiento, normaliza teléfonos, crea la broadcast, agrega destinatarios y la inicia
//          (con `simular: true` no manda nada: devuelve a cuántos saldría, por qué se excluye al resto y muestras)
//   POST { accion: "estado",  id }   → métricas de la difusión (id = el de la tabla `difusiones`)
//   POST { accion: "detener", id }   → corta el envío (los pendientes quedan sin enviar; no se puede reanudar)
//   POST { accion: "estado_envios" } → { data: EstadoEnvios } (difusion.ts): próxima hora disponible y tope diario
//
// Ritmo (para que Meta no castigue el número): una difusión cada KAPSO_DIFUSION_INTERVALO_MIN por cuenta. Antes
// de eso «enviar» responde 429 { code: "too_soon", message, disponible_en }. Dos envíos simultáneos no pasan los
// dos: el turno se reserva con una inserción atómica en `kapso_entregas` (ver claveDeTurno en difusion.ts).
//
// La cuenta, el número de envío y la lista de destinatarios NUNCA salen del pedido sin verificarse:
//   - la cuenta es la del JWT; los clientes se leen filtrados por esa cuenta (la clave de servicio no pasa por RLS);
//   - el número sale de `whatsapp_numeros` de esa cuenta (no se acepta un phone_number_id cualquiera);
//   - solo se manda a clientes con la etiqueta «Acepta WhatsApp» y sin «No enviar WhatsApp».
//
// Secretos:
//   KAPSO_API_KEY            obligatorio (el mismo de kapso-webhook; no va en el chat ni en archivos)
//   KAPSO_API_KEY_<phone_number_id>   la de un número que está en otro proyecto de Kapso
//   KAPSO_PLATFORM_URL       opcional, por defecto https://api.kapso.ai/platform/v1
//   KAPSO_API_URL            opcional, por defecto https://api.kapso.ai/meta/whatsapp/v24.0 (plantillas; el mismo que usa kapso-webhook)
//   KAPSO_DIFUSION_MAX       opcional, tope de destinatarios por envío (por defecto 50)
//   KAPSO_DIFUSION_MAX_DIA   opcional, tope de mensajes por cuenta cada 24 h (por defecto 250: el TIER_250 de Meta)
//   KAPSO_DIFUSION_INTERVALO_MIN  opcional, minutos entre difusiones de una cuenta (por defecto 15, máximo 1440)
//
// Despliegue (NO hecho; lo decide Pedro): npx supabase functions deploy kapso-difusion --use-api
// (con verificación de JWT: acá sí llega un token de usuario).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  bloqueoDeEnvio,
  claveDeTurno,
  type ClienteDifusion,
  type EstadoEnvios,
  estadoEnvios,
  type FilaRitmo,
  contarConConsentimiento,
  contarMotivos,
  denegacionDifusiones,
  esErrorDeAdministrador,
  esResultadoIncierto,
  resolverEstado,
  telefonosDeBaja,
  traducirErrorKapso,
  codigoDeErrorKapso,
  ETIQUETA_ACEPTA,
  ETIQUETA_BAJA,
  leerParametros,
  MENSAJE_TURNO_OCUPADO,
  disponibleTrasTurnoOcupado,
  muestrasDeMensajes,
  normalizarNombre,
  ordenarPlantillas,
  type PlantillaResumen,
  resumirPlantilla,
  seleccionarDestinatarios,
  validarParametrosDePlantilla,
} from "./difusion.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const admin = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string,
    /** Campos extra del cuerpo de error (p. ej. `disponible_en` de too_soon). */
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const respond = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });

// Mismo contrato que las funciones `users` y `cuentas`: éxito → { data }, error → { message, code }
const responderOk = (data: unknown) => respond(200, { data });
const responderError = (status: number, message: string, code: string, extra: Record<string, unknown> = {}) =>
  respond(status, { ...extra, message, code });

const texto = (valor: unknown) => (typeof valor === "string" ? valor.trim() : "");
const entero = (valor: unknown, porDefecto: number) => {
  const n = Number.parseInt(String(valor ?? ""), 10);
  return Number.isFinite(n) && n > 0 ? n : porDefecto;
};

interface Actor {
  id: string;
  cuenta_id: number;
}

/**
 * JWT del llamador → usuario activo de una cuenta activa y vigente que tiene el módulo «difusiones», y que es
 * administrador o tiene ese módulo cedido en `usuarios.modulos`.
 */
const exigirUsuarioConDifusiones = async (req: Request): Promise<Actor> => {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Falta la sesión", "no_session");
  const { data: auth, error: authError } = await admin.auth.getUser(token);
  if (authError || !auth.user) throw new HttpError(401, "Sesión inválida", "invalid_session");

  // Un error de lectura (base caída, timeout) no es una falta de permiso: se pide reintentar
  const noVerificada = () =>
    new HttpError(503, "No se pudo verificar tu cuenta, probá de nuevo", "account_check_failed");

  const { data: perfil, error: errorPerfil } = await admin
    .from("usuarios")
    .select("id, cuenta_id, rol, activo, modulos")
    .eq("id", auth.user.id)
    .maybeSingle<{ id: string; cuenta_id: number; rol: string; activo: boolean; modulos: string[] | null }>();
  if (errorPerfil) {
    console.error("kapso-difusion.perfil_no_leido", { code: errorPerfil.code ?? null });
    throw noVerificada();
  }
  if (!perfil || !perfil.activo) {
    throw new HttpError(403, "No tenés permiso para hacer difusiones: pedíselo a un administrador", "not_allowed");
  }

  const { data: cuenta, error: errorCuenta } = await admin
    .from("cuentas")
    .select("*")
    .eq("id", perfil.cuenta_id)
    .maybeSingle<{ id: number; activa: boolean; modulos: string[]; prueba_hasta?: string | null }>();
  if (errorCuenta) {
    console.error("kapso-difusion.cuenta_no_leida", { code: errorCuenta.code ?? null });
    throw noVerificada();
  }
  if (!cuenta) throw new HttpError(403, "La cuenta no existe", "no_account");
  if (!cuenta.activa) throw new HttpError(403, "La cuenta está suspendida", "account_suspended");
  if (cuenta.prueba_hasta && Date.parse(cuenta.prueba_hasta) <= Date.now()) {
    throw new HttpError(403, "La prueba gratis de la cuenta terminó", "trial_ended");
  }
  // El módulo lo activa la plataforma por cuenta; dentro de la cuenta, el administrador lo tiene siempre (como
  // tiene_modulo()) y un vendedor solo si se lo cedieron. Esta función usa la clave de servicio: no pasa por la base.
  const denegado = denegacionDifusiones(perfil, cuenta.modulos);
  if (denegado === "module_missing") {
    throw new HttpError(403, "Las difusiones no están activadas en tu cuenta", "module_missing");
  }
  if (denegado) {
    throw new HttpError(403, "No tenés permiso para hacer difusiones: pedíselo a un administrador", "not_allowed");
  }
  return { id: perfil.id, cuenta_id: perfil.cuenta_id };
};

// ---- Kapso ------------------------------------------------------------------------------------

/**
 * `platform`: broadcasts y números (…/platform/v1). `meta`: plantillas y mensajes (…/meta/whatsapp/v24.0).
 * `numero` es el phone_number_id: si es de otro proyecto de Kapso tiene su clave en `KAPSO_API_KEY_<id>`.
 */
const kapso = async (
  numero: string,
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
  api: "platform" | "meta" = "platform",
) => {
  const apiKey = (/^\d+$/.test(numero) ? Deno.env.get(`KAPSO_API_KEY_${numero}`) : "") || Deno.env.get("KAPSO_API_KEY");
  if (!apiKey) throw new HttpError(503, "Falta configurar KAPSO_API_KEY en el servidor", "kapso_not_configured");
  const base = (
    api === "platform"
      ? (Deno.env.get("KAPSO_PLATFORM_URL") ?? "https://api.kapso.ai/platform/v1")
      : (Deno.env.get("KAPSO_API_URL") ?? "https://api.kapso.ai/meta/whatsapp/v24.0")
  ).replace(/\/+$/, "");
  // Si la red se corta no se sabe si Kapso llegó a recibir el pedido: lo distingue el código `kapso_network`
  let bruto = "";
  let r: Response;
  try {
    r = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
      // Sin tope, un Kapso colgado dejaría la función esperando hasta que la corte la plataforma. Cortar por
      // tiempo es igual a cortar la red: no se sabe si el pedido llegó (kapso_network → result_unknown)
      signal: AbortSignal.timeout(20_000),
    });
    bruto = await r.text();
  } catch {
    console.error("kapso-difusion.kapso_red", { metodo, api });
    throw new HttpError(502, "No se pudo conectar con Kapso. Probá de nuevo en unos minutos", "kapso_network");
  }
  let json: Record<string, unknown> = {};
  try {
    json = bruto ? JSON.parse(bruto) : {};
  } catch {
    // respuesta no JSON: queda solo en el registro
  }
  if (!r.ok) {
    // Solo el código (Kapso o Meta), nunca el texto: puede repetir el teléfono del destinatario
    const error = traducirErrorKapso(r.status, json);
    console.error("kapso-difusion.kapso_error", { metodo, api, status: r.status, codigo: codigoDeErrorKapso(json) });
    throw new HttpError(error.status, error.message, error.code);
  }
  return json;
};

// ---- Base -------------------------------------------------------------------------------------

/**
 * Ids de las etiquetas de consentimiento y de baja en el catálogo de la cuenta. Como en
 * `clientes_marcar_acepta_whatsapp`, pueden coincidir varias (nombres que solo difieren en tildes o espacios): la de
 * consentimiento es la de menor id y las de baja son TODAS, ordenadas por id.
 */
const leerEtiquetas = async (cuentaId: number) => {
  const { data, error } = await admin.from("etiquetas").select("id, nombre").eq("cuenta_id", cuentaId).order("id");
  if (error) throw new HttpError(500, "No se pudieron leer las etiquetas", "tags_failed");
  const coinciden = (nombre: string): number[] =>
    ((data ?? []) as { id: number; nombre: string }[])
      .filter((e) => normalizarNombre(e.nombre) === normalizarNombre(nombre))
      .map((e) => e.id)
      .sort((a, b) => a - b);
  return { acepta: (coinciden(ETIQUETA_ACEPTA)[0] ?? null) as number | null, baja: coinciden(ETIQUETA_BAJA) };
};

/**
 * Teléfonos de TODOS los clientes de la cuenta con alguna etiqueta de baja (pedidos o no), de a mil. La baja del
 * webhook marca una sola ficha por teléfono: si la misma persona tiene otra ficha con ese número, hay que
 * excluirla también. Si no se puede leer, no se envía nada (mejor no mandar que mandarle a quien pidió la baja).
 */
const leerTelefonosEnBaja = async (cuentaId: number, idsBaja: readonly number[]): Promise<Set<string>> => {
  const telefonos = new Set<string>();
  if (!idsBaja.length) return telefonos;
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await admin
      .from("clientes")
      .select("id, telefono")
      .eq("cuenta_id", cuentaId)
      .overlaps("etiquetas", [...idsBaja])
      .order("id")
      .range(desde, desde + 999);
    if (error) throw new HttpError(500, "No se pudieron leer las bajas", "unsubscribed_failed");
    for (const telefono of telefonosDeBaja((data ?? []) as { telefono: string | null }[])) telefonos.add(telefono);
    if ((data?.length ?? 0) < 1000) return telefonos;
  }
};

const leerClientes = async (cuentaId: number, ids: number[]): Promise<ClienteDifusion[]> => {
  const salida: ClienteDifusion[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await admin
      .from("clientes")
      .select("id, tipo, nombre, apellido, razon_social, telefono, estado, etiquetas")
      .eq("cuenta_id", cuentaId) // la clave de servicio no pasa por RLS: el filtro de cuenta es obligatorio
      .in("id", ids.slice(i, i + 200));
    if (error) throw new HttpError(500, "No se pudieron leer los clientes", "clients_failed");
    salida.push(...((data ?? []) as ClienteDifusion[]));
  }
  return salida;
};

/** Número de envío de la cuenta: el único activo, o el pedido (siempre verificado contra la cuenta). */
const numeroDeLaCuenta = async (cuentaId: number, numeroId: unknown) => {
  const { data, error } = await admin
    .from("whatsapp_numeros")
    .select("id, numero, kapso_numero_id")
    .eq("cuenta_id", cuentaId)
    .eq("activo", true)
    .not("kapso_numero_id", "is", null);
  if (error) throw new HttpError(500, "No se pudo leer el número de WhatsApp", "number_failed");
  const numeros = (data ?? []) as { id: number; numero: string; kapso_numero_id: string }[];
  if (!numeros.length) throw new HttpError(409, "La cuenta no tiene un número de WhatsApp conectado", "no_number");
  if (numeroId === undefined || numeroId === null) {
    if (numeros.length > 1) throw new HttpError(400, "La cuenta tiene varios números: indicá «numero_id»", "number_required");
    return numeros[0];
  }
  const elegido = numeros.find((n) => n.id === Number(numeroId));
  if (!elegido) throw new HttpError(404, "Ese número no es de la cuenta", "number_not_found");
  return elegido;
};

const difusionDeLaCuenta = async (cuentaId: number, id: unknown) => {
  const { data } = await admin
    .from("difusiones")
    .select("id, cuenta_id, kapso_broadcast_id, estado, terminada_en, whatsapp_numero_id")
    .eq("id", Number(id))
    .eq("cuenta_id", cuentaId)
    .maybeSingle<{
      id: number;
      cuenta_id: number;
      kapso_broadcast_id: string;
      estado: string;
      terminada_en: string | null;
      whatsapp_numero_id: number | null;
    }>();
  // De otra cuenta se trata como inexistente
  if (!data) throw new HttpError(404, "Difusión no encontrada", "not_found");
  // El número con el que se mandó (aunque ya esté desvinculado) decide con qué clave se le pregunta a Kapso
  const { data: usado, error } = await admin
    .from("whatsapp_numeros")
    .select("kapso_numero_id")
    .eq("id", data.whatsapp_numero_id ?? 0)
    .eq("cuenta_id", cuentaId)
    .maybeSingle<{ kapso_numero_id: string | null }>();
  // Si no se pudo leer no se adivina la clave: con la de otro proyecto Kapso contestaría un error engañoso
  if (error) throw new HttpError(500, "No se pudo leer el número de WhatsApp", "number_failed");
  return { ...data, numero: usado?.kapso_numero_id ?? "" };
};

// ---- Ritmo de envío ---------------------------------------------------------------------------

const configRitmo = () => ({
  intervaloMin: Math.min(entero(Deno.env.get("KAPSO_DIFUSION_INTERVALO_MIN"), 15), 1440),
  maximoDia: entero(Deno.env.get("KAPSO_DIFUSION_MAX_DIA"), 250),
  maximoEnvio: entero(Deno.env.get("KAPSO_DIFUSION_MAX"), 50),
});

/**
 * Difusiones de las últimas 24 h de la cuenta (alcanzan para el intervalo, que tiene un máximo de 24 h, y para
 * el tope diario) y la id de la última difusión registrada, de cualquier fecha (para la clave del turno).
 */
const leerRitmo = async (cuentaId: number) => {
  const desde = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const [recientes, ultima] = await Promise.all([
    admin
      .from("difusiones")
      .select("creada_en, estado, iniciada_en, total_agregados, total_pedidos, total_excluidos")
      .eq("cuenta_id", cuentaId)
      .gte("creada_en", desde),
    admin.from("difusiones").select("id").eq("cuenta_id", cuentaId).order("id", { ascending: false }).limit(1),
  ]);
  if (recientes.error || ultima.error) {
    throw new HttpError(500, "No se pudo verificar cuándo se puede enviar", "limit_check_failed");
  }
  const ultimaId = ((ultima.data ?? []) as { id: number }[])[0]?.id ?? null;
  return { filas: (recientes.data ?? []) as FilaRitmo[], ultimaId };
};

const estadoDeEnvios = async (actor: Actor): Promise<EstadoEnvios> =>
  estadoEnvios((await leerRitmo(actor.cuenta_id)).filas, configRitmo(), new Date());

/** Una reserva sin difusión registrada después de esto es de un envío que murió a mitad de camino. */
const TURNO_VENCIDO_MS = 5 * 60 * 1000;

/**
 * Reserva atómica del turno de envío de la cuenta (true = este pedido sigue). Si la clave quedó tomada por un
 * envío que murió antes de registrar su difusión (más de 5 min), se libera y se intenta una vez más.
 */
const reservarTurno = async (clave: string, cuentaId: number): Promise<boolean> => {
  const registrar = async () => {
    const { data, error } = await admin.rpc("kapso_entrega_registrar", {
      p_clave: clave,
      p_evento: "difusion_turno",
      p_cuenta: cuentaId,
    });
    if (error) throw new HttpError(500, "No se pudo reservar el turno de envío", "turn_failed");
    return data === true;
  };
  if (await registrar()) return true;
  const { data: liberadas, error } = await admin
    .from("kapso_entregas")
    .delete()
    .eq("idempotency_key", clave)
    .lt("recibida_en", new Date(Date.now() - TURNO_VENCIDO_MS).toISOString())
    .select("idempotency_key");
  if (error || !(liberadas ?? []).length) return false;
  return await registrar();
};

/** Devuelve el turno cuando el envío se cayó antes de registrar la difusión (no salió nada). */
const liberarTurno = async (clave: string) => {
  const { error } = await admin.from("kapso_entregas").delete().eq("idempotency_key", clave);
  if (error) console.error("kapso-difusion.turno_no_liberado", { codigo: error.code ?? null });
};

// ---- Plantillas -------------------------------------------------------------------------------

/**
 * Plantillas APROBADAS del número: se pide a Kapso la cuenta de WhatsApp Business (WABA) del número y se
 * listan sus plantillas. Como el WABA sale del número de ESTA cuenta, una cuenta nunca ve plantillas de otra.
 * Kapso documenta `GET …/message_templates?status&limit` pero no el parámetro `after`: se sigue la paginación
 * solo si Meta informa `paging.next` (hasta 5 páginas de 100); sin eso, hasta 100 plantillas.
 */
const plantillasDelNumero = async (kapsoNumeroId: string): Promise<PlantillaResumen[]> => {
  const ficha = await kapso(kapsoNumeroId, "GET", `/whatsapp/phone_numbers/${encodeURIComponent(kapsoNumeroId)}`);
  const waba = (ficha.data as { business_account_id?: string | null } | undefined)?.business_account_id;
  if (!waba) throw new HttpError(409, "Kapso no informa la cuenta de WhatsApp Business de ese número", "no_waba");

  const porId = new Map<string, PlantillaResumen>();
  let despues = "";
  for (let pagina = 0; pagina < 5; pagina++) {
    const consulta = `?status=APPROVED&limit=100${despues ? `&after=${encodeURIComponent(despues)}` : ""}`;
    const r = await kapso(kapsoNumeroId, "GET", `/${encodeURIComponent(waba)}/message_templates${consulta}`, undefined, "meta");
    const datos = Array.isArray(r.data) ? r.data : [];
    for (const cruda of datos) {
      const resumen = resumirPlantilla(cruda);
      if (resumen) porId.set(resumen.id, resumen);
    }
    const paginado = r.paging as { next?: unknown; cursors?: { after?: unknown } } | undefined;
    const siguiente = typeof paginado?.cursors?.after === "string" ? paginado.cursors.after : "";
    if (!paginado?.next || !siguiente || siguiente === despues || datos.length === 0) break;
    despues = siguiente;
  }
  return ordenarPlantillas([...porId.values()]);
};

// ---- Acciones ---------------------------------------------------------------------------------

const plantillas = async (actor: Actor, body: Record<string, unknown>) => {
  const numero = await numeroDeLaCuenta(actor.cuenta_id, body.numero_id);
  return { numero_id: numero.id, plantillas: await plantillasDelNumero(numero.kapso_numero_id) };
};

const enviar = async (actor: Actor, body: Record<string, unknown>) => {
  const config = configRitmo();
  const maximo = config.maximoEnvio;
  const nombre = texto(body.nombre).slice(0, 80);
  const plantillaId = texto(body.plantilla_id);
  const simular = body.simular === true;

  if (!nombre) throw new HttpError(400, "Falta el nombre de la difusión", "invalid_name");
  if (!/^[\w-]{1,64}$/.test(plantillaId)) throw new HttpError(400, "Falta o es inválido «plantilla_id»", "invalid_template");
  if (!Array.isArray(body.cliente_ids) || !body.cliente_ids.length) {
    throw new HttpError(400, "Falta la lista «cliente_ids»", "invalid_clients");
  }
  const ids = body.cliente_ids.map(Number);
  if (ids.some((n) => !Number.isSafeInteger(n) || n <= 0)) {
    throw new HttpError(400, "«cliente_ids» debe tener solo ids numéricos", "invalid_clients");
  }
  // No se recorta en silencio: quien manda tiene que saber que no salió todo
  if (ids.length > maximo) {
    throw new HttpError(
      400,
      `Para cuidar el número, cada difusión llega a ${maximo} personas como máximo (elegiste ${ids.length}). Mandala en tandas`,
      "too_many",
    );
  }
  const leidos = leerParametros(body.parametros);
  if ("error" in leidos) throw new HttpError(400, leidos.error, "invalid_params");

  const etiquetas = await leerEtiquetas(actor.cuenta_id);
  if (etiquetas.acepta === null) {
    throw new HttpError(409, `Creá la etiqueta «${ETIQUETA_ACEPTA}» y marcá a quienes aceptaron recibir mensajes`, "no_consent_tag");
  }
  const numero = await numeroDeLaCuenta(actor.cuenta_id, body.numero_id);

  // La plantilla tiene que ser una APROBADA del WABA de ESTE número y completa con los parámetros pedidos.
  // En el envío real, si no se puede verificar, no se envía; el simulacro sigue sin el cuerpo de muestra.
  let plantilla: PlantillaResumen | null = null;
  let listada = true;
  try {
    plantilla = (await plantillasDelNumero(numero.kapso_numero_id)).find((p) => p.id === plantillaId) ?? null;
  } catch (e) {
    // El simulacro sigue sin el cuerpo de muestra si Kapso falla, salvo que sea algo que tiene que resolver el
    // administrador (facturación, clave, permisos): eso se muestra igual que en el envío real
    if (!simular || !(e instanceof HttpError) || esErrorDeAdministrador(e.code)) throw e;
    listada = false;
  }
  if (listada && !plantilla) {
    throw new HttpError(404, "Esa plantilla no está aprobada o no es del número de la cuenta", "template_not_found");
  }
  if (plantilla) {
    if (!plantilla.compatible) {
      throw new HttpError(409, plantilla.motivo_incompatible ?? "La plantilla no es compatible", "template_incompatible");
    }
    const faltante = validarParametrosDePlantilla(plantilla.variables, leidos.parametros);
    if (faltante) throw new HttpError(400, faltante, "invalid_params");
  }

  const clientes = await leerClientes(actor.cuenta_id, ids);
  const telefonosEnBaja = await leerTelefonosEnBaja(actor.cuenta_id, etiquetas.baja);
  const { destinatarios, excluidos } = seleccionarDestinatarios(
    ids,
    clientes,
    etiquetas.acepta,
    etiquetas.baja,
    leidos.parametros,
    telefonosEnBaja,
  );
  const resumen = { pedidos: new Set(ids).size, a_enviar: destinatarios.length, excluidos: contarMotivos(excluidos) };

  if (simular) {
    // No reserva nada: solo avisa si el envío real se frenaría ahora (intervalo o tope diario)
    let envio: EstadoEnvios | null = null;
    try {
      envio = estadoEnvios((await leerRitmo(actor.cuenta_id)).filas, config, new Date());
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
    }
    return {
      simulacion: true,
      envio,
      bloqueo: envio ? bloqueoDeEnvio(envio, destinatarios.length) : null,
      ...resumen,
      con_consentimiento: contarConConsentimiento(clientes, etiquetas.acepta),
      detalle_excluidos: excluidos,
      ...(plantilla ? { plantilla: { id: plantilla.id, nombre: plantilla.nombre, idioma: plantilla.idioma } } : {}),
      ...(plantilla?.cuerpo ? { muestras: muestrasDeMensajes(plantilla.cuerpo, destinatarios) } : {}),
    };
  }
  if (!plantilla) throw new HttpError(409, "No se pudo verificar la plantilla", "template_unverified");
  if (!destinatarios.length) throw new HttpError(409, "Ningún cliente cumple las condiciones para recibir la difusión", "nobody");

  // Intervalo entre difusiones y tope diario (lo que Kapso todavía no confirmó cuenta por lo que se iba a mandar)
  const ritmo = await leerRitmo(actor.cuenta_id);
  const bloqueo = bloqueoDeEnvio(estadoEnvios(ritmo.filas, config, new Date()), destinatarios.length);
  if (bloqueo) {
    const { code, message, ...extra } = bloqueo;
    throw new HttpError(429, message, code, extra);
  }

  // Doble clic o reintento apurado: si la cuenta ya tiene una difusión con esta plantilla recién creada o
  // enviándose, no se crea otra. (Es una verificación, no un bloqueo atómico; alcanza para el doble envío.)
  const hace2Minutos = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const { data: parecidas, error: errorDuplicada } = await admin
    .from("difusiones")
    .select("id")
    .eq("cuenta_id", actor.cuenta_id)
    .eq("plantilla_id", plantilla.id)
    .in("estado", ["borrador", "enviando"])
    .gte("creada_en", hace2Minutos)
    .limit(1);
  if (errorDuplicada) throw new HttpError(500, "No se pudo verificar si ya hay un envío en curso", "duplicate_check_failed");
  if ((parecidas ?? []).length > 0) {
    throw new HttpError(
      409,
      "Ya hay una difusión con esta plantilla enviándose o en borrador: esperá un momento",
      "duplicate_send",
    );
  }

  // Turno: de dos envíos simultáneos de la cuenta pasa uno solo (el otro ve too_soon). Atómico en la base, así
  // que también cierra la carrera del tope diario.
  const turno = claveDeTurno(actor.cuenta_id, ritmo.ultimaId);
  if (!(await reservarTurno(turno, actor.cuenta_id))) {
    throw new HttpError(429, MENSAJE_TURNO_OCUPADO, "too_soon", {
      disponible_en: disponibleTrasTurnoOcupado(new Date()).toISOString(),
    });
  }
  // Hasta que la difusión quede registrada, cualquier error devuelve el turno (no salió nada)
  let registrada = false;
  try {
    // 1) Broadcast en borrador (todavía no se manda nada)
    const creada = await kapso(numero.kapso_numero_id, "POST", "/whatsapp/broadcasts", {
      whatsapp_broadcast: { name: nombre, phone_number_id: numero.kapso_numero_id, whatsapp_template_id: plantilla.id },
    }).catch((e: unknown) => {
      // Un borrador sin enviar no manda nada por sí solo: si no figura en el historial, se puede reintentar
      if (e instanceof HttpError && esResultadoIncierto(e.code)) {
        throw new HttpError(
          502,
          "No se pudo confirmar si Kapso creó la difusión. Revisá el historial de difusiones: si no figura, podés reintentar",
          "result_unknown",
        );
      }
      throw e;
    });
    const broadcastId = (creada.data as { id?: string } | undefined)?.id;
    if (!broadcastId) throw new HttpError(502, "Kapso no confirmó la difusión. Revisá el historial antes de reintentar", "kapso_no_id");

    // 2) Se anota ya: si algo falla después, queda constancia de qué se intentó
    const { data: fila, error: errorFila } = await admin
      .from("difusiones")
      .insert({
        cuenta_id: actor.cuenta_id,
        usuario_id: actor.id,
        nombre,
        kapso_broadcast_id: broadcastId,
        plantilla_id: plantilla.id,
        plantilla_nombre: plantilla.nombre,
        whatsapp_numero_id: numero.id,
        estado: "borrador",
        total_pedidos: resumen.pedidos,
        total_excluidos: excluidos.length,
        excluidos: contarMotivos(excluidos),
      })
      .select("id")
      .single<{ id: number }>();
    if (errorFila || !fila) {
      console.error("kapso-difusion.registro_fallido", { broadcastId, codigo: errorFila?.code });
      // Sin registro no se envía (no se podría consultar ni detener desde el CRM)
      throw new HttpError(500, "No se pudo registrar la difusión; no se envió nada", "log_failed");
    }
    registrada = true;
    const marcar = (cambios: Record<string, unknown>) =>
      admin.from("difusiones").update(cambios).eq("id", fila.id).then(({ error }: { error: { code?: string } | null }) => {
        if (error) console.error("kapso-difusion.actualizar_fallido", { id: fila.id, codigo: error.code });
      });

    try {
      // 3) Destinatarios (Kapso acepta hasta 1000 por pedido; el tope por envío es menor, pero se parte igual)
      let agregados = 0;
      const erroresKapso: string[] = [];
      for (let i = 0; i < destinatarios.length; i += 1000) {
        const lote = destinatarios.slice(i, i + 1000);
        const r = await kapso(numero.kapso_numero_id, "POST", `/whatsapp/broadcasts/${broadcastId}/recipients`, {
          whatsapp_broadcast: {
            recipients: lote.map(({ phone_number, components }) => (components.length ? { phone_number, components } : { phone_number })),
          },
        });
        const d = r.data as { added?: number; errors?: string[] } | undefined;
        agregados += d?.added ?? 0;
        erroresKapso.push(...(d?.errors ?? []));
      }
      if (agregados === 0) {
        await marcar({ estado: "fallida", total_agregados: 0, error: "Kapso no aceptó ningún destinatario" });
        throw new HttpError(422, "Kapso no aceptó ningún destinatario (revisá la plantilla y sus variables)", "none_added");
      }
      // Ya está confirmado lo que Kapso aceptó: cuenta para el tope aunque el envío falle después
      await marcar({ total_agregados: agregados });

      // Constancia por cliente: qué número se mandó y con qué variables
      const { error: errorDest } = await admin.from("difusion_destinatarios").insert(
        destinatarios.map((d) => ({
          difusion_id: fila.id,
          cuenta_id: actor.cuenta_id,
          cliente_id: d.cliente_id,
          telefono: d.phone_number,
          parametros: d.components[0]?.parameters ?? [],
        })),
      );
      if (errorDest) console.error("kapso-difusion.destinatarios_no_registrados", { id: fila.id, codigo: errorDest.code });

      // 4) Recién ahora se dispara
      try {
        await kapso(numero.kapso_numero_id, "POST", `/whatsapp/broadcasts/${broadcastId}/send`);
      } catch (e) {
        if (e instanceof HttpError && esResultadoIncierto(e.code)) {
          // Kapso pudo haber empezado a enviar: queda «enviando» (el seguimiento consulta el estado real) y no se reintenta solo
          await marcar({ estado: "enviando", iniciada_en: new Date().toISOString(), error: "No se pudo confirmar el inicio del envío" });
          throw new HttpError(
            502,
            "No se pudo confirmar si el envío empezó. Revisá el historial de difusiones antes de reintentar: puede que los mensajes ya estén saliendo",
            "result_unknown",
          );
        }
        throw e;
      }
      await marcar({ estado: "enviando", iniciada_en: new Date().toISOString() });

      return {
        id: fila.id,
        estado: "enviando",
        ...resumen,
        agregados,
        // Sin el texto de Kapso: puede traer teléfonos. La UI muestra cuántos fueron rechazados.
        rechazados_por_kapso: erroresKapso.length,
      };
    } catch (e) {
      // Quedó en borrador en Kapso (o a medias): no se reintenta solo, para no duplicar mensajes
      if (!(e instanceof HttpError && (e.code === "none_added" || e.code === "result_unknown"))) {
        await marcar({
          estado: "fallida",
          // Error definitivo: el envío no se disparó, así que no consumió nada del tope diario
          ...(e instanceof HttpError && esResultadoIncierto(e.code) ? {} : { total_agregados: 0 }),
          error: e instanceof HttpError ? `${e.code}: ${e.message}`.slice(0, 500) : "error inesperado",
        });
      }
      throw e;
    }
  } catch (e) {
    if (!registrada) await liberarTurno(turno);
    throw e;
  }
};

const estado = async (actor: Actor, body: Record<string, unknown>) => {
  const dif = await difusionDeLaCuenta(actor.cuenta_id, body.id);
  const r = await kapso(dif.numero, "GET", `/whatsapp/broadcasts/${dif.kapso_broadcast_id}`);
  const d = (r.data ?? {}) as Record<string, unknown>;
  const metricas = {
    estado_kapso: d.status,
    total: d.total_recipients,
    enviados: d.sent_count,
    entregados: d.delivered_count,
    leidos: d.read_count,
    respondieron: d.responded_count,
    fallidos: d.failed_count,
    pendientes: d.pending_count,
    omitidos_por_baja: d.suppressed_count,
    motivo_corte: d.stop_reason,
  };
  // draft → borrador; scheduled/copying/sending → enviando; un estado desconocido no pisa el guardado; un draft de
  // Kapso no degrada una difusión nuestra «fallida» o «detenida»; terminada_en se fija una sola vez
  const { estado: estadoActual, cambios } = resolverEstado(dif, d.status, new Date().toISOString());
  await admin
    .from("difusiones")
    .update({ ...cambios, metricas })
    .eq("id", dif.id);
  return { id: dif.id, estado: estadoActual, ...metricas };
};

const detener = async (actor: Actor, body: Record<string, unknown>) => {
  const dif = await difusionDeLaCuenta(actor.cuenta_id, body.id);
  let r: Record<string, unknown>;
  try {
    r = await kapso(dif.numero, "PATCH", `/whatsapp/broadcasts/${dif.kapso_broadcast_id}`, {
      whatsapp_broadcast: { status: "stopped" },
    });
  } catch (e) {
    // 422 al detener = la difusión ya terminó (completa, fallida o detenida antes). Se trae su estado real para
    // dejar la fila al día, y se avisa eso en vez del mensaje genérico de datos rechazados
    if (e instanceof HttpError && e.code === "kapso_422") {
      await estado(actor, body).catch(() => undefined);
      throw new HttpError(409, "Esa difusión ya terminó", "already_finished");
    }
    throw e;
  }
  await admin.from("difusiones").update({ estado: "detenida", terminada_en: new Date().toISOString() }).eq("id", dif.id);
  return { id: dif.id, estado: "detenida", estado_kapso: (r.data as { status?: string } | undefined)?.status ?? "stopped" };
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return responderError(405, "Método no permitido", "method_not_allowed");
  try {
    const actor = await exigirUsuarioConDifusiones(req);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") throw new HttpError(400, "Cuerpo inválido", "invalid_body");
    switch (body.accion ?? "enviar") {
      case "enviar":
        return responderOk(await enviar(actor, body));
      case "plantillas":
        return responderOk(await plantillas(actor, body));
      case "estado":
        return responderOk(await estado(actor, body));
      case "detener":
        return responderOk(await detener(actor, body));
      case "estado_envios":
        return responderOk(await estadoDeEnvios(actor));
      default:
        throw new HttpError(400, "Acción desconocida", "invalid_action");
    }
  } catch (e) {
    if (e instanceof HttpError) return responderError(e.status, e.message, e.code, e.extra);
    console.error("kapso-difusion.error", e instanceof Error ? e.name : "desconocido");
    return responderError(500, "Error interno", "internal");
  }
});
