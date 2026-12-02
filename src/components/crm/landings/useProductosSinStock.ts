import { useQuery } from "@tanstack/react-query";
import { useDataProvider } from "ra-core";

import { useModulos } from "../providers/authProvider";
import { traerTodo } from "../shared/traerTodo";

const UN_MINUTO = 60 * 1000;
const NINGUNO: ReadonlySet<number> = new Set();

/**
 * Los productos que la página publicada NO lista por falta de stock (controlan stock y tienen 0 o menos:
 * estado «sin_stock» de stock_resumen), para que la vista previa del editor muestre lo mismo. Solo con el
 * módulo Stock: sin él la base no deja leer el stock (y si la cuenta no lo tiene, la página no lo mira).
 * Un error no frena la vista previa: se muestran todos.
 */
export const useProductosSinStock = (): ReadonlySet<number> => {
  const dataProvider = useDataProvider();
  const conStock = useModulos().tiene("stock");
  const { data } = useQuery({
    // Empieza con «productos»: se refresca junto con el catálogo
    queryKey: ["productos", "sin-stock"],
    enabled: conStock,
    staleTime: UN_MINUTO,
    queryFn: async () =>
      new Set(
        (
          await traerTodo<{ id: number }>(dataProvider, "stock", {
            sort: { field: "id", order: "ASC" },
            filter: { estado: "sin_stock" },
            meta: { columns: ["id"] },
          })
        ).map((producto) => producto.id),
      ),
  });
  return conStock && data ? data : NINGUNO;
};
