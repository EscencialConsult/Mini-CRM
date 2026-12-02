// Lógica pura de `kapso-difusion` (sin Deno ni red): se prueba con Node 24 (difusion.prueba.mjs).
// Decide a quién SÍ se le manda una difusión de marketing y arma los destinatarios para Kapso.

/** Etiquetas que gobiernan el consentimiento (se buscan por nombre, sin importar mayúsculas ni acentos). */
export const ETIQUETA_ACEPTA = "Acepta WhatsApp";
export const ETIQUETA_BAJA = "No enviar WhatsApp";

export type Motivo =
  | "no_encontrado"
  | "inactivo"
  | "sin_consentimiento"
  | "pidio_baja"
  | "sin_telefono"
  | "telefono_invalido"
  | "telefono_repetido"
  | "parametro_vacio";

export interface ClienteDifusion {
  id: number;
  tipo: "persona" | "empresa";
  nombre: string | null;
  apellido: string | null;
  razon_social: string | null;
  telefono: string | null;
  estado: string;
  etiquetas: number[];
}

/** Cómo se completa cada variable (con nombre) de la plantilla. */
export type Parametro =
  | { parameter_name: string; campo: "nombre" | "apellido" | "nombre_completo" | "razon_social" }
  | { parameter_name: string; texto: string };

export interface Destinatario {
  cliente_id: number;
  phone_number: string; // con «+», como lo pide la API de broadcasts de Kapso
  components: { type: "body"; parameters: { type: "text"; parameter_name: string; text: string }[] }[];
}

export interface Exclusion {
  cliente_id: number;
  motivo: Motivo;
}

/** Minúsculas y sin acentos, para comparar nombres de etiqueta. */
export const normalizarNombre = (valor: string) =>
  valor
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const soloDigitos = (valor: string) => valor.replace(/\D/g, "");

/** Saca el «15» de los celulares argentinos (área de 2, 3 o 4 dígitos). */
const sinQuince = (digitos: string, desde: number) => {
  for (const area of [2, 3, 4]) {
    const inicio = desde + area;
    if (digitos.slice(inicio, inicio + 2) === "15") return digitos.slice(0, inicio) + digitos.slice(inicio + 2);
  }
  return digitos;
};

/**
 * Copia de `numeroWhatsapp` de src/components/crm/domain/whatsapp.ts (la función Edge no puede
 * importar desde src/). Si cambia una, cambiar la otra. Devuelve solo dígitos con código de país.
 */
export const numeroWhatsapp = (telefono: string | null | undefined) => {
  let digitos = soloDigitos(telefono ?? "");
  if (digitos.startsWith("00")) digitos = digitos.slice(2);
  if (digitos.length < 8) return null;

  if (digitos.startsWith("54") && digitos.length >= 12) {
    if (digitos[2] === "0") digitos = `54${digitos.slice(3)}`;
    if (!digitos.startsWith("549") && (digitos.length === 12 || digitos.length === 14)) {
      digitos = `549${digitos.slice(2)}`;
    }
    if (digitos.startsWith("549") && digitos.length === 15) digitos = sinQuince(digitos, 3);
    return digitos;
  }

  if (digitos.startsWith("0")) {
    let local = digitos.slice(1);
    if (local.length === 12) local = sinQuince(local, 0);
    if (local.length === 10) return `549${local}`;
  } else if (digitos.length === 10) {
    return `549${digitos}`;
  } else if (/^1115\d{8}$/.test(digitos)) {
    return `54911${digitos.slice(4)}`;
  }
  return digitos;
};

/**
 * Número listo para Kapso: «+» y 8 a 15 dígitos (E.164). Un argentino tiene que quedar en
 * 549 + 10 dígitos: algo distinto es un número mal cargado y se descarta antes de gastar un envío.
 */
export const telefonoParaKapso = (telefono: string | null | undefined) => {
  const numero = numeroWhatsapp(telefono);
  if (!numero || numero.length < 8 || numero.length > 15) return { estado: "invalido" as const };
  if (numero.startsWith("54") && !(numero.startsWith("549") && numero.length === 13)) {
    return { estado: "invalido" as const };
  }
  return { estado: "ok" as const, telefono: `+${numero}` };
};

const valorCampo = (cliente: ClienteDifusion, campo: "nombre" | "apellido" | "nombre_completo" | "razon_social") => {
  const limpio = (v: string | null) => (v ?? "").replace(/\s+/g, " ").trim();
  switch (campo) {
    case "nombre":
      // Una empresa no tiene nombre de pila: se usa la razón social
      return cliente.tipo === "empresa" ? limpio(cliente.razon_social) : limpio(cliente.nombre);
    case "apellido":
      return limpio(cliente.apellido);
    case "razon_social":
      return limpio(cliente.razon_social);
    case "nombre_completo":
      return cliente.tipo === "empresa"
        ? limpio(cliente.razon_social)
        : limpio(`${cliente.nombre ?? ""} ${cliente.apellido ?? ""}`);
  }
};

/** Meta rechaza parámetros con saltos de línea, tabulaciones o más de 4 espacios seguidos. */
const textoParametro = (valor: string) => valor.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();

export interface Seleccion {
  destinatarios: Destinatario[];
  excluidos: Exclusion[];
}

/**
 * Filtra la lista pedida. Un cliente entra solo si: existe en la cuenta, está activo, tiene la etiqueta
 * de consentimiento, NO tiene ninguna de baja, su teléfono es válido, NO figura en la lista de teléfonos en baja
 * y no está repetido (un mismo número en dos fichas recibe una sola vez), y todas las variables de la plantilla
 * tienen valor.
 * `etiquetaAcepta`: id del catálogo de la cuenta (que exista se valida antes, en el llamador).
 * `etiquetasBaja`: TODOS los ids de «No enviar WhatsApp» (puede haber más de uno; vacío = ninguno).
 * `telefonosEnBaja`: teléfonos normalizados (ver `telefonosDeBaja`) de TODOS los clientes de la cuenta con
 * alguna etiqueta de baja, pedidos o no: la baja es de la persona que escribió, y la misma persona puede tener
 * dos fichas con el mismo número. Si no, la ficha sin la etiqueta recibiría marketing.
 */
export const seleccionarDestinatarios = (
  idsPedidos: readonly number[],
  clientes: readonly ClienteDifusion[],
  etiquetaAcepta: number,
  etiquetasBaja: readonly number[],
  parametros: readonly Parametro[],
  telefonosEnBaja: ReadonlySet<string> = new Set(),
): Seleccion => {
  const porId = new Map(clientes.map((c) => [c.id, c]));
  const excluidos: Exclusion[] = [];
  const destinatarios: Destinatario[] = [];
  const vistos = new Set<string>();
  const pedidos = new Set<number>();

  for (const id of idsPedidos) {
    if (pedidos.has(id)) continue; // un id repetido en el pedido no cuenta dos veces
    pedidos.add(id);
    const cliente = porId.get(id);
    const excluir = (motivo: Motivo) => excluidos.push({ cliente_id: id, motivo });

    if (!cliente) {
      excluir("no_encontrado");
      continue;
    }
    if (cliente.estado !== "activo") {
      excluir("inactivo");
      continue;
    }
    // La baja manda sobre el consentimiento
    if (etiquetasBaja.some((id) => cliente.etiquetas.includes(id))) {
      excluir("pidio_baja");
      continue;
    }
    if (!cliente.etiquetas.includes(etiquetaAcepta)) {
      excluir("sin_consentimiento");
      continue;
    }
    if (!(cliente.telefono ?? "").trim()) {
      excluir("sin_telefono");
      continue;
    }
    const tel = telefonoParaKapso(cliente.telefono);
    if (tel.estado === "invalido") {
      excluir("telefono_invalido");
      continue;
    }
    // La misma persona con otra ficha (sin la etiqueta) que pidió la baja
    if (telefonosEnBaja.has(tel.telefono)) {
      excluir("pidio_baja");
      continue;
    }
    if (vistos.has(tel.telefono)) {
      excluir("telefono_repetido");
      continue;
    }

    const valores = parametros.map((p) => ({
      parameter_name: p.parameter_name,
      text: textoParametro("texto" in p ? p.texto : valorCampo(cliente, p.campo)),
    }));
    if (valores.some((v) => !v.text)) {
      excluir("parametro_vacio");
      continue;
    }

    vistos.add(tel.telefono);
    destinatarios.push({
      cliente_id: id,
      phone_number: tel.telefono,
      components: valores.length
        ? [{ type: "body", parameters: valores.map((v) => ({ type: "text" as const, ...v })) }]
        : [],
    });
  }
  return { destinatarios, excluidos };
};

/** Los teléfonos (con «+», normalizados) de las fichas que se pasan; las que no tienen un teléfono válido se saltean. */
export const telefonosDeBaja = (clientes: readonly { telefono: string | null }[]): Set<string> => {
  const telefonos = new Set<string>();
  for (const c of clientes) {
    const tel = telefonoParaKapso(c.telefono);
    if (tel.estado === "ok") telefonos.add(tel.telefono);
  }
  return telefonos;
};

/** Cuenta las exclusiones por motivo, para el resumen. */
export const contarMotivos = (excluidos: readonly Exclusion[]) => {
  const cuenta: Partial<Record<Motivo, number>> = {};
  for (const e of excluidos) cuenta[e.motivo] = (cuenta[e.motivo] ?? 0) + 1;
  return cuenta;
};

const NOMBRE_PARAMETRO = /^[a-z][a-z0-9_]{0,63}$/;
const CAMPOS = ["nombre", "apellido", "nombre_completo", "razon_social"] as const;

/** Valida el arreglo `parametros` del pedido. Devuelve el mensaje de error o la lista limpia. */
export const leerParametros = (valor: unknown): { error: string } | { parametros: Parametro[] } => {
  if (valor === undefined || valor === null) return { parametros: [] };
  if (!Array.isArray(valor) || valor.length > 10) return { error: "«parametros» debe ser una lista de hasta 10" };
  const nombres = new Set<string>();
  const salida: Parametro[] = [];
  for (const p of valor) {
    if (typeof p !== "object" || p === null) return { error: "Cada parámetro debe ser un objeto" };
    const { parameter_name, campo, texto } = p as Record<string, unknown>;
    if (typeof parameter_name !== "string" || !NOMBRE_PARAMETRO.test(parameter_name)) {
      return { error: "«parameter_name» inválido (minúsculas, números y guion bajo)" };
    }
    if (nombres.has(parameter_name)) return { error: `Parámetro repetido: ${parameter_name}` };
    nombres.add(parameter_name);
    if (typeof campo === "string") {
      if (!(CAMPOS as readonly string[]).includes(campo)) return { error: `Campo no permitido: ${campo}` };
      salida.push({ parameter_name, campo: campo as (typeof CAMPOS)[number] });
    } else if (typeof texto === "string" && texto.trim()) {
      salida.push({ parameter_name, texto: texto.trim().slice(0, 200) });
    } else {
      return { error: `El parámetro ${parameter_name} necesita «campo» o «texto»` };
    }
  }
  return { parametros: salida };
};

// ---- Plantillas -------------------------------------------------------------------------------

export interface PlantillaResumen {
  /** Meta template ID: es el `whatsapp_template_id` que pide la broadcast. */
  id: string;
  nombre: string;
  idioma: string;
  categoria: string;
  cuerpo: string;
  /** Nombres de las variables del cuerpo, en orden de aparición y sin repetir. */
  variables: string[];
  formato: "NAMED" | "POSITIONAL";
  compatible: boolean;
  motivo_incompatible?: string;
}

const VARIABLE = /\{\{\s*([^{}\s]+)\s*\}\}/g;
const BOTONES_NO_SOPORTADOS = ["COPY_CODE", "OTP", "FLOW", "CATALOG", "MPM", "SPM", "ORDER_DETAILS", "VOICE_CALL"];
const ENCABEZADOS_MULTIMEDIA = ["IMAGE", "VIDEO", "DOCUMENT", "LOCATION", "GIF"];

/** Variables `{{...}}` de un texto, en orden de aparición y sin repetir. */
export const variablesDeTexto = (texto: string): string[] => {
  const vistas: string[] = [];
  for (const m of texto.matchAll(VARIABLE)) if (!vistas.includes(m[1])) vistas.push(m[1]);
  return vistas;
};

const lista = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x)) : [];
const cadena = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * Una plantilla tal como la devuelve Kapso/Meta (`GET …/{waba}/message_templates`) → lo que necesita el CRM.
 * `compatible` es true solo si sabemos completar TODO lo que la plantilla pide: variables con nombre en el
 * cuerpo (las posicionales no están documentadas para broadcasts), sin encabezado con variables ni multimedia,
 * sin botones con variables o de tipos que no manejamos, y que no sea de autenticación.
 * Devuelve null si no es una plantilla aprobada con id y nombre.
 */
export const resumirPlantilla = (cruda: unknown): PlantillaResumen | null => {
  if (!cruda || typeof cruda !== "object") return null;
  const p = cruda as Record<string, unknown>;
  const id = cadena(p.id).trim();
  const nombre = cadena(p.name).trim();
  if (!id || !nombre || cadena(p.status).toUpperCase() !== "APPROVED") return null;

  const componentes = lista(p.components);
  const cuerpo = cadena(componentes.find((c) => cadena(c.type).toUpperCase() === "BODY")?.text);
  const variables = variablesDeTexto(cuerpo);
  const posicionales = variables.length > 0 && variables.every((v) => /^\d+$/.test(v));
  const declarado = cadena(p.parameter_format).toUpperCase();
  const formato: "NAMED" | "POSITIONAL" = declarado === "POSITIONAL" || posicionales ? "POSITIONAL" : "NAMED";
  const categoria = cadena(p.category).toUpperCase();

  let motivo: string | undefined;
  if (categoria === "AUTHENTICATION") {
    motivo = "Es una plantilla de autenticación (códigos): no sirve para difusiones";
  } else if (!cuerpo) {
    motivo = "No tiene cuerpo de texto";
  } else if (formato === "POSITIONAL" && variables.length > 0) {
    motivo = "Usa variables numeradas ({{1}}): creala con variables con nombre ({{nombre}})";
  }
  for (const c of componentes) {
    if (motivo) break;
    const tipo = cadena(c.type).toUpperCase();
    if (tipo === "HEADER") {
      const formatoEnc = cadena(c.format).toUpperCase();
      if (ENCABEZADOS_MULTIMEDIA.includes(formatoEnc)) motivo = "Tiene un encabezado con imagen, video o documento";
      else if (variablesDeTexto(cadena(c.text)).length > 0) motivo = "El encabezado tiene variables";
    } else if (tipo === "BUTTONS") {
      for (const b of lista(c.buttons)) {
        const tipoBoton = cadena(b.type).toUpperCase();
        if (BOTONES_NO_SOPORTADOS.includes(tipoBoton)) motivo = `Tiene un botón que no soportamos (${tipoBoton})`;
        else if (tipoBoton === "URL" && cadena(b.url).includes("{{")) motivo = "Tiene un botón con enlace variable";
        if (motivo) break;
      }
    } else if (tipo !== "BODY" && tipo !== "FOOTER") {
      motivo = `Tiene un componente que no soportamos (${tipo || "desconocido"})`;
    }
  }

  return {
    id,
    nombre,
    idioma: cadena(p.language),
    categoria,
    cuerpo,
    variables,
    formato,
    compatible: !motivo,
    ...(motivo ? { motivo_incompatible: motivo } : {}),
  };
};

/** Compatibles primero, después por nombre. */
export const ordenarPlantillas = (plantillas: readonly PlantillaResumen[]) =>
  [...plantillas].sort((a, b) => Number(b.compatible) - Number(a.compatible) || a.nombre.localeCompare(b.nombre));

/** ¿Los parámetros del pedido cubren exactamente las variables de la plantilla? Devuelve el error o null. */
export const validarParametrosDePlantilla = (variables: readonly string[], parametros: readonly Parametro[]): string | null => {
  const dados = parametros.map((p) => p.parameter_name);
  const faltan = variables.filter((v) => !dados.includes(v));
  if (faltan.length) return `Falta completar las variables de la plantilla: ${faltan.join(", ")}`;
  const sobran = dados.filter((d) => !variables.includes(d));
  if (sobran.length) return `La plantilla no tiene estas variables: ${sobran.join(", ")}`;
  return null;
};

/** El cuerpo de la plantilla con las variables reemplazadas, como lo vería el cliente. */
export const armarMensaje = (cuerpo: string, destinatario: Destinatario) => {
  const valores = new Map((destinatario.components[0]?.parameters ?? []).map((p) => [p.parameter_name, p.text]));
  return cuerpo.replace(VARIABLE, (completo, nombre: string) => valores.get(nombre) ?? completo);
};

/** Hasta 3 mensajes ya armados para que la persona vea cómo va a quedar. */
export const muestrasDeMensajes = (cuerpo: string, destinatarios: readonly Destinatario[], maximo = 3) =>
  destinatarios.slice(0, maximo).map((d) => ({
    // Sin el teléfono: la pantalla no lo usa y es un dato personal de más
    cliente_id: d.cliente_id,
    mensaje: armarMensaje(cuerpo, d),
  }));

/**
 * ¿El error de una llamada que CAMBIA algo en Kapso deja sin saber si se hizo? Cuando la red se corta o Kapso
 * responde 5xx, el pedido puede haberse procesado igual: reintentar a ciegas podría duplicar la difusión.
 */
export const esResultadoIncierto = (codigo: string | undefined) =>
  codigo === "kapso_network" || (codigo !== undefined && /^kapso_5\d\d$/.test(codigo));

/** Cuántos de los clientes pedidos (que existen en la cuenta) tienen la etiqueta de consentimiento. */
export const contarConConsentimiento = (clientes: readonly ClienteDifusion[], etiquetaAcepta: number) =>
  clientes.filter((c) => c.etiquetas.includes(etiquetaAcepta)).length;

// ---- Permiso ----------------------------------------------------------------------------------

export type DenegacionDifusiones = "not_allowed" | "module_missing";

/**
 * ¿Puede este usuario hacer difusiones? Hace falta que la CUENTA tenga el módulo (lo activa la plataforma) y que
 * el usuario sea administrador (que tiene todos los módulos de su cuenta, igual que `tiene_modulo()`) o que un
 * administrador le haya cedido «difusiones» en `usuarios.modulos`. Null = puede.
 */
export const denegacionDifusiones = (
  perfil: { rol: string; activo: boolean; modulos: readonly string[] | null },
  modulosCuenta: readonly string[],
): DenegacionDifusiones | null => {
  if (!perfil.activo) return "not_allowed";
  if (!modulosCuenta.includes("difusiones")) return "module_missing";
  if (perfil.rol === "administrador") return null;
  // Un vendedor necesita las difusiones cedidas Y el módulo de clientes: esta función lee los clientes con la clave de
  // servicio, y sin «clientes» podría mandarle a personas que la pantalla no le deja ver
  const propios = perfil.modulos ?? [];
  if (propios.includes("difusiones") && propios.includes("clientes")) return null;
  return "not_allowed";
};

// ---- Estado y tope diario ---------------------------------------------------------------------

export type EstadoLocal = "borrador" | "enviando" | "completada" | "detenida" | "fallida";

/** Estado de Kapso → el de la tabla `difusiones`. Null si no lo conocemos (no se pisa lo que había). */
export const estadoLocal = (estadoKapso: unknown): EstadoLocal | null => {
  switch (estadoKapso) {
    case "draft":
      return "borrador";
    case "scheduled":
    case "copying":
    case "sending":
      return "enviando";
    case "completed":
      return "completada";
    case "stopped":
      return "detenida";
    case "failed":
      return "fallida";
    default:
      return null;
  }
};

/**
 * Qué se guarda al consultar el estado de una difusión en Kapso. Reglas: un estado desconocido no pisa el
 * guardado; un `draft` en Kapso no degrada una difusión local «fallida» o «detenida» (ni borra su error); la
 * nota de error solo se limpia cuando el estado real se conoce y no es un fallo; y `terminada_en` se fija una
 * sola vez (no se corre cada vez que se consulta).
 */
export const resolverEstado = (
  actual: { estado: string; terminada_en: string | null },
  estadoKapso: unknown,
  ahora: string,
): { estado: string; cambios: Record<string, unknown> } => {
  const local = estadoLocal(estadoKapso);
  const protegida = local === "borrador" && (actual.estado === "fallida" || actual.estado === "detenida");
  if (local === null || protegida) return { estado: actual.estado, cambios: {} };
  const terminal = local === "completada" || local === "detenida" || local === "fallida";
  return {
    estado: local,
    cambios: {
      estado: local,
      ...(local !== "fallida" ? { error: null } : {}),
      ...(terminal && !actual.terminada_en ? { terminada_en: ahora } : {}),
    },
  };
};

export interface FilaConsumo {
  total_agregados: number | null;
  total_pedidos: number | null;
  total_excluidos: number | null;
  estado?: string;
  iniciada_en?: string | null;
}

/**
 * Mensajes de las últimas 24 h que cuentan para el tope. Lo que Kapso aceptó cuenta tal cual; si todavía no
 * se sabe (envío en curso, simultáneo o que quedó sin agregar) se cuenta lo que se iba a mandar:
 * pedidos − excluidos. Es conservador a propósito: un envío fallido sin confirmar también suma.
 */
export const consumoDiario = (filas: readonly FilaConsumo[]) =>
  filas.reduce(
    (suma, f) =>
      // Fallida sin haberse iniciado: no salió ningún mensaje (si no, los reintentos ante un Kapso caído
      // agotarían el tope del día sin mandar nada)
      f.estado === "fallida" && !f.iniciada_en
        ? suma
        : suma + (f.total_agregados ?? Math.max(0, (f.total_pedidos ?? 0) - (f.total_excluidos ?? 0))),
    0,
  );

// ---- Ritmo de envío (cuidar el número ante Meta) ----------------------------------------------

/** Lo que hace falta de cada difusión de las últimas 24 h para el intervalo y el tope diario. */
export interface FilaRitmo extends FilaConsumo {
  creada_en: string;
  estado: string;
  iniciada_en: string | null;
}

export interface ConfigRitmo {
  /** Minutos entre difusiones de la misma cuenta (KAPSO_DIFUSION_INTERVALO_MIN). */
  intervaloMin: number;
  /** Mensajes cada 24 h por cuenta (KAPSO_DIFUSION_MAX_DIA). */
  maximoDia: number;
  /** Destinatarios por difusión (KAPSO_DIFUSION_MAX). */
  maximoEnvio: number;
}

/**
 * ¿Ocupa el intervalo? Las que salieron (tienen `iniciada_en`) y las que pueden estar saliendo (borrador o
 * enviando). No ocupan las fallidas o detenidas que nunca se iniciaron: no llegó a salir ningún mensaje.
 */
export const ocupaIntervalo = (f: Pick<FilaRitmo, "estado" | "iniciada_en">) =>
  f.iniciada_en !== null || f.estado === "borrador" || f.estado === "enviando";

/**
 * Cuándo se puede mandar la próxima difusión: null si ya se puede. Es la última que ocupa el intervalo
 * (por `creada_en`) más el intervalo, redondeada al minuto siguiente: lo que se muestra es «a las HH:MM» y a
 * esa hora tiene que andar. Justo al cumplirse el intervalo ya se puede.
 */
export const proximaDisponible = (filas: readonly FilaRitmo[], intervaloMin: number, ahora: Date): Date | null => {
  if (!(intervaloMin > 0)) return null;
  let ultima = Number.NEGATIVE_INFINITY;
  for (const f of filas) {
    const t = Date.parse(f.creada_en);
    if (ocupaIntervalo(f) && t > ultima) ultima = t;
  }
  if (!Number.isFinite(ultima)) return null;
  const libre = ultima + intervaloMin * 60_000;
  if (libre <= ahora.getTime()) return null;
  return new Date(Math.ceil(libre / 60_000) * 60_000);
};

const ZONA_ARGENTINA = "America/Argentina/Buenos_Aires";
const FORMATO_HORA = new Intl.DateTimeFormat("es-AR", {
  timeZone: ZONA_ARGENTINA,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const FORMATO_DIA = new Intl.DateTimeFormat("es-AR", { timeZone: ZONA_ARGENTINA, day: "numeric", month: "numeric" });
/** «DD/MM» en Argentina (armado a mano: es-AR no siempre respeta los dos dígitos del día). */
const diaArgentina = (fecha: Date) => {
  const partes = FORMATO_DIA.formatToParts(fecha);
  const valor = (tipo: string) => (partes.find((p) => p.type === tipo)?.value ?? "").padStart(2, "0");
  return `${valor("day")}/${valor("month")}`;
};

/** «HH:MM» en hora de Argentina. */
export const horaArgentina = (fecha: Date) => FORMATO_HORA.format(fecha);

const minutos = (n: number) => (n === 1 ? "1 minuto" : `${n} minutos`);

/** Mensaje para quien envía (no técnico). Si la hora cae otro día en Argentina, se agrega la fecha. */
export const mensajeEspera = (intervaloMin: number, disponible: Date, ahora: Date) => {
  const otroDia = diaArgentina(disponible) !== diaArgentina(ahora);
  return (
    `Para cuidar el número, se manda una difusión cada ${minutos(intervaloMin)}. ` +
    `La próxima se puede enviar a las ${horaArgentina(disponible)}${otroDia ? ` del ${diaArgentina(disponible)}` : ""}.`
  );
};

export const mensajeTopeDiario = (maximoDia: number, restantes: number) =>
  `Para cuidar el número, se mandan hasta ${maximoDia} mensajes cada 24 horas por cuenta. ` +
  (restantes > 0 ? `Ahora quedan ${restantes}: elegí menos destinatarios.` : "Por ahora no quedan: probá más tarde.");

/** Lo que devuelve la acción «estado_envios» (y `envio` del simulacro). */
export interface EstadoEnvios {
  intervalo_min: number;
  /** ISO; null = ya se puede enviar. */
  proxima_disponible_en: string | null;
  /** Texto listo para mostrar si todavía no se puede; null si se puede. */
  mensaje_espera: string | null;
  tope_por_envio: number;
  tope_diario: number;
  usados_24h: number;
  restantes_24h: number;
}

export const estadoEnvios = (filas: readonly FilaRitmo[], cfg: ConfigRitmo, ahora: Date): EstadoEnvios => {
  const proxima = proximaDisponible(filas, cfg.intervaloMin, ahora);
  const usados = consumoDiario(filas);
  return {
    intervalo_min: cfg.intervaloMin,
    proxima_disponible_en: proxima ? proxima.toISOString() : null,
    mensaje_espera: proxima ? mensajeEspera(cfg.intervaloMin, proxima, ahora) : null,
    tope_por_envio: cfg.maximoEnvio,
    tope_diario: cfg.maximoDia,
    usados_24h: usados,
    restantes_24h: Math.max(0, cfg.maximoDia - usados),
  };
};

export type BloqueoEnvio =
  | { code: "too_soon"; message: string; disponible_en: string }
  | { code: "daily_limit"; message: string };

/** Por qué no se podría enviar ahora a `aEnviar` destinatarios (null = se puede). Primero el intervalo. */
export const bloqueoDeEnvio = (estado: EstadoEnvios, aEnviar: number): BloqueoEnvio | null => {
  if (estado.proxima_disponible_en && estado.mensaje_espera) {
    return { code: "too_soon", message: estado.mensaje_espera, disponible_en: estado.proxima_disponible_en };
  }
  if (aEnviar > estado.restantes_24h) {
    return { code: "daily_limit", message: mensajeTopeDiario(estado.tope_diario, estado.restantes_24h) };
  }
  return null;
};

/**
 * Clave de turno para que dos envíos simultáneos de la misma cuenta no pasen los dos. Depende de la última
 * difusión registrada: quien la reserva primero (inserción atómica en `kapso_entregas`) sigue; el otro recibe
 * «too_soon». Al registrarse la difusión nueva cambia la última, y con ella la clave del turno siguiente.
 */
/** Turno tomado por otro envío simultáneo de la cuenta: se reintenta en un minuto, no en el intervalo entero. */
export const MENSAJE_TURNO_OCUPADO = "Hay otro envío de la empresa en curso: probá en un minuto";
export const disponibleTrasTurnoOcupado = (ahora: Date) => new Date(ahora.getTime() + 60_000);

export const claveDeTurno = (cuentaId: number, ultimaDifusionId: number | null) =>
  `difusion_turno:${cuentaId}:${ultimaDifusionId ?? 0}`;

// ---- Errores de Kapso -------------------------------------------------------------------------

/**
 * El código de error que manda Kapso o Meta, solo si tiene forma de código (nunca el texto: puede repetir el
 * teléfono). Kapso: `{ error: "texto", code: "waba_access_lost" }`; Meta: `{ error: { code: 131047, … } }`.
 */
/** Forma de código: un número de hasta 7 dígitos o un texto con al menos una letra y sin 8 dígitos seguidos (nunca un teléfono). */
const FORMA_DE_CODIGO = /^(?:\d{1,7}|(?=[\w.-]*[A-Za-z])(?![\w.-]*\d{8})[\w.-]{1,64})$/;
export const codigoDeErrorKapso = (cuerpo: unknown): string | undefined => {
  if (!cuerpo || typeof cuerpo !== "object") return undefined;
  const c = cuerpo as { code?: unknown; error?: unknown };
  const anidado = c.error && typeof c.error === "object" ? (c.error as { code?: unknown }).code : undefined;
  for (const v of [c.code, anidado]) {
    const texto = typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v.trim() : "";
    if (FORMA_DE_CODIGO.test(texto)) return texto;
  }
  return undefined;
};

export interface ErrorTraducido {
  status: number;
  message: string;
  /** `kapso_<status>` (lo usan esResultadoIncierto y «detener») o uno propio: kapso_billing, kapso_waba_access. */
  code: string;
}

export const MENSAJE_FACTURACION_KAPSO =
  "Kapso tiene pausados los envíos por un problema de facturación. Avisale al administrador.";

/**
 * Error de Kapso → lo que ve quien envía: siempre una frase entendible y qué hacer. Lo que no es temporal ni
 * de los datos (facturación, clave, permisos) se manda al administrador.
 */
/** Errores que no se arreglan reintentando ni cambiando los datos: el simulacro tampoco los oculta. */
export const esErrorDeAdministrador = (codigo: string | undefined) =>
  codigo === "kapso_billing" || codigo === "kapso_waba_access" || codigo === "kapso_401" || codigo === "kapso_403";

export const traducirErrorKapso = (status: number, cuerpo: unknown): ErrorTraducido => {
  const codigo = codigoDeErrorKapso(cuerpo);
  // Un 5xx no es facturación aunque lo diga el código: sigue siendo incierto (puede haber salido)
  if (status === 402 || (status < 500 && /billing|payment/i.test(codigo ?? ""))) {
    return { status: 402, message: MENSAJE_FACTURACION_KAPSO, code: "kapso_billing" };
  }
  if (codigo === "waba_access_lost") {
    return {
      status: 503,
      message: "Kapso perdió el acceso a la cuenta de WhatsApp Business del número. Avisale al administrador.",
      code: "kapso_waba_access",
    };
  }
  const code = `kapso_${status}`;
  const mensajes: Record<number, [number, string]> = {
    400: [502, "Kapso no entendió el pedido. Si se repite, avisale al administrador."],
    401: [503, "Kapso rechazó la clave de acceso del CRM. Avisale al administrador."],
    403: [503, "Kapso no le permite al CRM usar este número. Avisale al administrador."],
    404: [502, "Kapso no encontró el número o la plantilla. Revisá que el número esté bien vinculado."],
    409: [409, "Kapso no aceptó el cambio porque la difusión ya cambió de estado. Actualizá la pantalla y probá de nuevo."],
    422: [502, "Kapso rechazó los datos: revisá que la plantilla esté aprobada y que sus variables estén completas."],
    429: [503, "Kapso pidió esperar por exceso de pedidos. Probá de nuevo en un minuto."],
  };
  const conocido = mensajes[status];
  if (conocido) return { status: conocido[0], message: conocido[1], code };
  if (status >= 500) {
    return { status: 502, message: "Kapso tuvo un problema y no respondió bien. Probá de nuevo en unos minutos.", code };
  }
  return { status: 502, message: `Kapso no aceptó el pedido (error ${status}). Si se repite, avisale al administrador.`, code };
};
