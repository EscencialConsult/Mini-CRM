import { getSupabaseClient } from "../../providers/supabase";
import {
  claveNombre,
  descripcionConCodigos,
  resumirResultadoStock,
  tandas,
  type Analisis,
  type FilaAnalizada,
  type FilaProducto,
  type ProductoExistente,
} from "./interpretar";

/**
 * ¿La base tiene las columnas `productos.codigo_barras` y `productos.codigo` (migración 20261204100000)?
 * Con `true`: los códigos se guardan en sus columnas, la descripción queda vacía y los productos que ya existen
 * se reconocen también por código. Con `false` (hasta que se aplique la migración): los códigos van en la
 * descripción, como antes, y el cruce con lo existente es solo por nombre. Cambiar a `true` al aplicarla.
 */
export const PRODUCTOS_CON_CODIGOS = true;

const PAGINA = 1000;
/** Productos por request al crear (y por tanda de reintento). */
export const TANDA = 200;
/** Ítems por llamada a `stock_cargar`. */
export const TANDA_STOCK = 500;
/** Nombres por consulta al buscar ids (la lista viaja en la URL). */
const TANDA_NOMBRES = 100;
/** Actualizaciones de precio en paralelo. */
const PARALELO = 10;
const ESPERAS_REINTENTO_MS = [1500, 4000];

interface FilaExistente {
  id: number | string;
  nombre: string;
  precio: number | string;
  codigo_barras?: string | null;
  codigo?: string | null;
}

/** Todos los productos que ya hay en el CRM (los que la persona puede ver), de a mil. */
export const cargarExistentes = async (): Promise<ProductoExistente[]> => {
  const supabase = getSupabaseClient();
  const salida: ProductoExistente[] = [];
  // Texto (no un literal) para que el tipo de la fila lo decida este archivo y no el de las columnas
  const columnas: string = PRODUCTOS_CON_CODIGOS
    ? "id, nombre, precio, codigo_barras, codigo"
    : "id, nombre, precio";
  for (let desde = 0; ; desde += PAGINA) {
    const { data: crudo, error } = await supabase
      .from("productos")
      .select(columnas)
      .order("id")
      .range(desde, desde + PAGINA - 1);
    if (error) throw new Error(error.message);
    const data = crudo as unknown as FilaExistente[] | null;
    for (const fila of data ?? []) {
      salida.push({
        id: Number(fila.id),
        nombre: String(fila.nombre),
        precio: Number(fila.precio),
        ...(PRODUCTOS_CON_CODIGOS
          ? {
              codigoBarras: fila.codigo_barras ?? null,
              codigo: fila.codigo ?? null,
            }
          : {}),
      });
    }
    if ((data?.length ?? 0) < PAGINA) return salida;
  }
};

export interface Progreso {
  fase: "crear" | "actualizar" | "stock";
  hechas: number;
  total: number;
  /** Aviso de lo que está pasando (por ejemplo un reintento). */
  nota?: string;
}

export interface Fallida {
  fila: FilaProducto;
  motivo: string;
}

export interface ResultadoStock {
  cargados: number;
  /** Ítems de stock que no se pudieron cargar (por tanda que falló). */
  fallidos: number;
  /** Primer motivo de un fallo, si lo hubo. */
  error: string | null;
}

export interface ResultadoCarga {
  creados: number;
  actualizados: number;
  /** Ya estaban cuando se intentó crearlos (los creó otra persona, o un intento anterior que se cortó). */
  yaExistian: number;
  fallidas: Fallida[];
  /** Null si no se pidió cargar stock. */
  stock: ResultadoStock | null;
}

export type LlamarRpc = (
  funcion: string,
  args: Record<string, unknown>,
) => Promise<unknown>;

export interface OpcionesCarga {
  /** Cargar stock inicial y mínimo de los productos nuevos que lo traen (requiere el módulo Stock). */
  conStock: boolean;
  rpc: LlamarRpc;
}

interface ErrorBase {
  message?: string;
  code?: string;
}

/** ¿El fallo es de la conexión o del servidor (vale la pena reintentar la misma tanda)? */
const esDeConexion = (error: ErrorBase | null, status?: number): boolean =>
  !!error &&
  (status === 0 ||
    (status !== undefined && status >= 500) ||
    (!error.code &&
      /fetch|network|failed to|load failed|timeout|abort/i.test(
        error.message ?? "",
      )));

/** Un motivo que entienda quien carga el archivo. */
const motivoDe = (error: ErrorBase): string => {
  if (error.code === "23505") return "Ya existe un producto con ese nombre";
  if (error.code === "23514")
    return "La base no aceptó el nombre o el precio de este producto";
  if (error.code === "42501") return "No tenés permiso para cargar productos";
  return error.message || "La base rechazó el producto";
};

const esperar = (ms: number) =>
  new Promise((resolver) => setTimeout(resolver, ms));

/** Repite una operación mientras falle por la conexión (hasta 3 intentos en total). */
const conReintento = async <
  T extends { error: ErrorBase | null; status?: number },
>(
  operacion: () => PromiseLike<T>,
  avisar: (nota: string | undefined) => void,
): Promise<T> => {
  let resultado = await operacion();
  for (const espera of ESPERAS_REINTENTO_MS) {
    if (!esDeConexion(resultado.error, resultado.status)) break;
    avisar("Se cortó la conexión: reintentando…");
    await esperar(espera);
    resultado = await operacion();
  }
  avisar(undefined);
  return resultado;
};

/** Lo que se inserta de cada producto nuevo (con las columnas de códigos o, si faltan, con los códigos en la descripción). */
export const aRegistro = (
  fila: FilaProducto,
  conCodigos: boolean = PRODUCTOS_CON_CODIGOS,
) => ({
  nombre: fila.nombre,
  precio: fila.precio,
  activo: true,
  ...(conCodigos
    ? {
        descripcion: null,
        codigo_barras: fila.codigoBarras,
        codigo: fila.codigo,
      }
    : { descripcion: descripcionConCodigos(fila) }),
});

/** Los ids de productos por nombre (en tandas, sin traer el catálogo entero). Clave: nombre sin mayúsculas ni espacios de más. */
export const idsPorNombre = async (
  nombres: readonly string[],
): Promise<Map<string, number>> => {
  const supabase = getSupabaseClient();
  const ids = new Map<string, number>();
  const entrecomillar = (n: string) =>
    `"${n.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  for (const tanda of tandas([...new Set(nombres)], TANDA_NOMBRES)) {
    const { data, error } = await supabase
      .from("productos")
      .select("id, nombre")
      .filter("nombre", "in", `(${tanda.map(entrecomillar).join(",")})`);
    if (error) throw new Error(error.message);
    for (const fila of data ?? [])
      ids.set(claveNombre(String(fila.nombre)), Number(fila.id));
  }
  return ids;
};

/**
 * Crea los productos nuevos en tandas de 200. Una tanda que falla por la conexión se reintenta; si la
 * base rechaza la tanda, se prueba fila por fila para que una sola mala no tire a las demás. Una tanda
 * que no se pudo hacer no frena las siguientes.
 */
const crearProductos = async (
  filas: FilaAnalizada[],
  resultado: ResultadoCarga,
  ids: Map<number, number>,
  alAvanzar: (p: Progreso) => void,
) => {
  const supabase = getSupabaseClient();
  let hechas = 0;
  const total = filas.length;
  const aviso = (nota: string | undefined) =>
    alAvanzar({ fase: "crear", hechas, total, nota });

  for (const tanda of tandas(filas, TANDA)) {
    const registros = tanda.map((f) => aRegistro(f.fila));
    const lote = await conReintento(
      () => supabase.from("productos").insert(registros).select("id, nombre"),
      aviso,
    );

    if (!lote.error) {
      const creados = new Map(
        (lote.data ?? []).map((r) => [
          claveNombre(String(r.nombre)),
          Number(r.id),
        ]),
      );
      for (const f of tanda) {
        const id = creados.get(claveNombre(f.fila.nombre));
        if (id !== undefined) ids.set(f.fila.numero, id);
      }
      resultado.creados += tanda.length;
    } else if (esDeConexion(lote.error, lote.status)) {
      for (const f of tanda) {
        resultado.fallidas.push({
          fila: f.fila,
          motivo: "No se pudo conectar con el servidor (se reintentó 3 veces)",
        });
      }
    } else {
      // La base rechazó la tanda entera: se prueba fila por fila
      for (const f of tanda) {
        const una = await conReintento(
          () =>
            supabase
              .from("productos")
              .insert(aRegistro(f.fila))
              .select("id")
              .single(),
          aviso,
        );
        if (!una.error) {
          resultado.creados += 1;
          ids.set(f.fila.numero, Number(una.data.id));
        } else if (una.error.code === "23505") {
          resultado.yaExistian += 1;
        } else {
          resultado.fallidas.push({
            fila: f.fila,
            motivo: esDeConexion(una.error, una.status)
              ? "No se pudo conectar con el servidor (se reintentó 3 veces)"
              : motivoDe(una.error),
          });
        }
      }
    }
    hechas += tanda.length;
    alAvanzar({ fase: "crear", hechas, total });
  }
};

/** Actualiza el precio de los que ya existían, de a 10 en paralelo. */
const actualizarPrecios = async (
  filas: FilaAnalizada[],
  resultado: ResultadoCarga,
  alAvanzar: (p: Progreso) => void,
) => {
  const supabase = getSupabaseClient();
  let hechas = 0;
  const total = filas.length;
  const aviso = (nota: string | undefined) =>
    alAvanzar({ fase: "actualizar", hechas, total, nota });

  for (const grupo of tandas(filas, PARALELO)) {
    const respuestas = await Promise.all(
      grupo.map((f) =>
        conReintento(
          () =>
            supabase
              .from("productos")
              .update({ precio: f.fila.precio })
              .eq("id", f.idExistente as number),
          aviso,
        ),
      ),
    );
    respuestas.forEach((respuesta, i) => {
      if (!respuesta.error) {
        resultado.actualizados += 1;
      } else {
        resultado.fallidas.push({
          fila: grupo[i].fila,
          motivo: esDeConexion(respuesta.error, respuesta.status)
            ? "No se pudo conectar con el servidor (se reintentó 3 veces)"
            : motivoDe(respuesta.error),
        });
      }
    });
    hechas += grupo.length;
    alAvanzar({ fase: "actualizar", hechas, total });
  }
};

/** Stock inicial y mínimo de los productos nuevos, en tandas de 500 (RPC `stock_cargar`). */
const cargarStock = async (
  items: { producto_id: number; inicial: number; minimo: number | null }[],
  opciones: OpcionesCarga,
  alAvanzar: (p: Progreso) => void,
): Promise<ResultadoStock> => {
  const salida: ResultadoStock = { cargados: 0, fallidos: 0, error: null };
  let hechas = 0;
  for (const tanda of tandas(items, TANDA_STOCK)) {
    let hecho = false;
    let respuesta: unknown = null;
    let ultimoError = "";
    for (
      let intento = 0;
      intento <= ESPERAS_REINTENTO_MS.length && !hecho;
      intento++
    ) {
      try {
        respuesta = await opciones.rpc("stock_cargar", { p_items: tanda });
        hecho = true;
      } catch (causa) {
        ultimoError =
          causa instanceof Error ? causa.message : "No se pudo cargar el stock";
        // Solo se repite si parece la conexión: un rechazo de la base no mejora reintentando
        if (
          !/conectar|network|fetch|timeout/i.test(ultimoError) ||
          intento === ESPERAS_REINTENTO_MS.length
        )
          break;
        alAvanzar({
          fase: "stock",
          hechas,
          total: items.length,
          nota: "Se cortó la conexión: reintentando…",
        });
        await esperar(ESPERAS_REINTENTO_MS[intento]);
      }
    }
    if (hecho) {
      // stock_cargar no falla por un ítem malo: lo informa en el resultado
      const parcial = resumirResultadoStock(respuesta, tanda.length);
      salida.cargados += parcial.cargados;
      salida.fallidos += parcial.fallidos;
      salida.error ??= parcial.error;
    } else {
      salida.fallidos += tanda.length;
      salida.error ??= ultimoError;
    }
    hechas += tanda.length;
    alAvanzar({ fase: "stock", hechas, total: items.length });
  }
  return salida;
};

/**
 * Carga lo que decidió el análisis: crea los nuevos, actualiza precios si se pidió y, si el archivo trae
 * stock y la cuenta tiene el módulo, lo carga para los productos NUEVOS (no pisa el stock de los que ya existían).
 */
export const cargarProductos = async (
  analisis: Analisis,
  opciones: OpcionesCarga,
  alAvanzar: (p: Progreso) => void,
): Promise<ResultadoCarga> => {
  const resultado: ResultadoCarga = {
    creados: 0,
    actualizados: 0,
    yaExistian: 0,
    fallidas: [],
    stock: null,
  };
  const ids = new Map<number, number>(); // número de fila → id del producto creado

  if (analisis.crear.length > 0)
    await crearProductos(analisis.crear, resultado, ids, alAvanzar);
  if (analisis.actualizar.length > 0)
    await actualizarPrecios(analisis.actualizar, resultado, alAvanzar);

  if (opciones.conStock) {
    const conStock = analisis.crear.filter((f) => f.fila.stock !== null);
    if (conStock.length > 0) {
      // Los que ya estaban (otro intento) no tienen id todavía: se buscan por nombre, en tandas
      const sinId = conStock.filter((f) => !ids.has(f.fila.numero));
      if (sinId.length > 0) {
        try {
          const porNombre = await idsPorNombre(sinId.map((f) => f.fila.nombre));
          for (const f of sinId) {
            const id = porNombre.get(claveNombre(f.fila.nombre));
            if (
              id !== undefined &&
              !resultado.fallidas.some((x) => x.fila.numero === f.fila.numero)
            ) {
              ids.set(f.fila.numero, id);
            }
          }
        } catch {
          // Si no se pueden buscar, esos quedan sin stock y se informan abajo
        }
      }
      const items = conStock
        .filter((f) => ids.has(f.fila.numero))
        .map((f) => ({
          producto_id: ids.get(f.fila.numero) as number,
          inicial: f.fila.stock as number,
          // Sin mínimo en el archivo se manda null: la base entiende «no cambiar»
          minimo: f.fila.minimo ?? null,
        }));
      resultado.stock =
        items.length > 0
          ? await cargarStock(items, opciones, alAvanzar)
          : { cargados: 0, fallidos: 0, error: null };
      const sinProducto = conStock.length - items.length;
      if (sinProducto > 0) {
        resultado.stock.fallidos += sinProducto;
        resultado.stock.error ??=
          "Algunos productos no se crearon, así que no se les cargó el stock";
      }
    }
  }
  return resultado;
};
