import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useGetList } from "ra-core";
import { useCallback, useMemo } from "react";

import type { RaRecord } from "ra-core";

import { useCrmDataProvider } from "../providers/dataProvider";
import type { EstadoStock, TipoMovimiento } from "./logica";

/** Un producto con su stock (vista `stock_resumen`). */
export interface ProductoStock extends RaRecord<number> {
  nombre: string;
  precio: number;
  activo: boolean;
  controla_stock: boolean;
  stock_minimo: number;
  /** Suma de los movimientos (0 si el producto no controla stock: mirá `controla_stock`). */
  stock_actual: number | null;
  /** precio × stock_actual */
  valor: number | null;
  estado: EstadoStock;
  ultimo_movimiento: string | null;
  /** Código interno (SKU) y de barras: se muestran para reconocer el producto en el depósito. */
  codigo?: string | null;
  codigo_barras?: string | null;
  /** Vencimiento de la mercadería («YYYY-MM-DD»); null: no se controla. */
  vence_en?: string | null;
}

/** Un movimiento (vista `stock_movimientos_resumen`): cantidad con signo. */
export interface MovimientoStock extends RaRecord<number> {
  producto_id: number;
  tipo: string;
  cantidad: number;
  motivo: string | null;
  oportunidad_id: number | null;
  usuario_nombre: string | null;
  creado_en: string;
}

/** Llamadas a las funciones de la base (corren con los permisos de la persona). */
export const useStockApi = () => {
  const dataProvider = useCrmDataProvider();
  const queryClient = useQueryClient();
  const refrescar = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["stock"] }),
        queryClient.invalidateQueries({ queryKey: ["stock_movimientos"] }),
      ]),
    [queryClient],
  );
  return useMemo(
    () => ({
      /** Anota una entrada, una salida o un recuento; devuelve el stock que queda. */
      registrar: async (
        producto: number,
        tipo: TipoMovimiento,
        cantidad: number,
        motivo: string,
      ) => {
        const resultado = await dataProvider.rpc<number>("stock_registrar", {
          p_producto: producto,
          p_tipo: tipo,
          p_cantidad: cantidad,
          p_motivo: motivo.trim(),
        });
        await refrescar();
        return resultado;
      },
      /**
       * Corrige el stock con un recuento (el archivo manda): hasta 500 productos por llamada.
       * Devuelve cuántos corrigió, cuántos ya estaban igual y los que no se pudieron aplicar.
       */
      recontar: async (
        items: {
          producto_id: number;
          cantidad: number;
          minimo: number | null;
        }[],
      ) => {
        const r = await dataProvider.rpc<{
          procesados: number;
          sin_cambios: number;
          errores: { producto_id: number | null; motivo: string }[];
        }>("stock_recontar", { p_items: items });
        await refrescar();
        return r;
      },
      /** Empieza (o deja) de controlar el stock de un producto y fija su mínimo. */
      configurar: async (
        producto: number,
        controla: boolean,
        minimo: number,
        inicial: number | null,
      ) => {
        await dataProvider.rpc<void>("stock_configurar", {
          p_producto: producto,
          p_controla: controla,
          p_minimo: minimo,
          p_inicial: inicial,
        });
        await refrescar();
      },
    }),
    [dataProvider, refrescar],
  );
};

export interface ResumenGeneral {
  controlados: number;
  sin_stock: number;
  bajos: number;
  sin_control: number;
  valor: number;
  total: number;
}

/**
 * Los números de arriba de la pantalla, calculados en la base (función stock_resumen_general):
 * cuentan todos los productos aunque sean miles, no solo los primeros que trae una lista.
 */
export const useResumenGeneral = () => {
  const dataProvider = useCrmDataProvider();
  const { data, isPending } = useQuery({
    queryKey: ["stock", "resumen-general"],
    staleTime: 30_000,
    queryFn: () => dataProvider.rpc<ResumenGeneral>("stock_resumen_general"),
  });
  return useMemo(
    () => ({
      isPending,
      controlados: data?.controlados ?? 0,
      sinStock: data?.sin_stock ?? 0,
      bajos: data?.bajos ?? 0,
      sinControl: data?.sin_control ?? 0,
      valor: Number(data?.valor ?? 0),
      total: data?.total ?? 0,
    }),
    [data, isPending],
  );
};

/** Historial de un producto: lo más nuevo primero. */
export const useMovimientos = (productoId: number) =>
  useGetList<MovimientoStock>("stock_movimientos", {
    pagination: { page: 1, perPage: 100 },
    sort: { field: "creado_en", order: "DESC" },
    filter: { producto_id: productoId },
  });
