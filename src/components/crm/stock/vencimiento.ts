import { aIsoFecha } from "../domain/format";

/** Días de aviso antes de que venza la mercadería. */
export const DIAS_AVISO_VENCIMIENTO = 7;

export type EstadoVencimiento = "vencido" | "por_vencer" | "ok";

const MS_DIA = 24 * 60 * 60 * 1000;

/** Días desde `hoy` hasta `vence` (negativo: ya venció). Ambas «YYYY-MM-DD». */
export const diasHastaVencer = (vence: string, hoy: string): number => {
  const [a1, m1, d1] = vence.slice(0, 10).split("-").map(Number);
  const [a2, m2, d2] = hoy.slice(0, 10).split("-").map(Number);
  return Math.round(
    (Date.UTC(a1, m1 - 1, d1) - Date.UTC(a2, m2 - 1, d2)) / MS_DIA,
  );
};

export const estadoVencimiento = (
  vence: string | null | undefined,
  hoy: string,
): EstadoVencimiento | null => {
  if (!vence) return null;
  const dias = diasHastaVencer(vence, hoy);
  if (dias < 0) return "vencido";
  return dias <= DIAS_AVISO_VENCIMIENTO ? "por_vencer" : "ok";
};

/** «Vencido hace 2 días», «Vence hoy», «Vence mañana», «Vence en 5 días». */
export const textoVencimiento = (vence: string, hoy: string): string => {
  const dias = diasHastaVencer(vence, hoy);
  if (dias < 0) return `Vencido hace ${-dias} ${dias === -1 ? "día" : "días"}`;
  if (dias === 0) return "Vence hoy";
  if (dias === 1) return "Vence mañana";
  return `Vence en ${dias} días`;
};

/** Último día (inclusive) que cuenta como «por vencer», en «YYYY-MM-DD». */
export const limitePorVencer = (): string => {
  const limite = new Date();
  limite.setDate(limite.getDate() + DIAS_AVISO_VENCIMIENTO);
  return aIsoFecha(limite);
};
