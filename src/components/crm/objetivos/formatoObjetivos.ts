import {
  formatFecha,
  formatMoneda,
  formatNumero,
  plural,
} from "../domain/format";
import { esMonto } from "../domain/objetivos";

/** Meta o logrado según el tipo: pesos para el monto, número para las cantidades. */
export const valorObjetivo = (tipo: string, valor: number): string =>
  esMonto(tipo) ? formatMoneda(valor) : formatNumero(valor);

/** «Cumplió 2 de 3 metas»; sin nada que contar todavía, lo dice. */
export const textoCumplidas = (cumplidas: number, metas: number): string =>
  metas === 0
    ? "Todavía no hay nada que contar"
    : `Cumplió ${formatNumero(cumplidas)} de ${plural(metas, "meta", "metas")}`;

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
