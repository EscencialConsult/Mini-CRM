import { supabaseDataProvider } from "ra-supabase-core";
import {
  HttpError,
  useDataProvider,
  type CreateParams,
  type DataProvider,
  type DeleteManyParams,
  type DeleteParams,
  type GetListParams,
  type GetListResult,
  type GetManyParams,
  type GetManyReferenceParams,
  type GetOneParams,
  type GetOneResult,
  type Identifier,
  type RaRecord,
  type SortPayload,
  type UpdateManyParams,
  type UpdateParams,
} from "ra-core";

import { filtroSinComprar, hoyArgentina } from "../domain/ultimaCompra";
import {
  estadoCuenta,
  motivoSinAplicar,
  type AccionPrueba,
} from "../domain/prueba";
import type {
  CambiosCuenta,
  CambiosUsuario,
  Cuenta,
  EstadoPedido,
  Landing,
  LandingEstadisticas,
  LandingIndicadores,
  NuevaCuenta,
  NuevoUsuario,
  Pedido,
  Usuario,
} from "../domain/types";
import {
  findPublishProblems,
  isValidSlug,
  normalizeLandingContent,
} from "../landings/pagina/schema.ts";
import { getSupabaseClient } from "./supabase";

interface ResourceConfig {
  table: string;
  /** Vista de lectura con nombres ya resueltos (security_invoker). */
  view?: string;
  /** Columnas que la app puede escribir; el resto se descarta antes de enviar. */
  writable: readonly string[];
  /**
   * El filtro `q` busca en la columna `busqueda`: normalizada sin tildes en las
   * vistas, solo en minúsculas en la tabla de usuarios.
   */
  busqueda?: "sin_tildes" | "minusculas";
  /**
   * Varios responsables (columna `asignados`, una lista): el filtro
   * `asignado_a` de la pantalla busca a esa persona entre ellos.
   */
  variosResponsables?: boolean;
  /** Columnas que son listas: el filtro `columna: valor` busca ese valor en la lista. */
  listas?: readonly string[];
  /**
   * Líneas de productos (columna `productos`): el filtro `producto_id: 3`
   * busca las que tienen ese producto.
   */
  lineasProductos?: boolean;
}

const RESOURCES: Record<string, ResourceConfig> = {
  clientes: {
    table: "clientes",
    view: "clientes_resumen",
    writable: [
      "tipo",
      "nombre",
      "apellido",
      "razon_social",
      "documento",
      "telefono",
      "email",
      "direccion",
      "estado",
      "proximo_contacto",
      "asignado_a",
      "etiquetas",
      "canal_id",
    ],
    busqueda: "sin_tildes",
    listas: ["etiquetas"],
  },
  // Cualquiera crea; renombrar, cambiar el color y borrar es de quien tiene el módulo (RLS)
  etiquetas: {
    table: "etiquetas",
    view: "etiquetas_resumen",
    writable: ["nombre", "color"],
  },
  // Catálogo del módulo Productos; un producto en uso no se borra, se desactiva
  productos: {
    table: "productos",
    view: "productos_resumen",
    writable: [
      "nombre",
      "descripcion",
      "precio",
      "activo",
      // Grant de columna en 20261204100000; la base los recorta (vacío = null)
      "codigo_barras",
      "codigo",
      // Grant de columna en 20261211100000: la base las normaliza (sin repetidas, hasta 10)
      "etiquetas",
      // Grant de columna en 20261214100000
      "vence_en",
    ],
    // `busqueda` de productos_resumen incluye los dos códigos y los nombres de las etiquetas
    busqueda: "sin_tildes",
    listas: ["etiquetas"],
  },
  // Stock: cuánto hay de cada producto y sus movimientos. Solo lectura: se escriben con
  // las funciones stock_registrar / stock_configurar y el descuento automático de las ventas
  stock: {
    table: "productos",
    view: "stock_resumen",
    writable: [],
    busqueda: "sin_tildes",
  },
  stock_movimientos: {
    table: "stock_movimientos",
    view: "stock_movimientos_resumen",
    writable: [],
  },
  // Historial de difusiones por WhatsApp: solo lectura (las escribe la función `kapso-difusion`)
  difusiones: {
    table: "difusiones",
    writable: [],
  },
  // Solo el administrador (RLS); el canal del sistema (Landing) no se borra
  canales: {
    table: "canales",
    view: "canales_resumen",
    writable: ["nombre", "activo"],
  },
  // Título (`producto_servicio`) e importe salen de las líneas: los calcula la base
  oportunidades: {
    table: "oportunidades",
    view: "oportunidades_resumen",
    writable: [
      "cliente_id",
      "productos",
      "canal_id",
      "descripcion",
      "etapa",
      "probabilidad",
      "resultado",
      "fecha_cierre_estimada",
      // Al cerrar se elige; vacía, la base pone hoy (y la borra si se reabre)
      "fecha_cierre",
      "motivo_perdida_tipo",
      "motivo_perdida",
      "asignados",
    ],
    busqueda: "sin_tildes",
    variosResponsables: true,
    lineasProductos: true,
  },
  // Pedidos: el estado, el origen y la clave los maneja la base
  // (pedido_cambiar_estado); el título y el total salen de las líneas
  pedidos: {
    table: "pedidos",
    view: "pedidos_resumen",
    writable: [
      "cliente_id",
      "tipo_entrega",
      "direccion",
      "entrega_en",
      "productos",
      "nota",
      // Grant de columna en 20261214100000: la base los completa al pasar a En preparación / En camino
      "armado_por",
      "repartidor_id",
    ],
    busqueda: "sin_tildes",
    lineasProductos: true,
  },
  // Cada cambio de estado de un pedido; solo lectura
  pedido_historial: {
    table: "pedido_historial",
    writable: [],
  },
  // Módulo Ventas: las mismas oportunidades, solo lectura (la base muestra las
  // cerradas a quien tiene el módulo aunque no tenga Tablero)
  ventas: {
    table: "oportunidades",
    view: "oportunidades_resumen",
    writable: [],
    busqueda: "sin_tildes",
    variosResponsables: true,
    lineasProductos: true,
  },
  actividades: {
    table: "actividades",
    view: "actividades_resumen",
    writable: [
      "tipo",
      "cliente_id",
      "oportunidad_id",
      "titulo",
      "descripcion",
      "fecha",
      "completada",
      "asignados",
      "repite",
    ],
    busqueda: "sin_tildes",
    variosResponsables: true,
  },
  usuarios: {
    table: "usuarios",
    writable: ["nombre", "apellido"],
    busqueda: "minusculas",
  },
  auditoria: {
    table: "auditoria",
    view: "auditoria_resumen",
    writable: [],
    busqueda: "sin_tildes",
  },
  // Estado y versión publicada solo cambian por landing_publicar / landing_despublicar
  landings: {
    table: "landings",
    writable: ["nombre", "slug", "borrador"],
  },
  // Sin esta entrada las escrituras salen vacías. Meta, peso, días y fechas de una
  // meta cargada se cambian juntos con objetivo_cambiar; acá, anular y activar
  objetivos: {
    table: "objetivos",
    writable: [
      "usuario_id",
      "tipo",
      "meta",
      "periodo",
      "vigente_desde",
      "vigente_hasta",
      "activo",
    ],
  },
};

const BUCKET_IMAGENES_LANDING = "landing-imagenes";

/** Lo que falta para publicar, con el mismo criterio que muestra el editor. */
export class LandingNoLista extends Error {
  constructor(readonly problems: string[]) {
    super("landing_no_lista");
  }
}

const MENSAJE_DOCUMENTO_DUPLICADO = "Ya existe un cliente con ese documento";
const MENSAJE_SIN_PERMISO = "No tenés permiso para realizar esta acción";
const MENSAJE_ETIQUETA_DUPLICADA = "Ya existe una etiqueta con ese nombre";
const MENSAJE_PRODUCTO_DUPLICADO = "Ya existe un producto con ese nombre";
const MENSAJE_CANAL_DUPLICADO = "Ya existe un canal con ese nombre";

interface PostgrestErrorBody {
  code?: string;
  message?: string;
  details?: string;
}

const traducirError = (error: unknown): unknown => {
  if (!(error instanceof HttpError)) return error;
  const body = (error.body ?? {}) as PostgrestErrorBody;
  const texto = `${body.message ?? ""} ${body.details ?? ""}`;

  if (body.code === "23505" && texto.includes("landings_slug_key")) {
    return new HttpError("Ya existe una landing con esa dirección", 409, {
      ...body,
      errors: { slug: "Ya existe una landing con esa dirección" },
    });
  }
  if (body.code === "23505" && texto.includes("etiquetas_nombre_key")) {
    return new HttpError(MENSAJE_ETIQUETA_DUPLICADA, 409, {
      ...body,
      errors: { nombre: MENSAJE_ETIQUETA_DUPLICADA },
    });
  }
  if (body.code === "23505" && texto.includes("productos_nombre_key")) {
    return new HttpError(MENSAJE_PRODUCTO_DUPLICADO, 409, {
      ...body,
      errors: { nombre: MENSAJE_PRODUCTO_DUPLICADO },
    });
  }
  if (body.code === "23505" && texto.includes("canales_nombre_key")) {
    return new HttpError(MENSAJE_CANAL_DUPLICADO, 409, {
      ...body,
      errors: { nombre: MENSAJE_CANAL_DUPLICADO },
    });
  }
  if (body.code === "23505" && texto.includes("clientes_documento_key")) {
    return new HttpError(MENSAJE_DOCUMENTO_DUPLICADO, 409, {
      ...body,
      errors: { documento: MENSAJE_DOCUMENTO_DUPLICADO },
    });
  }
  if (body.code === "23514" && texto.includes("clientes_documento")) {
    return new HttpError("El documento no es válido", 400, {
      ...body,
      errors: { documento: "El documento no es válido" },
    });
  }
  if (body.code === "42501") {
    // Los de la base («permission denied…», «row-level security…») vienen en inglés: los propios, en español
    const crudo =
      /permission denied|row-level security|violates .*policy/i.test(
        body.message ?? "",
      );
    return new HttpError(
      (!crudo && body.message) || MENSAJE_SIN_PERMISO,
      403,
      body,
    );
  }
  if (
    body.code === "23514" &&
    /productos_codigo(_barras)?_formato/.test(texto)
  ) {
    return new HttpError("El código admite hasta 40 caracteres", 400, body);
  }
  // Reglas de la base con mensaje propio (producto en uso, inactivo…)
  if (
    (body.code === "23503" || body.code === "23514") &&
    body.message &&
    !texto.includes("constraint")
  ) {
    return new HttpError(body.message, 409, body);
  }
  // Un producto con movimientos de stock no se borra: se deja de controlar y se desactiva
  if (body.code === "23503" && texto.includes("stock_movimientos")) {
    return new HttpError(
      "Este producto tiene movimientos de stock y no se puede borrar: dejá de controlar su stock y desactivalo",
      409,
      body,
    );
  }
  if (body.code === "23503") {
    return new HttpError(
      "El registro está vinculado a otros datos y no se puede modificar así",
      409,
      body,
    );
  }
  const generico = mensajeDeLaBaseEnIngles(body);
  if (generico) return new HttpError(generico, error.status, body);
  return error;
};

/**
 * Los mensajes por defecto de Postgres y PostgREST están en inglés y son técnicos («violates check constraint…»):
 * el cliente ve uno en español según la clase de error. Los mensajes propios de las funciones (raise exception en
 * español) no coinciden con estos textos y pasan tal cual.
 */
const mensajeDeLaBaseEnIngles = (body: PostgrestErrorBody): string | null => {
  const mensaje = body.message ?? "";
  // Sin respuesta del servidor postgrest-js devuelve «TypeError: Failed to fetch» (sin código)
  if (
    !body.code &&
    /failed to fetch|networkerror|load failed|network request failed/i.test(
      mensaje,
    )
  )
    return "No se pudo conectar con el servidor. Revisá tu conexión e intentá de nuevo";
  if (/duplicate key value/i.test(mensaje))
    return "Ya existe un registro con esos datos";
  if (/violates check constraint/i.test(mensaje))
    return "Alguno de los datos no es válido: revisalos e intentá de nuevo";
  if (/violates not-null constraint/i.test(mensaje))
    return "Falta completar un dato obligatorio";
  if (/value too long/i.test(mensaje))
    return "Alguno de los textos es demasiado largo";
  if (/out of range|numeric field overflow/i.test(mensaje))
    return "Alguno de los números es demasiado grande";
  if (/invalid input (syntax|value)/i.test(mensaje))
    return "Alguno de los datos no tiene el formato correcto";
  if (/statement timeout|canceling statement/i.test(mensaje))
    return "La consulta tardó demasiado: probá de nuevo o con un filtro más acotado";
  if (/^PGRST/.test(body.code ?? ""))
    return "No se pudo completar la operación. Probá de nuevo en un momento";
  return null;
};

/**
 * El texto para el cliente de un error de Supabase/PostgREST que NO pasó por el dataProvider (cliente directo,
 * importaciones fila por fila): misma traducción que el resto de la app.
 */
export const textoDeErrorDeLaBase = (
  error:
    { code?: string; message?: string; details?: string } | null | undefined,
  porDefecto = "No se pudo completar la operación",
): string => {
  if (!error?.message) return porDefecto;
  const traducido = traducirError(new HttpError(error.message, 400, error));
  return traducido instanceof Error && traducido.message
    ? traducido.message
    : porDefecto;
};

const guard = async <T>(run: () => Promise<T>): Promise<T> => {
  try {
    return await run();
  } catch (error) {
    throw traducirError(error);
  }
};

/** Quita caracteres que PostgREST interpreta dentro de un filtro o de un LIKE. */
const sanearBusqueda = (termino: string): string =>
  termino
    .replace(/[,()*"%_:\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const sinTildes = (texto: string): string =>
  texto.normalize("NFD").replace(/\p{M}/gu, "");

/** `asignado_a: id` → `asignados@cs: {id}` (la lista contiene a esa persona). */
const aFiltroResponsables = (
  resource: string,
  filter: Record<string, unknown> | undefined,
): Record<string, unknown> => {
  const { asignado_a: responsable, ...resto } = filter ?? {};
  if (!RESOURCES[resource]?.variosResponsables) return filter ?? {};
  return typeof responsable === "string" && responsable
    ? { ...resto, "asignados@cs": `{${responsable}}` }
    : resto;
};

/** `etiquetas: 3` → `etiquetas@cs: {3}` (la lista contiene ese valor). */
const aFiltroListas = (
  resource: string,
  filter: Record<string, unknown>,
): Record<string, unknown> => {
  const listas = RESOURCES[resource]?.listas ?? [];
  if (!listas.length) return filter;
  return Object.fromEntries(
    Object.entries(filter).map(([clave, valor]) =>
      listas.includes(clave) &&
      (typeof valor === "number" || (typeof valor === "string" && valor))
        ? [`${clave}@cs`, `{${valor}}`]
        : [clave, valor],
    ),
  );
};

/** `producto_id: 3` → `productos@cs: [{"producto_id":3}]` (alguna línea con ese producto). */
const aFiltroProducto = (
  resource: string,
  filter: Record<string, unknown>,
): Record<string, unknown> => {
  const { producto_id: producto, ...resto } = filter;
  if (!RESOURCES[resource]?.lineasProductos) return filter;
  const id = Number(producto);
  return producto !== undefined && producto !== "" && Number.isInteger(id)
    ? { ...resto, "productos@cs": JSON.stringify([{ producto_id: id }]) }
    : resto;
};

/** `tipo_entrega: "coordinar"` → `tipo_entrega@is: null` (pedidos sin tipo de entrega). */
const aFiltroEntrega = (
  resource: string,
  filter: Record<string, unknown>,
): Record<string, unknown> => {
  if (resource !== "pedidos" || filter.tipo_entrega !== "coordinar") {
    return filter;
  }
  const { tipo_entrega: _coordinar, ...resto } = filter;
  return { ...resto, "tipo_entrega@is": null };
};

/** `sin_comprar: "30"` → `ultima_compra@lt: <hoy − 30 días>`; `"nunca"` → `ultima_compra@is: null`. */
const aFiltroCompra = (
  resource: string,
  filter: Record<string, unknown>,
): Record<string, unknown> => {
  if (resource !== "clientes" || !("sin_comprar" in filter)) return filter;
  const { sin_comprar: valor, ...resto } = filter;
  return { ...resto, ...filtroSinComprar(valor, hoyArgentina()) };
};

/**
 * Traduce el filtro `q` a `busqueda@ilike` (cada palabra debe aparecer) y el de
 * responsable a la lista de responsables, donde corresponde.
 */
const aFiltroApi = (
  resource: string,
  filter: Record<string, unknown> | undefined,
): Record<string, unknown> => {
  const { q, ...resto } = aFiltroCompra(
    resource,
    aFiltroEntrega(
      resource,
      aFiltroProducto(
        resource,
        aFiltroListas(resource, aFiltroResponsables(resource, filter)),
      ),
    ),
  );
  const modo = RESOURCES[resource]?.busqueda;
  if (typeof q !== "string" || !modo) return resto;

  let termino = sanearBusqueda(q).toLowerCase();
  if (modo === "sin_tildes") termino = sinTildes(termino);
  // Documentos y teléfonos se escriben con puntos, guiones o espacios: se busca por dígitos
  if (/^[\d.\-\s]+$/.test(termino) && termino.replace(/\D/g, "").length >= 3) {
    termino = termino.replace(/\D/g, "");
  }
  return termino ? { ...resto, "busqueda@ilike": termino } : resto;
};

const soloEscribibles = (
  resource: string,
  data: Record<string, unknown>,
): Record<string, unknown> => {
  const columnas = RESOURCES[resource]?.writable ?? [];
  return Object.fromEntries(
    Object.entries(data).filter(([clave]) => columnas.includes(clave)),
  );
};

const nombreLectura = (resource: string): string =>
  RESOURCES[resource]?.view ?? RESOURCES[resource]?.table ?? resource;
const nombreEscritura = (resource: string): string =>
  RESOURCES[resource]?.table ?? resource;

const mensajeDeFuncion = async (error: unknown): Promise<HttpError> => {
  const contexto = (error as { context?: Response } | null)?.context;
  if (contexto && typeof contexto.json === "function") {
    try {
      const cuerpo = (await contexto.json()) as {
        message?: string;
        code?: string;
      };
      return new HttpError(
        cuerpo.message ?? "No se pudo completar la operación",
        contexto.status,
        cuerpo,
      );
    } catch {
      // Respuesta sin JSON: cae al mensaje genérico
    }
  }
  return new HttpError("No se pudo conectar con el servidor", 500);
};

export interface CrmDataProvider extends DataProvider {
  /** Llama a una función SQL (security invoker: aplica RLS del usuario). */
  rpc<T>(funcion: string, args?: Record<string, unknown>): Promise<T>;
  /** Difusiones por WhatsApp (Edge Function `kapso-difusion`): enviar, simular, estado, detener, plantillas. */
  difusion<T>(pedido: object): Promise<T>;
  crearUsuario(datos: NuevoUsuario): Promise<Usuario>;
  actualizarUsuario(cambios: CambiosUsuario): Promise<Usuario>;
  /** Cuentas con su plan y su titular (solo la plataforma; Edge Function `cuentas`). */
  listarCuentas(): Promise<Cuenta[]>;
  /** Crea la cuenta y su administrador titular; `clave_inicial` viene si la generó el sistema. */
  crearCuenta(datos: NuevaCuenta): Promise<Cuenta & { clave_inicial?: string }>;
  actualizarCuenta(cambios: CambiosCuenta): Promise<Cuenta>;
  /**
   * Controla la prueba gratis de la cuenta: iniciarla, extenderla, cortarla ahora o pasarla
   * a cuenta paga. Falla si el servidor no la aplicó (una versión vieja de la función
   * «cuentas» ignora el pedido y devuelve la cuenta sin cambios).
   */
  /** Vincula un número de WhatsApp de Kapso a la cuenta (solo la plataforma; función `cuentas`). */
  vincularWhatsapp(
    cuentaId: number,
    kapsoNumeroId: string,
    numero?: string,
  ): Promise<void>;
  /** Deja de usar un número de WhatsApp en la cuenta (queda guardado, desactivado). */
  quitarWhatsapp(cuentaId: number, numeroId: number): Promise<void>;
  cambiarPrueba(
    cuentaId: number,
    accion: AccionPrueba,
    dias?: number,
  ): Promise<Cuenta>;
  /** Cambia la contraseña de un administrador de la cuenta. */
  restablecerClaveTitular(
    cuentaId: number,
    usuarioId: string,
    password: string,
  ): Promise<void>;
  /** Valida el borrador guardado y lo publica; LandingNoLista si falta algo. */
  publicarLanding(id: Identifier): Promise<Landing>;
  despublicarLanding(id: Identifier): Promise<Landing>;
  estadisticasLanding(
    id: Identifier,
    dias: number,
  ): Promise<LandingEstadisticas>;
  indicadoresLandings(dias: number): Promise<LandingIndicadores[]>;
  /** Cambia el estado de un pedido (`pedido_cambiar_estado`); el motivo es obligatorio al revertir una entrega. */
  cambiarEstadoPedido(
    id: Identifier,
    estado: EstadoPedido,
    motivo?: string,
  ): Promise<Pedido>;
  /** Sube una imagen pública y devuelve su URL. */
  subirImagenLanding(archivo: File): Promise<string>;
}

const ORDEN_ASC = "asc";
const ORDEN_DESC = "desc.nullslast";

/**
 * Suma el id como desempate: con valores repetidos (misma fecha, mismo
 * estado) el orden no es fijo y una fila puede repetirse o saltearse entre
 * páginas. ra-data-postgrest arma `order=<campo>.<sentido>`: el sentido va
 * dentro del campo y el id queda último, ascendente.
 */
function conDesempate(sort: SortPayload): SortPayload;
function conDesempate(sort: SortPayload | undefined): SortPayload | undefined;
function conDesempate(sort: SortPayload | undefined) {
  if (!sort?.field || sort.field === "id") return sort;
  const sentido = sort.order === "DESC" ? ORDEN_DESC : ORDEN_ASC;
  return { field: `${sort.field}.${sentido},id`, order: "ASC" };
}

export const getDataProvider = (): CrmDataProvider => {
  const client = getSupabaseClient();
  const base = supabaseDataProvider({
    instanceUrl: import.meta.env.VITE_SUPABASE_URL,
    apiKey: import.meta.env.VITE_SB_PUBLISHABLE_KEY,
    supabaseClient: client,
    sortOrder: `${ORDEN_ASC},${ORDEN_DESC}` as never,
  });

  /** Relee el registro desde la vista para devolver también los nombres resueltos. */
  const releer = async <T extends RaRecord>(
    resource: string,
    id: Identifier,
    fallback: T,
  ): Promise<T> => {
    if (!RESOURCES[resource]?.view) return fallback;
    const { data } = await base.getOne<T>(nombreLectura(resource), { id });
    return data;
  };

  const invocarFuncion = async <T>(
    funcion: "users" | "cuentas" | "kapso-difusion",
    method: "GET" | "POST" | "PATCH",
    body?: object,
  ): Promise<T> => {
    const { data, error } = await client.functions.invoke<{ data: T }>(
      funcion,
      body ? { method, body } : { method },
    );
    if (error || !data) throw await mensajeDeFuncion(error);
    return data.data;
  };
  const invocarUsuarios = <T>(method: "POST" | "PATCH", body: object) =>
    invocarFuncion<T>("users", method, body);
  const listarCuentas = () => invocarFuncion<Cuenta[]>("cuentas", "GET");

  /** Las cuentas vienen de una Edge Function, no de una tabla: filtra, ordena y pagina acá. */
  const listaDeCuentas = async (
    params: GetListParams,
  ): Promise<GetListResult> => {
    const { q, activa, estado } = (params.filter ?? {}) as {
      q?: unknown;
      activa?: unknown;
      estado?: unknown;
    };
    const texto = typeof q === "string" ? q.trim().toLowerCase() : "";
    let filas = await listarCuentas();
    if (texto) {
      filas = filas.filter((cuenta) =>
        `${cuenta.nombre} ${cuenta.titular?.email ?? ""}`
          .toLowerCase()
          .includes(texto),
      );
    }
    if (typeof activa === "boolean") {
      filas = filas.filter((cuenta) => cuenta.activa === activa);
    }
    // activa | en_prueba | prueba_terminada | suspendida (ver estadoCuenta)
    if (typeof estado === "string" && estado) {
      filas = filas.filter((cuenta) => estadoCuenta(cuenta) === estado);
    }
    const { field, order } = params.sort ?? { field: "nombre", order: "ASC" };
    const signo = order === "DESC" ? -1 : 1;
    filas = [...filas].sort((a, b) => {
      const x = (a as unknown as Record<string, unknown>)[field];
      const y = (b as unknown as Record<string, unknown>)[field];
      if (x === y) return a.id - b.id;
      const orden =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x ?? "").localeCompare(String(y ?? ""), "es");
      return orden * signo || a.id - b.id;
    });
    const { page, perPage } = params.pagination ?? { page: 1, perPage: 25 };
    return {
      data: filas.slice((page - 1) * perPage, page * perPage),
      total: filas.length,
    };
  };

  const rpc = async <T>(
    funcion: string,
    args: Record<string, unknown> = {},
  ): Promise<T> => {
    const { data, error } = await client.rpc(funcion, args);
    if (error) {
      throw traducirError(
        new HttpError(error.message, error.code === "42501" ? 403 : 400, error),
      );
    }
    return data as T;
  };

  return {
    ...base,
    getList: (resource: string, params: GetListParams) =>
      resource === "cuentas"
        ? guard(() => listaDeCuentas(params))
        : guard(() =>
            base.getList(nombreLectura(resource), {
              ...params,
              sort: conDesempate(params.sort),
              filter: aFiltroApi(resource, params.filter),
            }),
          ),
    getOne: (resource: string, params: GetOneParams) =>
      resource === "cuentas"
        ? guard(async (): Promise<GetOneResult> => {
            const cuenta = (await listarCuentas()).find(
              (candidata) => String(candidata.id) === String(params.id),
            );
            if (!cuenta) throw new HttpError("Cuenta no encontrada", 404);
            return { data: cuenta };
          })
        : guard(() => base.getOne(nombreLectura(resource), params)),
    getMany: (resource: string, params: GetManyParams) =>
      guard(() => base.getMany(nombreLectura(resource), params)),
    getManyReference: (resource: string, params: GetManyReferenceParams) =>
      guard(() =>
        base.getManyReference(nombreLectura(resource), {
          ...params,
          sort: conDesempate(params.sort),
          filter: aFiltroApi(resource, params.filter),
        }),
      ),
    create: (resource: string, params: CreateParams) =>
      guard(async () => {
        if (resource === "cuentas") {
          const creada = await invocarFuncion<Cuenta>(
            "cuentas",
            "POST",
            params.data,
          );
          return { data: creada };
        }
        const { data } = await base.create(nombreEscritura(resource), {
          ...params,
          data: soloEscribibles(resource, params.data),
        });
        return { data: await releer(resource, data.id, data) };
      }),
    update: (resource: string, params: UpdateParams) =>
      guard(async () => {
        if (resource === "cuentas") {
          const editada = await invocarFuncion<Cuenta>("cuentas", "PATCH", {
            ...params.data,
            id: Number(params.id),
          });
          return { data: editada };
        }
        const { data } = await base.update(nombreEscritura(resource), {
          ...params,
          data: soloEscribibles(resource, params.data),
        });
        return { data: await releer(resource, data.id, data) };
      }),
    updateMany: (resource: string, params: UpdateManyParams) =>
      guard(() =>
        base.updateMany(nombreEscritura(resource), {
          ...params,
          data: soloEscribibles(resource, params.data),
        }),
      ),
    delete: (resource: string, params: DeleteParams) =>
      guard(() => base.delete(nombreEscritura(resource), params)),
    deleteMany: (resource: string, params: DeleteManyParams) =>
      guard(() => base.deleteMany(nombreEscritura(resource), params)),

    rpc,
    difusion: <T>(pedido: object) =>
      invocarFuncion<T>("kapso-difusion", "POST", pedido),
    crearUsuario: (datos) => invocarUsuarios<Usuario>("POST", datos),
    actualizarUsuario: (cambios) => invocarUsuarios<Usuario>("PATCH", cambios),
    listarCuentas,
    crearCuenta: (datos) =>
      invocarFuncion<Cuenta & { clave_inicial?: string }>(
        "cuentas",
        "POST",
        datos,
      ),
    actualizarCuenta: (cambios) =>
      invocarFuncion<Cuenta>("cuentas", "PATCH", cambios),
    async vincularWhatsapp(cuentaId, kapsoNumeroId, numero) {
      await invocarFuncion<Cuenta>("cuentas", "PATCH", {
        id: cuentaId,
        whatsapp: {
          accion: "vincular",
          kapso_numero_id: kapsoNumeroId,
          ...(numero ? { numero } : {}),
        },
      });
    },
    async quitarWhatsapp(cuentaId, numeroId) {
      await invocarFuncion<Cuenta>("cuentas", "PATCH", {
        id: cuentaId,
        whatsapp: { accion: "quitar", numero_id: numeroId },
      });
    },
    async cambiarPrueba(cuentaId, accion, dias) {
      const cuenta = await invocarFuncion<Cuenta>("cuentas", "PATCH", {
        id: cuentaId,
        prueba: accion,
        ...(dias === undefined ? {} : { dias }),
      });
      const motivo = motivoSinAplicar(accion, cuenta);
      if (motivo) throw new Error(motivo);
      return cuenta;
    },
    async restablecerClaveTitular(cuentaId, usuarioId, password) {
      await invocarFuncion<Cuenta>("cuentas", "PATCH", {
        id: cuentaId,
        usuario_id: usuarioId,
        password,
      });
    },

    async publicarLanding(id) {
      // Lo guardado, no lo que tenga la pantalla: es lo que se va a publicar
      const { data: landing } = await base.getOne<Landing>("landings", {
        id: Number(id),
      });
      const problems: string[] = findPublishProblems(
        normalizeLandingContent(landing.borrador),
      );
      if (!isValidSlug(landing.slug)) problems.push("slug_invalid");
      if (problems.length) throw new LandingNoLista(problems);
      return rpc<Landing>("landing_publicar", { p_id: id });
    },
    despublicarLanding: (id) =>
      rpc<Landing>("landing_despublicar", { p_id: id }),
    estadisticasLanding: (id, dias) =>
      rpc<LandingEstadisticas>("landing_estadisticas", {
        p_landing_id: id,
        p_dias: dias,
      }),
    indicadoresLandings: (dias) =>
      rpc<LandingIndicadores[]>("landings_indicadores", { p_dias: dias }),
    cambiarEstadoPedido: (id, estado, motivo) =>
      rpc<Pedido>("pedido_cambiar_estado", {
        p_id: id,
        p_estado: estado,
        p_motivo: motivo?.trim() || null,
      }),
    async subirImagenLanding(archivo) {
      const extension =
        archivo.name
          .split(".")
          .pop()
          ?.toLowerCase()
          .replace(/[^a-z0-9]/g, "") || "png";
      // Cada cuenta sube a su carpeta: la base solo deja leer y borrar la propia
      // (sin la migración de cuentas todavía, queda en la raíz como siempre)
      const cuenta = await rpc<number>("mi_cuenta").catch(() => null);
      const nombre = `${crypto.randomUUID()}.${extension}`;
      const ruta = cuenta ? `${cuenta}/${nombre}` : nombre;
      const storage = client.storage.from(BUCKET_IMAGENES_LANDING);
      const { error } = await storage.upload(ruta, archivo, {
        contentType: archivo.type,
      });
      if (error) throw new HttpError(error.message, 400, error);
      return storage.getPublicUrl(ruta).data.publicUrl;
    },
  };
};

export const useCrmDataProvider = (): CrmDataProvider =>
  useDataProvider<CrmDataProvider>();
