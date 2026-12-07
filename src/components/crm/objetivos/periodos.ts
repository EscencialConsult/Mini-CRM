import { formatFecha, parseFechaLocal } from "../domain/format";
import { periodoDe, type PeriodoObjetivo } from "../domain/objetivos";

/** Opciones del selector de Resultados. */
export const VISTAS_PERIODO: readonly { id: PeriodoObjetivo; name: string }[] =
  [
    { id: "diario", name: "Día" },
    { id: "semanal", name: "Semana" },
    { id: "mensual", name: "Mes" },
  ];

const diaSemana = new Intl.DateTimeFormat("es-AR", { weekday: "long" });
const mesLargo = new Intl.DateTimeFormat("es-AR", {
  month: "long",
  year: "numeric",
});
const diaMes = new Intl.DateTimeFormat("es-AR", {
  day: "2-digit",
  month: "2-digit",
});
const mesCorto = new Intl.DateTimeFormat("es-AR", { month: "short" });

const mayuscula = (texto: string): string =>
  texto.charAt(0).toUpperCase() + texto.slice(1);

/** Título del período elegido: «Lunes 07/12/2026», «Del … al …», «Diciembre de 2026». */
export const tituloPeriodo = (
  periodo: PeriodoObjetivo,
  fecha: string,
): string => {
  const { desde, hasta } = periodoDe(periodo, fecha);
  if (periodo === "diario") {
    return `${mayuscula(diaSemana.format(parseFechaLocal(desde)))} ${formatFecha(desde)}`;
  }
  if (periodo === "semanal") {
    return `Del ${formatFecha(desde)} al ${formatFecha(hasta)}`;
  }
  return mayuscula(mesLargo.format(parseFechaLocal(desde)));
};

/** Encabezado corto de una columna del historial: «30/11» (semana) o «Dic» (mes). */
export const columnaPeriodo = (
  periodo: "semanal" | "mensual",
  desde: string,
): string =>
  periodo === "semanal"
    ? diaMes.format(parseFechaLocal(desde))
    : mayuscula(mesCorto.format(parseFechaLocal(desde)).replace(".", ""));
