import { useQuery } from "@tanstack/react-query";

import type { AvanceObjetivo } from "../domain/objetivos";
import { useCrmDataProvider } from "../providers/dataProvider";

const TREINTA_SEGUNDOS = 30 * 1000;

/**
 * Avance de los objetivos en el período que contiene `fecha` (YYYY-MM-DD). La base filtra: el
 * administrador recibe los de toda la cuenta; el vendedor, solo los suyos. Si la migración todavía
 * no está aplicada (no existe la RPC), la consulta falla y quien la usa lo muestra sin romper.
 */
export const useObjetivosAvance = (fecha: string, habilitado = true) => {
  const dataProvider = useCrmDataProvider();
  return useQuery({
    queryKey: ["objetivos", "avance", fecha],
    queryFn: () =>
      dataProvider.rpc<AvanceObjetivo[]>("objetivos_avance", {
        p_fecha: fecha,
      }),
    enabled: habilitado,
    staleTime: TREINTA_SEGUNDOS,
    retry: false,
  });
};
