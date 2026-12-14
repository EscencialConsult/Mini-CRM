// Objetivos por vendedor: tipos, textos y la lógica pura del avance (sin imports de valor: lo prueba
// scripts/probar-objetivos.mjs con Node, sin compilar). El cálculo real lo hace la base
// (public.objetivos_avance, objetivos_puntaje y objetivos_historial); acá se replican el período y las
// reglas del puntaje para mostrarlos y probarlos.

export type TipoObjetivo =
  | "ventas_cantidad"
  | "ventas_monto"
  | "clientes_contactados"
  | "tareas_completadas"
  | "pedidos_entregados"
  | "pedidos_en_horario";

export type PeriodoObjetivo = "diario" | "semanal" | "mensual";

/** Fila de la tabla `objetivos`. */
export interface Objetivo {
  id: number;
  usuario_id: string;
  tipo: TipoObjetivo;
  meta: number;
  periodo: PeriodoObjetivo;
  vigente_desde: string;
  vigente_hasta: string | null;
  activo: boolean;
  creado_en: string;
  /** 1 a 5. Falta si la base todavía no tiene la migración del puntaje (igual que `dias`). */
  peso?: number;
  /** Días ISO (1 lunes … 7 domingo) en que cuenta una meta diaria. */
  dias?: number[];
}

/** Renglón de la RPC `objetivos_avance`. */
export interface AvanceObjetivo {
  objetivo_id: number;
  usuario_id: string;
  vendedor: string;
  tipo: TipoObjetivo;
  periodo: PeriodoObjetivo;
  meta: number;
  desde: string;
  hasta: string;
  logrado: number;
  porcentaje: number;
  cumplido: boolean;
}

export const TIPOS_OBJETIVO: readonly {
  id: TipoObjetivo;
  name: string;
  /** Cómo se mide, en una línea. */
  ayuda: string;
  /** Las cantidades son enteras; el monto, en pesos. */
  monto: boolean;
}[] = [
  {
    id: "ventas_cantidad",
    name: "Ventas cerradas",
    ayuda:
      "Ventas ganadas donde figura como responsable, incluidos los pedidos cargados a mano que marcó como entregados. Los pedidos de WhatsApp quedan a nombre del bot y no suman.",
    monto: false,
  },
  {
    id: "ventas_monto",
    name: "Monto vendido",
    ayuda:
      "Suma en pesos de las ventas ganadas donde figura como responsable, incluidos los pedidos cargados a mano que marcó como entregados. Los pedidos de WhatsApp quedan a nombre del bot y no suman.",
    monto: true,
  },
  {
    id: "clientes_contactados",
    name: "Clientes contactados",
    ayuda:
      "Cada cliente distinto al que le registró una llamada, reunión o nota en el período.",
    monto: false,
  },
  {
    id: "tareas_completadas",
    name: "Tareas completadas",
    ayuda: "Tareas donde es responsable, marcadas como hechas.",
    monto: false,
  },
  {
    id: "pedidos_entregados",
    name: "Pedidos entregados",
    ayuda:
      "Pedidos entregados donde figura como quien los armó o los repartió (los de prueba no cuentan).",
    monto: false,
  },
  {
    id: "pedidos_en_horario",
    name: "Pedidos entregados en horario",
    ayuda:
      "Pedidos con hora pactada que entregó a más tardar a esa hora, como armador o repartidor. Los «para ahora» no cuentan.",
    monto: false,
  },
];

export const PERIODOS_OBJETIVO: readonly {
  id: PeriodoObjetivo;
  name: string;
  /** Etiqueta del selector de la pantalla. */
  vista: string;
}[] = [
  { id: "diario", name: "Por día", vista: "Hoy" },
  { id: "semanal", name: "Por semana", vista: "Esta semana" },
  { id: "mensual", name: "Por mes", vista: "Este mes" },
];

export const nombreTipoObjetivo = (tipo: string): string =>
  TIPOS_OBJETIVO.find((t) => t.id === tipo)?.name ?? tipo;

export const nombrePeriodoObjetivo = (periodo: string): string =>
  PERIODOS_OBJETIVO.find((p) => p.id === periodo)?.name ?? periodo;

export const esMonto = (tipo: string): boolean =>
  TIPOS_OBJETIVO.find((t) => t.id === tipo)?.monto ?? false;

// ----------------------------------------------------------------------------
// Fechas "YYYY-MM-DD" sin zona horaria (se opera en UTC para no correrse de día)
// ----------------------------------------------------------------------------
const aUtc = (iso: string): Date => {
  const [anio, mes, dia] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(anio, mes - 1, dia));
};
const aIso = (fecha: Date): string => fecha.toISOString().slice(0, 10);
const sumarDias = (fecha: Date, dias: number): Date =>
  new Date(fecha.getTime() + dias * 86_400_000);

/**
 * Período que contiene la fecha, igual que privado.objetivo_periodo: el día, la semana de lunes a
 * domingo o el mes calendario (ambos extremos inclusive). Con `vigencia`, recortado a ella como en
 * objetivos_avance: un objetivo semanal que empieza el miércoles no cuenta el lunes.
 */
export const periodoDe = (
  periodo: PeriodoObjetivo,
  fechaIso: string,
  vigencia?: Pick<Objetivo, "vigente_desde" | "vigente_hasta">,
): { desde: string; hasta: string } => {
  const completo = periodoCompleto(periodo, fechaIso);
  if (!vigencia) return completo;
  return {
    desde:
      vigencia.vigente_desde > completo.desde
        ? vigencia.vigente_desde
        : completo.desde,
    hasta:
      vigencia.vigente_hasta && vigencia.vigente_hasta < completo.hasta
        ? vigencia.vigente_hasta
        : completo.hasta,
  };
};

/** ¿El renglón cuenta solo una parte de su período (por la vigencia del objetivo)? */
export const periodoRecortado = (
  fila: Pick<AvanceObjetivo, "periodo" | "desde" | "hasta">,
): boolean => {
  const completo = periodoCompleto(fila.periodo, fila.desde);
  return fila.desde !== completo.desde || fila.hasta !== completo.hasta;
};

const periodoCompleto = (
  periodo: PeriodoObjetivo,
  fechaIso: string,
): { desde: string; hasta: string } => {
  const fecha = aUtc(fechaIso);
  if (periodo === "diario") return { desde: aIso(fecha), hasta: aIso(fecha) };
  if (periodo === "semanal") {
    // getUTCDay: 0 domingo … 6 sábado → días desde el lunes
    const desdeLunes = (fecha.getUTCDay() + 6) % 7;
    const lunes = sumarDias(fecha, -desdeLunes);
    return { desde: aIso(lunes), hasta: aIso(sumarDias(lunes, 6)) };
  }
  const primero = new Date(
    Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), 1),
  );
  const ultimo = new Date(
    Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth() + 1, 0),
  );
  return { desde: aIso(primero), hasta: aIso(ultimo) };
};

/** ¿El objetivo vale en algún día del período? (activo y con vigencia que lo toca) */
export const vigenteEn = (
  objetivo: Pick<Objetivo, "activo" | "vigente_desde" | "vigente_hasta">,
  rango: { desde: string; hasta: string },
): boolean =>
  objetivo.activo &&
  objetivo.vigente_desde <= rango.hasta &&
  (objetivo.vigente_hasta === null || objetivo.vigente_hasta >= rango.desde);

/** Avance como fracción para la barra: entre 0 y 1 (pasarse de la meta llena la barra). */
export const fraccionBarra = (logrado: number, meta: number): number =>
  meta > 0 ? Math.min(1, Math.max(0, logrado / meta)) : 0;

/** Cuánto falta para la meta (0 si ya se cumplió). */
export const faltante = (logrado: number, meta: number): number =>
  Math.max(0, meta - logrado);

/** Motivo en español si la meta no es válida para el tipo, o undefined. */
export const errorMeta = (
  tipo: TipoObjetivo | undefined,
  meta: unknown,
): string | undefined => {
  if (meta === null || meta === undefined || meta === "")
    return "Indicá la meta";
  const valor = Number(meta);
  if (!Number.isFinite(valor) || valor <= 0)
    return "La meta tiene que ser mayor que cero";
  if (tipo && !esMonto(tipo) && !Number.isInteger(valor)) {
    return "Para cantidades, usá un número entero";
  }
  if (valor >= 1e12) return "La meta es demasiado grande";
  return undefined;
};

/**
 * Opciones del selector de vendedor: los activos y, al editar, también el dueño actual del objetivo
 * aunque ya no esté activo (viene de `todas`, marcado «(inactivo)»), para no dejar el campo vacío.
 */
export const opcionesVendedor = <T extends { id: string }>(
  activas: readonly T[],
  todas: readonly T[],
  actual: string | null | undefined,
): T[] => {
  if (!actual || activas.some((opcion) => opcion.id === actual)) {
    return [...activas];
  }
  const delActual = todas.find((opcion) => opcion.id === actual);
  return delActual ? [...activas, delActual] : [...activas];
};

export interface AvancePorVendedor {
  usuario_id: string;
  vendedor: string;
  filas: AvanceObjetivo[];
  cumplidos: number;
}

/** Agrupa los renglones por vendedor, en el orden en que llegan (la RPC ya los ordena por nombre). */
export const agruparPorVendedor = (
  filas: readonly AvanceObjetivo[],
): AvancePorVendedor[] => {
  const grupos = new Map<string, AvancePorVendedor>();
  for (const fila of filas) {
    let grupo = grupos.get(fila.usuario_id);
    if (!grupo) {
      grupo = {
        usuario_id: fila.usuario_id,
        vendedor: fila.vendedor,
        filas: [],
        cumplidos: 0,
      };
      grupos.set(fila.usuario_id, grupo);
    }
    grupo.filas.push(fila);
    if (fila.cumplido) grupo.cumplidos += 1;
  }
  return [...grupos.values()];
};

// ----------------------------------------------------------------------------
// Puntaje (0 a 100), posiciones e historial
// ----------------------------------------------------------------------------
export type EstadoPuntaje = "cumplio" | "casi" | "no_cumplio";

/** «Desde el próximo período» o «corregir también lo anterior» (RPC objetivo_cambiar). */
export type ModoCambio = "proximo" | "corregir";

/** Una meta (tipo + período) dentro del puntaje de un vendedor. */
export interface MetaPuntaje {
  /** La última versión que contó. */
  objetivo_id: number;
  tipo: TipoObjetivo;
  periodo: PeriodoObjetivo;
  peso: number;
  /** Meta de un período (un día, una semana o un mes). */
  meta: number;
  /** Suma de lo logrado en los días o semanas que contaron. */
  logrado: number;
  /** De 0 a 100: con tope y promediado entre las unidades que contaron. */
  avance: number;
  cumplida: boolean;
  /** Días, semanas o meses que contaron. */
  unidades: number;
  unidades_cumplidas: number;
}

export interface ResultadoPuntaje {
  /** Nulo: todavía no hay nada que contar. */
  puntaje: number | null;
  metas: number;
  cumplidas: number;
  detalle: MetaPuntaje[];
}

/** Renglón de la RPC `objetivos_puntaje`. */
export interface PuntajeVendedor extends ResultadoPuntaje {
  usuario_id: string;
  vendedor: string;
  desde: string;
  hasta: string;
  /** El período todavía no terminó. */
  provisional: boolean;
}

/** Renglón de la RPC `objetivos_historial`: un vendedor en una semana o un mes. */
export type FilaHistorial = Omit<PuntajeVendedor, "detalle">;

/** Respuesta (un renglón) de la RPC `objetivo_cambiar`. `rige_desde` nulo: no había cambios. */
export interface CambioObjetivo {
  objetivo_id: number;
  rige_desde: string | null;
}

/** Renglón de la RPC `objetivos_cargar`: `motivo` explica por qué a ese vendedor no se le cargó. */
export interface CargaObjetivo {
  usuario_id: string;
  objetivo_id: number | null;
  motivo: string | null;
}

export const DIAS_SEMANA: readonly {
  id: number;
  name: string;
  corto: string;
}[] = [
  { id: 1, name: "Lunes", corto: "Lun" },
  { id: 2, name: "Martes", corto: "Mar" },
  { id: 3, name: "Miércoles", corto: "Mié" },
  { id: 4, name: "Jueves", corto: "Jue" },
  { id: 5, name: "Viernes", corto: "Vie" },
  { id: 6, name: "Sábado", corto: "Sáb" },
  { id: 7, name: "Domingo", corto: "Dom" },
];

export const DIAS_POR_DEFECTO: readonly number[] = [1, 2, 3, 4, 5, 6];

export const PESOS: readonly { id: number; name: string }[] = [
  1, 2, 3, 4, 5,
].map((peso) => ({ id: peso, name: String(peso) }));

/** «Lunes a sábado», «Todos los días» o «Lun, mié, vie». */
export const textoDias = (
  dias: readonly number[] = DIAS_POR_DEFECTO,
): string => {
  const marcados = DIAS_SEMANA.filter((dia) => dias.includes(dia.id));
  if (marcados.length === 0) return "Ningún día";
  if (marcados.length === 7) return "Todos los días";
  const primero = marcados[0];
  const ultimo = marcados[marcados.length - 1];
  if (marcados.length > 2 && ultimo.id - primero.id === marcados.length - 1) {
    return `${primero.name} a ${ultimo.name.toLowerCase()}`;
  }
  return marcados
    .map((dia, i) => (i === 0 ? dia.corto : dia.corto.toLowerCase()))
    .join(", ");
};

export const estadoPuntaje = (puntaje: number | null): EstadoPuntaje | null => {
  if (puntaje === null) return null;
  if (puntaje >= 100) return "cumplio";
  return puntaje >= 80 ? "casi" : "no_cumplio";
};

export const nombreEstadoPuntaje = (estado: EstadoPuntaje | null): string =>
  estado === null
    ? "Sin datos"
    : { cumplio: "Cumplió", casi: "Casi", no_cumplio: "No cumplió" }[estado];

/** Avance de una unidad, de 0 a 100: pasarse de la meta no suma. */
export const avanceMeta = (logrado: number, meta: number): number =>
  fraccionBarra(logrado, meta) * 100;

/**
 * Promedio ponderado del avance de cada meta, redondeado hacia abajo: 100 solo si cumplió todas.
 * El margen compensa decimales cortados (igual que privado.objetivos_puntajes).
 */
export const calcularPuntaje = (
  metas: readonly { avance: number; peso: number }[],
): number | null => {
  if (metas.length === 0) return null;
  if (metas.every((m) => m.avance >= 100)) return 100;
  const peso = metas.reduce((suma, m) => suma + m.peso, 0);
  const total = metas.reduce((suma, m) => suma + m.avance * m.peso, 0);
  return Math.min(99, Math.floor(total / peso + 1e-9));
};

/** Una versión de una meta, como está en la tabla. */
export type VersionMeta = Pick<
  Objetivo,
  "id" | "tipo" | "periodo" | "meta" | "vigente_desde" | "vigente_hasta"
> & { peso?: number; dias?: readonly number[]; activo?: boolean };

/** Un día, una semana o un mes de una meta, recortado a su vigencia. */
export interface UnidadMeta {
  objetivo_id: number;
  tipo: TipoObjetivo;
  periodo: PeriodoObjetivo;
  meta: number;
  peso: number;
  desde: string;
  hasta: string;
}

/** Qué metas entran en cada vista: Día, solo diarias; Semana, diarias y semanales; Mes, las tres. */
const PERIODOS_DE_LA_VISTA: Record<
  PeriodoObjetivo,
  readonly PeriodoObjetivo[]
> = {
  diario: ["diario"],
  semanal: ["diario", "semanal"],
  mensual: ["diario", "semanal", "mensual"],
};

/**
 * Unidades que forman el puntaje del rango: las que TERMINAN dentro de él (una semana a caballo de
 * dos meses es del mes en que cae su domingo) y ya empezaron. Una diaria cuenta solo en sus días. Si
 * dos versiones tocan la misma unidad, manda la última y se mide todo lo que cubren.
 */
export const unidadesDelRango = (
  vista: PeriodoObjetivo,
  rango: { desde: string; hasta: string },
  hoy: string,
  versiones: readonly VersionMeta[],
): UnidadMeta[] => {
  const unidades: UnidadMeta[] = [];
  for (const periodo of PERIODOS_DE_LA_VISTA[vista]) {
    for (
      let unidad = periodoCompleto(periodo, rango.desde);
      unidad.desde <= rango.hasta;
      unidad = periodoCompleto(periodo, moverPeriodo(periodo, unidad.desde, 1))
    ) {
      if (unidad.hasta < rango.desde || unidad.hasta > rango.hasta) continue;
      const diaIso = aUtc(unidad.desde).getUTCDay() || 7;
      const porTipo = new Map<TipoObjetivo, VersionMeta[]>();
      for (const v of versiones) {
        if (
          v.periodo === periodo &&
          v.activo !== false &&
          v.vigente_desde <= unidad.hasta &&
          (v.vigente_hasta === null || v.vigente_hasta >= unidad.desde) &&
          (periodo !== "diario" ||
            (v.dias ?? DIAS_POR_DEFECTO).includes(diaIso)) &&
          periodoDe(periodo, unidad.desde, v).desde <= hoy
        ) {
          porTipo.set(v.tipo, [...(porTipo.get(v.tipo) ?? []), v]);
        }
      }
      for (const [tipo, delTipo] of porTipo) {
        const ordenadas = [...delTipo].sort((a, b) =>
          a.vigente_desde.localeCompare(b.vigente_desde),
        );
        const ultima = ordenadas[ordenadas.length - 1];
        unidades.push({
          objetivo_id: ultima.id,
          tipo,
          periodo,
          meta: ultima.meta,
          peso: ultima.peso ?? 1,
          desde: periodoDe(periodo, unidad.desde, ordenadas[0]).desde,
          hasta: periodoDe(periodo, unidad.desde, ultima).hasta,
        });
      }
    }
  }
  return unidades;
};

/**
 * Puntaje de un vendedor a partir de sus unidades ya medidas. Un día o una semana en curso dentro de
 * un rango mayor cuenta solo si ya se cumplió; el período que se está mirando entra con su avance
 * parcial.
 */
export const resumirUnidades = (
  vista: PeriodoObjetivo,
  hoy: string,
  unidades: readonly (UnidadMeta & { logrado: number })[],
): ResultadoPuntaje => {
  const grupos = new Map<string, (UnidadMeta & { logrado: number })[]>();
  for (const u of unidades) {
    if (u.periodo !== vista && u.hasta >= hoy && u.logrado < u.meta) continue;
    const clave = `${u.periodo} ${u.tipo}`;
    grupos.set(clave, [...(grupos.get(clave) ?? []), u]);
  }
  const metas = [...grupos.values()].map((grupo) => {
    const ultima = grupo.reduce((a, b) => (b.desde > a.desde ? b : a));
    const cumplidas = grupo.filter((u) => u.logrado >= u.meta).length;
    return {
      objetivo_id: ultima.objetivo_id,
      tipo: ultima.tipo,
      periodo: ultima.periodo,
      peso: ultima.peso,
      meta: ultima.meta,
      logrado: grupo.reduce((suma, u) => suma + u.logrado, 0),
      avance:
        grupo.reduce((suma, u) => suma + avanceMeta(u.logrado, u.meta), 0) /
        grupo.length,
      cumplida: cumplidas === grupo.length,
      unidades: grupo.length,
      unidades_cumplidas: cumplidas,
    };
  });
  const orden = PERIODOS_DE_LA_VISTA.mensual;
  metas.sort(
    (a, b) =>
      orden.indexOf(a.periodo) - orden.indexOf(b.periodo) ||
      a.tipo.localeCompare(b.tipo),
  );
  return {
    puntaje: calcularPuntaje(metas),
    metas: metas.length,
    cumplidas: metas.filter((m) => m.cumplida).length,
    // Como la base: el detalle se muestra con un decimal cortado, nunca redondeado hacia arriba
    detalle: metas.map((m) => ({
      ...m,
      avance: Math.floor(m.avance * 10 + 1e-9) / 10,
    })),
  };
};

/**
 * Puntaje del día, la semana o el mes que contiene `fecha`, para las metas de un vendedor.
 * `logradoEn` mide lo hecho entre dos días (ambos inclusive).
 */
export const puntajeDelPeriodo = (
  vista: PeriodoObjetivo,
  fecha: string,
  hoy: string,
  versiones: readonly VersionMeta[],
  logradoEn: (tipo: TipoObjetivo, desde: string, hasta: string) => number,
): ResultadoPuntaje =>
  resumirUnidades(
    vista,
    hoy,
    unidadesDelRango(vista, periodoCompleto(vista, fecha), hoy, versiones).map(
      (u) => ({ ...u, logrado: logradoEn(u.tipo, u.desde, u.hasta) }),
    ),
  );

/** Primer día del período que está `pasos` antes (negativo) o después del que contiene la fecha. */
export const moverPeriodo = (
  periodo: PeriodoObjetivo,
  fechaIso: string,
  pasos: number,
): string => {
  const desde = aUtc(periodoCompleto(periodo, fechaIso).desde);
  if (periodo === "mensual") {
    return aIso(
      new Date(
        Date.UTC(desde.getUTCFullYear(), desde.getUTCMonth() + pasos, 1),
      ),
    );
  }
  return aIso(sumarDias(desde, pasos * (periodo === "semanal" ? 7 : 1)));
};

/** Ordena por puntaje (sin datos al final) y numera: los empates comparten posición (1, 1, 3). */
export const tablaDePosiciones = <
  T extends Pick<PuntajeVendedor, "puntaje" | "vendedor">,
>(
  filas: readonly T[],
): (T & { posicion: number | null })[] => {
  const ordenadas = [...filas].sort(
    (a, b) =>
      (b.puntaje ?? -1) - (a.puntaje ?? -1) ||
      a.vendedor.localeCompare(b.vendedor, "es"),
  );
  return ordenadas.map((fila) => ({
    ...fila,
    posicion:
      fila.puntaje === null
        ? null
        : ordenadas.findIndex((otra) => otra.puntaje === fila.puntaje) + 1,
  }));
};

export interface Historial {
  /** Columnas, de la más vieja a la actual. */
  periodos: { desde: string; hasta: string; provisional: boolean }[];
  /** Filas: `celdas` va en el mismo orden que `periodos`. */
  vendedores: {
    usuario_id: string;
    vendedor: string;
    celdas: FilaHistorial[];
  }[];
}

/** La grilla de `objetivos_historial` (ya completa y ordenada) en filas y columnas. */
export const armarHistorial = (filas: readonly FilaHistorial[]): Historial => {
  const periodos = new Map<string, Historial["periodos"][number]>();
  const vendedores = new Map<string, Historial["vendedores"][number]>();
  for (const fila of filas) {
    const { desde, hasta, provisional, usuario_id, vendedor } = fila;
    periodos.set(desde, { desde, hasta, provisional });
    const grupo = vendedores.get(usuario_id) ?? {
      usuario_id,
      vendedor,
      celdas: [],
    };
    grupo.celdas.push(fila);
    vendedores.set(usuario_id, grupo);
  }
  return {
    periodos: [...periodos.values()].sort((a, b) =>
      a.desde.localeCompare(b.desde),
    ),
    vendedores: [...vendedores.values()],
  };
};

/**
 * ¿El error es porque la base todavía no tiene una función o columna que pide la pantalla
 * (migración sin aplicar)?
 */
export const faltaMigracion = (error: unknown): boolean => {
  const { code, body } = (error ?? {}) as {
    code?: string;
    body?: { code?: string };
  };
  return ["PGRST202", "PGRST204", "42883", "42703"].includes(
    body?.code ?? code ?? "",
  );
};
