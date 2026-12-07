import { useQuery } from "@tanstack/react-query";

import type {
  FilaHistorial,
  PeriodoObjetivo,
  PuntajeVendedor,
} from "../domain/objetivos";
import { useCrmDataProvider } from "../providers/dataProvider";

const TREINTA_SEGUNDOS = 30 * 1000;

/**
 * Puntaje del período que contiene `fecha`. La base filtra: el administrador recibe a todo el
 * equipo; el vendedor, solo lo suyo. Sin la migración aplicada la consulta falla (`faltaMigracion`).
 */
export const usePuntaje = (
  periodo: PeriodoObjetivo,
  fecha: string,
  habilitado = true,
) => {
  const dataProvider = useCrmDataProvider();
  return useQuery({
    queryKey: ["objetivos", "puntaje", periodo, fecha],
    queryFn: () =>
      dataProvider.rpc<PuntajeVendedor[]>("objetivos_puntaje", {
        p_periodo: periodo,
        p_fecha: fecha,
      }),
    enabled: habilitado,
    staleTime: TREINTA_SEGUNDOS,
    retry: false,
  });
};

/** Últimas 8 semanas o 6 meses (los topes por defecto de la base). */
export const useHistorial = (periodo: "semanal" | "mensual") => {
  const dataProvider = useCrmDataProvider();
  return useQuery({
    queryKey: ["objetivos", "historial", periodo],
    queryFn: () =>
      dataProvider.rpc<FilaHistorial[]>("objetivos_historial", {
        p_periodo: periodo,
      }),
    staleTime: TREINTA_SEGUNDOS,
    retry: false,
  });
};
