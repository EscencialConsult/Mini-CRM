import type { PedidoHistorial } from "../domain/types";

/** «45 s», «12 min», «1 h 5 min», «2 h». */
export const formatDuracion = (milisegundos: number): string => {
  const minutos = Math.round(milisegundos / 60_000);
  if (minutos < 1) return `${Math.max(1, Math.round(milisegundos / 1000))} s`;
  if (minutos < 60) return `${minutos} min`;
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  return resto ? `${horas} h ${resto} min` : `${horas} h`;
};

export const milisegundosEntre = (
  desde: string | null | undefined,
  hasta: string | null | undefined,
): number | null => {
  if (!desde || !hasta) return null;
  const diferencia = new Date(hasta).getTime() - new Date(desde).getTime();
  return Number.isFinite(diferencia) && diferencia >= 0 ? diferencia : null;
};

/** La primera vez que el pedido pasó por alguno de esos estados. */
const primeraVez = (
  historial: PedidoHistorial[],
  estados: PedidoHistorial["estado"][],
): string | null =>
  historial
    .filter((registro) => estados.includes(registro.estado))
    .map((registro) => registro.fecha)
    .sort()[0] ?? null;

export interface TiemposPedido {
  /** De «Nuevo» a que empieza a armarse. */
  espera: number | null;
  /** De «En preparación» a «En camino» / «Listo para retirar». */
  armado: number | null;
  /** De salir a «Entregado». */
  entrega: number | null;
  /** De que entró a que se entregó. */
  total: number | null;
}

/** Los tiempos de un pedido, a partir de su historial de estados. */
export const tiemposDelPedido = (
  historial: PedidoHistorial[],
  creadoEn: string,
  entregadoEn: string | null,
): TiemposPedido => {
  const preparacion = primeraVez(historial, ["en_preparacion"]);
  const salida = primeraVez(historial, ["en_camino", "listo_para_retirar"]);
  return {
    espera: milisegundosEntre(creadoEn, preparacion),
    armado: milisegundosEntre(preparacion, salida),
    entrega: milisegundosEntre(salida, entregadoEn),
    total: milisegundosEntre(creadoEn, entregadoEn),
  };
};
