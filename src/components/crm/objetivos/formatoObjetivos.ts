import { formatFecha, formatMoneda, formatNumero } from "../domain/format";
import { esMonto } from "../domain/objetivos";

/** Meta o logrado según el tipo: pesos para el monto, número para las cantidades. */
export const valorObjetivo = (tipo: string, valor: number): string =>
  esMonto(tipo) ? formatMoneda(valor) : formatNumero(valor);

export const NOTA_VENTAS_COMPARTIDAS =
  "Si una venta tiene varios responsables, cuenta completa para cada uno.";

export const textoRango = (desde: string, hasta: string): string =>
  desde === hasta
    ? formatFecha(desde)
    : `Del ${formatFecha(desde)} al ${formatFecha(hasta)}`;

/** Aclaración de un período recortado por la vigencia: «cuenta del 10/06 al 11/06». */
export const textoCuenta = (desde: string, hasta: string): string =>
  desde === hasta
    ? `cuenta solo el ${formatFecha(desde)}`
    : `cuenta del ${formatFecha(desde)} al ${formatFecha(hasta)}`;
