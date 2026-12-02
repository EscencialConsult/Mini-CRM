/**
 * Lógica pura de la pantalla «WhatsApp» (respuesta automática y horario de atención). Sin React ni
 * red: se prueba con Node (scripts/probar-whatsapp-mensajes.mjs). El servidor vuelve a validar todo y
 * es quien decide, de verdad, qué mensaje se manda: esto solo arma el formulario y muestra una vista previa.
 */

export const DIAS = [
  { clave: "lun", nombre: "Lunes" },
  { clave: "mar", nombre: "Martes" },
  { clave: "mie", nombre: "Miércoles" },
  { clave: "jue", nombre: "Jueves" },
  { clave: "vie", nombre: "Viernes" },
  { clave: "sab", nombre: "Sábado" },
  { clave: "dom", nombre: "Domingo" },
] as const;

export type ClaveDia = (typeof DIAS)[number]["clave"];
export type Tramo = [string, string];
export type Horarios = Partial<Record<ClaveDia, Tramo[]>>;

export const MAXIMO_TRAMOS = 3;
export const MAXIMO_TEXTO = 600;
export const ZONA_POR_DEFECTO = "America/Argentina/Buenos_Aires";

export const ZONAS = [
  { valor: "America/Argentina/Buenos_Aires", nombre: "Argentina" },
  { valor: "America/La_Paz", nombre: "Bolivia" },
  { valor: "America/Santiago", nombre: "Chile" },
  { valor: "America/Montevideo", nombre: "Uruguay" },
  { valor: "America/Asuncion", nombre: "Paraguay" },
  { valor: "America/Lima", nombre: "Perú" },
  { valor: "America/Bogota", nombre: "Colombia" },
  { valor: "America/Sao_Paulo", nombre: "Brasil (San Pablo)" },
  { valor: "America/Mexico_City", nombre: "México" },
] as const;

/** Lo que guarda y devuelve el servidor. */
export interface ConfigMensajes {
  activo: boolean;
  bienvenida: string;
  fuera_de_horario: string;
  usa_horario: boolean;
  horarios: Horarios;
  zona_horaria: string;
}

export const CONFIG_INICIAL: ConfigMensajes = {
  activo: true,
  bienvenida: "",
  fuera_de_horario: "",
  usa_horario: false,
  horarios: {},
  zona_horaria: ZONA_POR_DEFECTO,
};

/** Lo que se manda si la empresa no escribió nada (el mismo que usa el servidor). */
export const BIENVENIDA_POR_DEFECTO =
  "¡Hola! Recibimos tu mensaje. En breve te responde alguien del equipo.";

const HORA = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** «8:30» → minutos desde la medianoche; «24:00» vale como fin de día. Null si no es una hora. */
export const aMinutos = (hora: string): number | null => {
  if (hora.trim() === "24:00") return 24 * 60;
  const m = HORA.exec(hora.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Qué falta para poder guardar los horarios (null = está bien). */
export const validarHorarios = (horarios: Horarios): string | null => {
  for (const { clave, nombre } of DIAS) {
    const tramos = horarios[clave] ?? [];
    if (tramos.length > MAXIMO_TRAMOS) {
      return `${nombre}: como máximo ${MAXIMO_TRAMOS} horarios por día`;
    }
    const lista: [number, number][] = [];
    for (const [desde, hasta] of tramos) {
      const a = aMinutos(desde);
      const b = aMinutos(hasta);
      if (a === null || b === null)
        return `${nombre}: completá la hora de apertura y de cierre`;
      if (a >= b)
        return `${nombre}: la apertura tiene que ser antes del cierre`;
      lista.push([a, b]);
    }
    lista.sort((x, y) => x[0] - y[0]);
    for (let i = 1; i < lista.length; i++) {
      if (lista[i][0] < lista[i - 1][1])
        return `${nombre}: los horarios se pisan`;
    }
  }
  return null;
};

/** Hora y día locales en una zona horaria: { dia, minutos } con dia = clave de DIAS. */
export const ahoraEn = (
  zona: string,
  ahora: Date,
): { dia: ClaveDia; minutos: number } | null => {
  try {
    const partes = new Intl.DateTimeFormat("en-US", {
      timeZone: zona,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(ahora);
    const dato = (tipo: string) =>
      partes.find((p) => p.type === tipo)?.value ?? "";
    const dia = (
      {
        Mon: "lun",
        Tue: "mar",
        Wed: "mie",
        Thu: "jue",
        Fri: "vie",
        Sat: "sab",
        Sun: "dom",
      } as const
    )[dato("weekday") as "Mon"];
    if (!dia) return null;
    return { dia, minutos: Number(dato("hour")) * 60 + Number(dato("minute")) };
  } catch {
    return null;
  }
};

/** ¿Está abierto en este momento? (vista previa; el servidor tiene su propia cuenta) */
export const estaAbierto = (
  horarios: Horarios,
  zona: string,
  ahora: Date,
): boolean | null => {
  const local = ahoraEn(zona, ahora);
  if (!local) return null;
  const tramos = horarios[local.dia] ?? [];
  return tramos.some(([desde, hasta]) => {
    const a = aMinutos(desde);
    const b = aMinutos(hasta);
    return a !== null && b !== null && local.minutos >= a && local.minutos < b;
  });
};

/** El mensaje que se mandaría ahora, para mostrarlo como ejemplo. */
export const mensajeDeEjemplo = (
  config: ConfigMensajes,
  ahora: Date,
): { enviaria: boolean; abierto: boolean | null; texto: string } => {
  if (!config.activo) return { enviaria: false, abierto: null, texto: "" };
  const bienvenida = config.bienvenida.trim() || BIENVENIDA_POR_DEFECTO;
  if (!config.usa_horario) {
    return { enviaria: true, abierto: null, texto: bienvenida };
  }
  const abierto = estaAbierto(config.horarios, config.zona_horaria, ahora);
  if (abierto === null || abierto) {
    return { enviaria: true, abierto, texto: bienvenida };
  }
  return {
    enviaria: true,
    abierto: false,
    texto: config.fuera_de_horario.trim() || bienvenida,
  };
};

/** Copia los horarios de un día a todos los demás (para no cargar siete veces lo mismo). */
export const copiarADias = (
  horarios: Horarios,
  desde: ClaveDia,
  incluirFinde = false,
): Horarios => {
  const origen = (horarios[desde] ?? []).map((t) => [...t] as Tramo);
  const salida: Horarios = { ...horarios };
  for (const { clave } of DIAS) {
    if (!incluirFinde && (clave === "sab" || clave === "dom")) continue;
    salida[clave] = origen.map((t) => [...t] as Tramo);
  }
  return salida;
};

/** La respuesta del servidor → algo seguro para el formulario (campos faltantes con su valor por defecto). */
export const normalizarConfig = (crudo: unknown): ConfigMensajes => {
  const c = (crudo && typeof crudo === "object" ? crudo : {}) as Record<
    string,
    unknown
  >;
  const horarios: Horarios = {};
  const h = (
    c.horarios && typeof c.horarios === "object" ? c.horarios : {}
  ) as Record<string, unknown>;
  for (const { clave } of DIAS) {
    const tramos = Array.isArray(h[clave]) ? (h[clave] as unknown[]) : [];
    horarios[clave] = tramos
      .filter(
        (t): t is [string, string] =>
          Array.isArray(t) &&
          t.length === 2 &&
          t.every((x) => typeof x === "string"),
      )
      .map(([a, b]) => [a, b] as Tramo);
  }
  return {
    activo: c.activo !== false,
    bienvenida: typeof c.bienvenida === "string" ? c.bienvenida : "",
    fuera_de_horario:
      typeof c.fuera_de_horario === "string" ? c.fuera_de_horario : "",
    usa_horario: c.usa_horario === true,
    horarios,
    zona_horaria:
      typeof c.zona_horaria === "string" && c.zona_horaria
        ? c.zona_horaria
        : ZONA_POR_DEFECTO,
  };
};

/** Lo que se manda a guardar: los días cerrados quedan como arreglo vacío. */
export const aPedido = (config: ConfigMensajes): Partial<ConfigMensajes> => {
  const { horarios, zona_horaria, ...resto } = config;
  const base = {
    ...resto,
    bienvenida: config.bienvenida.trim(),
    fuera_de_horario: config.fuera_de_horario.trim(),
  };
  // Sin horario de atención no se manda ni se valida: lo guardado queda como estaba
  if (!config.usa_horario) return base;
  return {
    ...base,
    zona_horaria,
    horarios: Object.fromEntries(
      DIAS.map(({ clave }) => [
        clave,
        (horarios[clave] ?? []).map(([a, b]) => [a.trim(), b.trim()]),
      ]),
    ) as Horarios,
  };
};
