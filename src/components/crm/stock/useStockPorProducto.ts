import { useQuery } from "@tanstack/react-query";
import { useDataProvider, useGetList } from "ra-core";
import { useMemo } from "react";

import { useModulos } from "../providers/authProvider";
import { traerTodo } from "../shared/traerTodo";
import type { ProductoStock } from "./useStock";

const UN_MINUTO = 60 * 1000;

/**
 * El stock de cada producto, para mostrarlo en otras pantallas (Productos y las líneas de una
 * venta). Solo se pide si la cuenta y la persona tienen el módulo Stock: sin él no hay nada
 * que mostrar y la base no lo permitiría. Solo incluye los productos que controlan stock.
 */
export const useStockPorProducto = () => {
  const { tiene } = useModulos();
  const dataProvider = useDataProvider();
  const habilitado = tiene("stock");
  const { data, isPending } = useQuery({
    queryKey: ["stock", "por-producto"],
    enabled: habilitado,
    staleTime: UN_MINUTO,
    // Solo los que controlan stock (el resto no tiene nada que mostrar): menos filas, todas las páginas
    queryFn: () =>
      traerTodo<ProductoStock>(dataProvider, "stock", {
        sort: { field: "nombre", order: "ASC" },
        filter: { controla_stock: true },
        meta: {
          columns: [
            "id",
            "controla_stock",
            "stock_actual",
            "stock_minimo",
            "estado",
          ],
        },
      }),
  });
  return useMemo(
    () => ({
      habilitado,
      // Mientras llega la lista no se sabe si el producto controla stock: no mostrar «sin control» antes de tiempo
      cargando: habilitado && isPending,
      porId: new Map((data ?? []).map((producto) => [producto.id, producto])),
    }),
    [habilitado, data, isPending],
  );
};

/** Cuántos productos activos hay para reponer (stock bajo o sin stock): el aviso del menú. */
export const useConteoParaReponer = (activo: boolean): number => {
  const { total } = useGetList<ProductoStock>(
    "stock",
    {
      pagination: { page: 1, perPage: 1 },
      sort: { field: "nombre", order: "ASC" },
      filter: { "estado@in": "(bajo,sin_stock)", activo: true },
      meta: { columns: ["id"] },
    },
    { enabled: activo, staleTime: 60_000, refetchInterval: 120_000 },
  );
  return activo ? (total ?? 0) : 0;
};
