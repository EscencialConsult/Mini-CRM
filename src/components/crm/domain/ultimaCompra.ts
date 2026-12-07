// Reglas de «última compra» de un cliente. Sin imports: las usan la pantalla, el
// proveedor de datos y scripts/probar-ultima-compra.mjs. Las fechas son "YYYY-MM-DD".

/** Opciones del filtro «sin comprar hace más de…», en días. */
export const DIAS_SIN_COMPRAR = [15, 30, 60, 90] as const;

/** Valor del filtro `sin_comprar` para quienes nunca compraron. */
export const NUNCA_COMPRO = "nunca";

const MS_DIA = 24 * 60 * 60 * 1000;

const ZONA_ARGENTINA = "America/Argentina/Buenos_Aires";

const diaEnArgentina = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONA_ARGENTINA,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * «Hoy» como "YYYY-MM-DD" en hora de Argentina, no la del navegador: la base cuenta los días igual
 * (a las 22 h de Buenos Aires ya es «mañana» en UTC). `ahora` solo se pasa en las pruebas.
 */
export const hoyArgentina = (ahora: Date = new Date()): string => {
  const partes = Object.fromEntries(
    diaEnArgentina
      .formatToParts(ahora)
      .map((parte) => [parte.type, parte.value]),
  );
  return `${partes.year}-${partes.month}-${partes.day}`;
};

const aMs = (fechaIso: string): number => {
  const [anio, mes, dia] = fechaIso.slice(0, 10).split("-").map(Number);
  return Date.UTC(anio, mes - 1, dia);
};

const aIso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Días enteros desde `ultima` hasta `hoy`; null si nunca compró (o la fecha no sirve). */
export const diasSinComprar = (
  ultima: string | null | undefined,
  hoy: string,
): number | null => {
  if (!ultima) return null;
  const dias = Math.round((aMs(hoy) - aMs(ultima)) / MS_DIA);
  return Number.isFinite(dias) ? Math.max(dias, 0) : null;
};

/** «Nunca», «Hoy», «Ayer», «hace 12 días», «hace 3 meses», «hace 2 años». */
export const textoUltimaCompra = (
  ultima: string | null | undefined,
  hoy: string,
): string => {
  const dias = diasSinComprar(ultima, hoy);
  if (dias === null) return "Nunca";
  if (dias === 0) return "Hoy";
  if (dias === 1) return "Ayer";
  if (dias < 60) return `hace ${dias} días`;
  if (dias < 730) {
    const meses = Math.floor(dias / 30);
    return `hace ${meses} meses`;
  }
  return `hace ${Math.floor(dias / 365)} años`;
};

/** Fecha límite: quien compró antes de `hoy − dias` lleva MÁS de `dias` días sin comprar. */
export const fechaCorte = (hoy: string, dias: number): string =>
  aIso(aMs(hoy) - dias * MS_DIA);

/**
 * Filtro de la pantalla → filtro de la API. `nunca` busca los sin compras; un número
 * de días, a quienes su última compra es anterior al corte (los que nunca compraron
 * no entran: tienen su propia opción).
 */
export const filtroSinComprar = (
  valor: unknown,
  hoy: string,
): Record<string, unknown> => {
  if (valor === NUNCA_COMPRO) return { "ultima_compra@is": null };
  const dias = Number(valor);
  return Number.isInteger(dias) && dias > 0
    ? { "ultima_compra@lt": fechaCorte(hoy, dias) }
    : {};
};
