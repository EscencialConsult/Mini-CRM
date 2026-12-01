import type { DataProvider, RaRecord } from "ra-core";

/** Lo máximo que devuelve la API en una sola respuesta (el tope de PostgREST). */
export const FILAS_POR_PAGINA = 1000;
/** Para que un error o un catálogo enorme no deje la pantalla pidiendo páginas sin fin. */
const MAXIMO_PAGINAS = 50;

/**
 * Trae TODAS las filas de un recurso, página por página. Un solo pedido de más de 1.000 filas se
 * corta en silencio en el servidor: con un catálogo de 1.900 productos, los últimos 900 no
 * aparecerían en los selectores ni en los totales.
 */
export const traerTodo = async <T extends RaRecord>(
  dataProvider: Pick<DataProvider, "getList">,
  resource: string,
  params: {
    sort: { field: string; order: "ASC" | "DESC" };
    filter?: Record<string, unknown>;
    meta?: Record<string, unknown>;
  },
): Promise<T[]> => {
  const filas: T[] = [];
  for (let pagina = 1; pagina <= MAXIMO_PAGINAS; pagina++) {
    const { data, total } = await dataProvider.getList<T>(resource, {
      pagination: { page: pagina, perPage: FILAS_POR_PAGINA },
      sort: params.sort,
      filter: params.filter ?? {},
      meta: params.meta,
    });
    filas.push(...data);
    // Termina cuando la página vino incompleta o ya se trajo el total informado
    if (
      data.length < FILAS_POR_PAGINA ||
      (total !== undefined && filas.length >= total)
    ) {
      break;
    }
  }
  return filas;
};
