// Objetivos por vendedor: tipos, textos y la lógica pura del avance (sin imports de valor: lo prueba
// scripts/probar-objetivos.mjs con Node, sin compilar). El cálculo real lo hace la base
// (public.objetivos_avance); acá se replica el período para mostrarlo y probarlo.

export type TipoObjetivo =
  | "ventas_cantidad"
  | "ventas_monto"
  | "clientes_contactados"
  | "tareas_completadas";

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
