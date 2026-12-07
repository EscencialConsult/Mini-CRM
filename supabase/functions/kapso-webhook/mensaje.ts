// Lectura de las entregas de Kapso (payload v2, webhook de número, kind «kapso»).
// Sin dependencias ni acceso a la base: solo decide QUÉ mensajes hay que atender, así se
// prueba en Node (`mensaje.prueba.mjs`) igual que corre en Deno.
//
// Por qué existe cada regla (documentación de Kapso, Webhooks):
// - Solo `whatsapp.message.received` es un mensaje del cliente. `message.sent`, `delivered`,
//   `read` y `failed` también traen el mensaje, pero es el que mandó el negocio: atenderlos
//   como entrantes hace que el bot se conteste a sí mismo y se repita sin fin.
// - Aunque llegue como `received`, solo vale si `message.kapso.direction` es 'inbound'.
// - Con buffering el cuerpo viene como lote: { batch: true, data: [payload, ...] }.
// - El teléfono del cliente puede faltar (solo BSUID): no se inventa un cliente.

export const EVENTO_ENTRANTE = "whatsapp.message.received";

export interface MensajeEntrante {
  wamid: string;
  /** Solo dígitos, sin «+», tal como lo informa Kapso (message.from). */
  telefono: string;
  nombre: string;
  texto: string;
  /** Instante del mensaje en ISO 8601. */
  fecha: string;
  phoneNumberId: string;
  tipo: string;
  /** Solo si el cliente no trae teléfono (usuario con username de WhatsApp). */
  bsuid: string;
}

export interface Lectura {
  mensajes: MensajeEntrante[];
  /** Motivos por los que se descartó algo, para el registro (nunca incluyen datos del cliente). */
  descartados: string[];
}

const texto = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const objeto = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

const soloDigitos = (v: unknown): string => texto(v).replace(/\D/g, "");

/** Epoch Unix en segundos (string) → ISO; si no es válido, el momento actual. */
const fechaIso = (v: unknown, ahora: number): string => {
  const s = Number.parseInt(texto(v), 10);
  return Number.isFinite(s) && s > 0 ? new Date(s * 1000).toISOString() : new Date(ahora).toISOString();
};

/** Marcas para lo que no es texto: se guarda igual, así no se pierde un contacto que mandó una foto o su ubicación. */
const MARCAS_SIN_TEXTO: Record<string, string> = {
  image: "[imagen]",
  video: "[video]",
  audio: "[audio]",
  document: "[documento]",
  location: "[ubicación]",
  contacts: "[contacto]",
  sticker: "[sticker]",
};

/** Texto legible de cualquier tipo de mensaje (audio transcripto, botón, foto con pie…). */
const textoDelMensaje = (m: Record<string, unknown>): string => {
  const kapso = objeto(m.kapso);
  const directo = texto(objeto(m.text).body);
  if (directo) return directo;
  // Respuesta a un botón de plantilla (formato de Meta): por ejemplo un botón «BAJA» de una difusión
  const botonPlantilla = objeto(m.button);
  const deBoton = texto(botonPlantilla.text) || texto(botonPlantilla.payload);
  if (deBoton) return deBoton;
  const boton = objeto(objeto(m.interactive).button_reply);
  if (texto(boton.title)) return texto(boton.title);
  const lista = objeto(objeto(m.interactive).list_reply);
  if (texto(lista.title)) return texto(lista.title);
  const resumen = texto(kapso.content);
  if (resumen) return resumen;
  return MARCAS_SIN_TEXTO[texto(m.type)] ?? "";
};

/** Una entrega trae un elemento, o varios en `data` cuando Kapso los agrupa. */
const elementos = (raiz: Record<string, unknown>): Record<string, unknown>[] =>
  raiz.batch === true && Array.isArray(raiz.data) ? raiz.data.map(objeto) : [raiz];

const numeroDelElemento = (item: Record<string, unknown>): string =>
  texto(item.phone_number_id) || texto(objeto(item.conversation).phone_number_id);

/**
 * El número de Kapso de una entrega, si todos sus elementos son del mismo. Sirve para elegir con qué secreto se
 * verifica la firma, antes de confiar en nada más; vacío si no se sabe o si vienen mezclados.
 */
export const numeroDeLaEntrega = (cuerpo: string): string => {
  let raiz: Record<string, unknown>;
  try {
    raiz = objeto(JSON.parse(cuerpo));
  } catch {
    return "";
  }
  const numeros = new Set(elementos(raiz).map(numeroDelElemento));
  const [numero = ""] = numeros;
  return numeros.size === 1 && /^\d+$/.test(numero) ? numero : "";
};

/**
 * Qué mensajes del cliente trae una entrega. `evento` es el header X-Webhook-Event.
 * Devuelve lista vacía (con el motivo) para todo lo que no sea un mensaje entrante.
 */
export const leerEntrega = (evento: string, cuerpo: string, ahora: number): Lectura => {
  const descartados: string[] = [];
  if (evento !== EVENTO_ENTRANTE) {
    return { mensajes: [], descartados: [`evento ${evento || "sin nombre"}: no es un mensaje entrante`] };
  }

  let raiz: Record<string, unknown>;
  try {
    raiz = objeto(JSON.parse(cuerpo));
  } catch {
    return { mensajes: [], descartados: ["cuerpo que no es JSON"] };
  }

  const mensajes: MensajeEntrante[] = [];
  for (const item of elementos(raiz)) {
    const m = objeto(item.message);
    const c = objeto(item.conversation);
    const kapso = objeto(m.kapso);

    // Solo vale si Kapso lo marca expresamente como entrante: ante la duda no se atiende
    const direccion = texto(kapso.direction);
    if (direccion !== "inbound") {
      descartados.push(`mensaje ${direccion || "sin dirección"}: no es del cliente`);
      continue;
    }
    if (kapso.passive === true) {
      descartados.push("mensaje pasivo: lo atiende otra app");
      continue;
    }
    if (texto(m.type) === "reaction") {
      // Un 👍 a un mensaje del bot no es una consulta ni merece otra respuesta
      descartados.push("reacción");
      continue;
    }
    const origen = texto(kapso.origin);
    if (origen && origen !== "cloud_api") {
      // eco de la app WhatsApp Business, historial importado, otra app o el agente de Meta
      descartados.push(`origen ${origen}: no es un mensaje nuevo del cliente`);
      continue;
    }

    const wamid = texto(m.id);
    const phoneNumberId = numeroDelElemento(item);
    if (!wamid || !phoneNumberId) {
      descartados.push("sin id de mensaje o sin phone_number_id");
      continue;
    }

    const telefono = soloDigitos(m.from) || soloDigitos(c.phone_number);
    const bsuid = texto(m.from_user_id) || texto(c.business_scoped_user_id);
    const cuerpoTexto = textoDelMensaje(m);
    if (!cuerpoTexto) {
      descartados.push(`mensaje ${texto(m.type) || "sin tipo"} sin texto que registrar`);
      continue;
    }

    mensajes.push({
      wamid,
      telefono,
      nombre: texto(c.contact_name),
      texto: cuerpoTexto,
      fecha: fechaIso(m.timestamp, ahora),
      phoneNumberId,
      tipo: texto(m.type) || "text",
      bsuid,
    });
  }
  return { mensajes, descartados };
};

/** Cuántos mensajes seguidos del mismo cliente hay: con buffering se contesta UNA vez por lote. */
export const agruparPorCliente = (mensajes: MensajeEntrante[]): Map<string, MensajeEntrante[]> => {
  const grupos = new Map<string, MensajeEntrante[]>();
  for (const m of mensajes) {
    const clave = `${m.phoneNumberId}:${m.telefono || m.bsuid}`;
    grupos.set(clave, [...(grupos.get(clave) ?? []), m]);
  }
  return grupos;
};

const sinTildes = (t: string): string =>
  t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9ñ ]/g, " ").replace(/\s+/g, " ").trim();

const PEDIDOS_DE_BAJA = new Set([
  "baja",
  "stop",
  "parar",
  "dar de baja",
  "darme de baja",
  "quiero la baja",
  "no quiero recibir mas",
  "no quiero recibir mas mensajes",
  "no quiero mas mensajes",
  "no me escriban mas",
  "no me escribas mas",
  "cancelar suscripcion",
  "desuscribir",
  "desuscribirme",
]);

/**
 * ¿El cliente pide no recibir más mensajes? Solo coincide si el mensaje ENTERO es uno de estos
 * pedidos (así «quiero la baja del producto» o «stop, esperá» no se toman por una baja).
 */
export const pideBaja = (texto: string): boolean => PEDIDOS_DE_BAJA.has(sinTildes(texto));

