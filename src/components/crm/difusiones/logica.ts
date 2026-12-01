/**
 * Lógica pura de las difusiones por WhatsApp (sin React ni red): se prueba con Node
 * (`scripts/probar-difusiones.mjs`). El servidor (Edge Function `kapso-difusion`) decide
 * a quién se le manda; esto solo arma el pedido y explica el resultado en pantalla.
 */

/** Etiquetas que gobiernan el consentimiento: las mismas que usa el servidor. */
export const ETIQUETA_ACEPTA = "Acepta WhatsApp";
export const ETIQUETA_BAJA = "No enviar WhatsApp";

/** Minúsculas, sin tildes y con espacios simples: así se comparan los nombres de etiqueta. */
export const normalizarNombre = (valor: string): string =>
  valor
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

export type MotivoExclusion =
  | "no_encontrado"
  | "inactivo"
  | "sin_consentimiento"
  | "pidio_baja"
  | "sin_telefono"
  | "telefono_invalido"
  | "telefono_repetido"
  | "parametro_vacio";

export const MOTIVOS: Record<MotivoExclusion, string> = {
  no_encontrado: "no se encontró el cliente",
  inactivo: "está inactivo en el CRM",
  sin_consentimiento: "no tiene la etiqueta «Acepta WhatsApp»",
  pidio_baja: "pidió no recibir más mensajes",
  sin_telefono: "no tiene teléfono",
  telefono_invalido: "el teléfono no es válido",
  telefono_repetido: "el teléfono está repetido en otra ficha",
  parametro_vacio:
    "le falta un dato que usa el mensaje (por ejemplo el nombre)",
};

/** De dónde sale cada variable de la plantilla. */
export type CampoVariable =
  "nombre" | "apellido" | "nombre_completo" | "razon_social" | "texto";

export const CAMPOS_VARIABLE: { valor: CampoVariable; etiqueta: string }[] = [
  { valor: "nombre", etiqueta: "Nombre del cliente" },
  { valor: "apellido", etiqueta: "Apellido del cliente" },
  { valor: "nombre_completo", etiqueta: "Nombre y apellido" },
  { valor: "razon_social", etiqueta: "Razón social" },
  { valor: "texto", etiqueta: "Un texto fijo (igual para todos)" },
];

export interface ConfigVariable {
  campo: CampoVariable;
  texto: string;
}

export interface ParametroPedido {
  parameter_name: string;
  campo?: Exclude<CampoVariable, "texto">;
  texto?: string;
}

/** Sugiere de dónde sale una variable según cómo se llame: «nombre» → nombre del cliente. */
export const campoSugerido = (variable: string): ConfigVariable => {
  const v = normalizarNombre(variable);
  if (v.includes("apellido")) return { campo: "apellido", texto: "" };
  if (v.includes("empresa") || v.includes("razon")) {
    return { campo: "razon_social", texto: "" };
  }
  if (v.includes("nombre") || v === "name" || v === "cliente") {
    return { campo: "nombre", texto: "" };
  }
  return { campo: "texto", texto: "" };
};

/** Arma el pedido de variables; devuelve el problema si algún texto fijo quedó vacío. */
export const armarParametros = (
  variables: readonly string[],
  config: Readonly<Record<string, ConfigVariable>>,
): { parametros: ParametroPedido[] } | { error: string } => {
  const parametros: ParametroPedido[] = [];
  for (const nombre of variables) {
    const c = config[nombre] ?? campoSugerido(nombre);
    if (c.campo === "texto") {
      const texto = c.texto.trim();
      if (!texto)
        return { error: `Escribí el texto de la variable «${nombre}»` };
      parametros.push({ parameter_name: nombre, texto });
    } else {
      parametros.push({ parameter_name: nombre, campo: c.campo });
    }
  }
  return { parametros };
};

/** Reemplaza las variables {{nombre}} del cuerpo con los valores de ejemplo. */
export const vistaPrevia = (
  cuerpo: string,
  valores: Readonly<Record<string, string>>,
): string =>
  cuerpo.replace(/\{\{\s*([\w-]+)\s*\}\}/g, (todo, nombre: string) =>
    nombre in valores && valores[nombre] ? valores[nombre] : todo,
  );

/** Líneas legibles de las exclusiones: «2 · pidió no recibir más mensajes». */
export const resumenExcluidos = (
  excluidos: Partial<Record<string, number>> | null | undefined,
): string[] =>
  Object.entries(excluidos ?? {})
    .filter(([, cantidad]) => (cantidad ?? 0) > 0)
    .sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))
    .map(
      ([motivo, cantidad]) =>
        `${cantidad} · ${MOTIVOS[motivo as MotivoExclusion] ?? motivo}`,
    );

export type EstadoDifusion =
  "borrador" | "enviando" | "completada" | "detenida" | "fallida";

export const ESTADOS_DIFUSION: Record<
  EstadoDifusion,
  { etiqueta: string; tono: "neutro" | "exito" | "aviso" | "peligro" | "info" }
> = {
  borrador: { etiqueta: "Borrador", tono: "neutro" },
  enviando: { etiqueta: "Enviando", tono: "info" },
  completada: { etiqueta: "Completada", tono: "exito" },
  detenida: { etiqueta: "Detenida", tono: "aviso" },
  fallida: { etiqueta: "Falló", tono: "peligro" },
};

/** Solo una difusión en curso se puede detener (y no se puede reanudar). */
export const puedeDetener = (estado: string): boolean => estado === "enviando";

/** ¿Hay que seguir consultando el estado? */
export const estaEnCurso = (estado: string): boolean =>
  estado === "enviando" || estado === "borrador";

export interface Metricas {
  total?: number | null;
  enviados?: number | null;
  entregados?: number | null;
  leidos?: number | null;
  respondieron?: number | null;
  fallidos?: number | null;
  pendientes?: number | null;
  omitidos_por_baja?: number | null;
  motivo_corte?: string | null;
}

/** «120 enviados · 98 entregados · 40 leídos»; vacío si todavía no hay datos. */
export const resumenMetricas = (m: Metricas | null | undefined): string => {
  if (!m) return "";
  const partes: [number | null | undefined, string, string][] = [
    [m.enviados, "enviado", "enviados"],
    [m.entregados, "entregado", "entregados"],
    [m.leidos, "leído", "leídos"],
    [m.respondieron, "respondió", "respondieron"],
    [m.fallidos, "falló", "fallaron"],
    [m.omitidos_por_baja, "omitido por baja", "omitidos por baja"],
  ];
  return partes
    .filter(([n]) => typeof n === "number" && n > 0)
    .map(([n, uno, varios]) => `${n} ${n === 1 ? uno : varios}`)
    .join(" · ");
};

/** Nombre por defecto de una difusión nueva: «Difusión del 3/12». */
export const nombrePorDefecto = (hoy: Date): string =>
  `Difusión del ${hoy.getDate()}/${hoy.getMonth() + 1}`;

/**
 * Etiquetas nuevas de un cliente al marcarlo «Acepta WhatsApp», o null si no hay que tocarlo.
 * Nunca pisa una baja: quien pidió no recibir más mensajes queda como está, aunque se
 * marque a todo su grupo. Conserva las etiquetas que ya tenía.
 */
export const etiquetasConConsentimiento = (
  actuales: readonly number[] | null | undefined,
  idAcepta: number,
  idBaja: number | null,
): number[] | null => {
  const lista = actuales ?? [];
  if (idBaja !== null && lista.includes(idBaja)) return null;
  if (lista.includes(idAcepta)) return null;
  return [...lista, idAcepta];
};

/** Por qué Meta o Kapso cortaron una difusión, en español. */
export const textoMotivoCorte = (motivo: string | null | undefined): string => {
  const m = (motivo ?? "").trim();
  if (!m) return "";
  const conocidos: Record<string, string> = {
    manual: "La detuviste vos",
    meta_payment_eligibility:
      "Meta frenó el envío: hay un problema de pago de la cuenta de WhatsApp",
    meta_spam_restriction: "Meta restringió el número por reportes de spam",
  };
  return conocidos[m] ?? "Se cortó el envío";
};

/** Saca el código técnico del principio de un error guardado como «kapso_422: mensaje». */
export const limpiarError = (error: string | null | undefined): string =>
  (error ?? "").replace(/^[a-z][\w-]*:\s+/i, "").trim();
