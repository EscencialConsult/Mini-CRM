/**
 * Lógica pura de la carga masiva de productos desde un CSV (sin React, sin red y SIN imports, para
 * poder probarla con Node: `node scripts/probar-importacion-productos.mjs`).
 *
 * Idea: todo se lee y se revisa en el navegador antes de guardar nada. `interpretarArchivo` entiende
 * las columnas y valida cada fila; `analizar` decide qué se crea, qué ya existe, qué se repite dentro
 * del archivo y qué queda afuera por los filtros.
 */

/** Máximo de filas de datos por archivo. */
export const MAXIMO_FILAS = 5000;

/** Largo máximo del nombre: es el CHECK de la base (`productos.nombre`, 80), no se puede recortar sin cambiarlo. */
export const NOMBRE_MAXIMO = 80;

/** Lo más grande que entra en `precio numeric(14,2)`. */
export const PRECIO_MAXIMO = 999_999_999_999.99;
/** Largo máximo de un código (CHECK de la base: productos.codigo y productos.codigo_barras). */
export const CODIGO_MAXIMO = 40;

/** Si más de esta parte de los precios es menor a PRECIO_BAJO, se avisa. */
export const UMBRAL_PRECIOS_BAJOS = 0.3;
export const PRECIO_BAJO = 100;

// ---------------------------------------------------------------------------------------------
// Texto del archivo
// ---------------------------------------------------------------------------------------------

/**
 * Los bytes de un archivo → texto. El «CSV» de Excel en Windows (y de los sistemas viejos) viene en
 * Windows-1252: se prueba UTF-8 estricto y, si falla, se lee así (si no, «Año» llegaría como «A�o»).
 */
export const decodificar = (bytes: ArrayBuffer | Uint8Array): string => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
};

const SEPARADORES = [";", ",", "\t"] as const;

/** El separador que más aparece FUERA de comillas en la primera línea (Excel en español usa `;`). */
const detectarSeparador = (texto: string): string => {
  let primera = "";
  let entreComillas = false;
  for (const caracter of texto) {
    if (caracter === '"') entreComillas = !entreComillas;
    if (!entreComillas && (caracter === "\n" || caracter === "\r")) break;
    primera += caracter;
  }
  let mejor = ";";
  let cantidad = 0;
  for (const separador of SEPARADORES) {
    let veces = 0;
    let dentro = false;
    for (const caracter of primera) {
      if (caracter === '"') dentro = !dentro;
      else if (!dentro && caracter === separador) veces++;
    }
    if (veces > cantidad) {
      mejor = separador;
      cantidad = veces;
    }
  }
  return mejor;
};

/** Filas de celdas, sin las filas vacías: comillas con "" escapadas, saltos dentro de comillas y BOM. */
export const leerCsv = (contenido: string): string[][] => {
  const texto =
    contenido.charCodeAt(0) === 0xfeff ? contenido.slice(1) : contenido;
  const separador = detectarSeparador(texto);
  const filas: string[][] = [];
  let fila: string[] = [];
  let celda = "";
  let entreComillas = false;

  const cerrarCelda = () => {
    fila.push(celda);
    celda = "";
  };
  const cerrarFila = () => {
    cerrarCelda();
    if (fila.some((valor) => valor.trim() !== "")) filas.push(fila);
    fila = [];
  };

  for (let i = 0; i < texto.length; i++) {
    const caracter = texto[i];
    if (entreComillas) {
      if (caracter === '"') {
        if (texto[i + 1] === '"') {
          celda += '"';
          i++;
        } else {
          entreComillas = false;
        }
      } else {
        celda += caracter;
      }
    } else if (caracter === '"' && celda === "") {
      entreComillas = true;
    } else if (caracter === separador) {
      cerrarCelda();
    } else if (caracter === "\n" || caracter === "\r") {
      if (caracter === "\r" && texto[i + 1] === "\n") i++;
      cerrarFila();
    } else {
      celda += caracter;
    }
  }
  if (celda !== "" || fila.length > 0) cerrarFila();
  return filas;
};

/** Minúsculas, sin tildes y solo letras y números: así se comparan los encabezados. */
export const normalizarEncabezado = (valor: string): string =>
  valor
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** La clave con la que se decide si dos productos son «el mismo»: sin mayúsculas ni espacios de más. */
export const claveNombre = (nombre: string): string =>
  nombre.replace(/\s+/g, " ").trim().toLowerCase();

// ---------------------------------------------------------------------------------------------
// Números y fechas
// ---------------------------------------------------------------------------------------------

/**
 * Un número escrito como lo escribe la gente: «1234,5», «1.234,50», «1,234.50», «$ 1.234», «12.5».
 * Reglas: con coma y punto a la vez, el último es el decimal; con solo coma, la coma es el decimal; con
 * un solo punto seguido de EXACTAMENTE tres cifras («1.250», «12.500») es de miles; con varios puntos
 * son miles. Null si no es un número. Se redondea a 2 decimales.
 */
export const leerNumero = (texto: string | undefined | null): number | null => {
  let t = (texto ?? "").trim();
  if (!t) return null;
  const negativo = /^\(.*\)$/.test(t) || /^-/.test(t.replace(/^[^\d(-]+/, ""));
  t = t.replace(/[^\d.,]/g, "");
  if (!t || !/\d/.test(t)) return null;

  const ultimaComa = t.lastIndexOf(",");
  const ultimoPunto = t.lastIndexOf(".");
  let normal: string;
  if (ultimaComa >= 0 && ultimoPunto >= 0) {
    const decimal = ultimaComa > ultimoPunto ? "," : ".";
    const miles = decimal === "," ? "." : ",";
    normal = t.split(miles).join("").replace(decimal, ".");
  } else if (ultimaComa >= 0) {
    // Solo comas: una sola es el decimal; varias son miles («1,234,567»)
    normal =
      t.split(",").length === 2 ? t.replace(",", ".") : t.split(",").join("");
  } else if (ultimoPunto >= 0) {
    const partes = t.split(".");
    if (partes.length > 2) {
      normal = partes.join("");
    } else {
      const [entera, decimales] = partes;
      const esMiles =
        decimales.length === 3 &&
        entera !== "" &&
        entera !== "0" &&
        entera.length <= 3;
      normal = esMiles ? entera + decimales : t;
    }
  } else {
    normal = t;
  }
  if (!/^\d*\.?\d*$/.test(normal) || normal === "." || normal === "")
    return null;
  const n = Number(normal);
  if (!Number.isFinite(n)) return null;
  const redondeado = Math.round((negativo ? -n : n) * 100) / 100;
  return Object.is(redondeado, -0) ? 0 : redondeado;
};

const fechaIso = (anio: number, mes: number, dia: number): string | null => {
  if (anio < 1990 || anio > 2100 || mes < 1 || mes > 12 || dia < 1 || dia > 31)
    return null;
  const fecha = new Date(Date.UTC(anio, mes - 1, dia));
  if (fecha.getUTCMonth() !== mes - 1 || fecha.getUTCDate() !== dia)
    return null;
  return `${String(anio).padStart(4, "0")}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
};

/**
 * Una fecha como «31/12/2024», «31-12-24», «2024-12-31» o «2024/12/31» (con hora o sin ella) → «2024-12-31».
 * En día/mes/año el día va primero (formato argentino). Null si no se entiende.
 */
export const leerFecha = (texto: string | undefined | null): string | null => {
  const t = (texto ?? "").trim();
  if (!t) return null;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/.exec(t);
  if (m) return fechaIso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:[ T].*)?$/.exec(t);
  if (m) {
    const anio = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return fechaIso(anio, Number(m[2]), Number(m[1]));
  }
  return null;
};

/** Fecha de hoy menos N meses, «YYYY-MM-DD». */
export const hace = (meses: number, hoy: Date = new Date()): string => {
  const d = new Date(
    Date.UTC(hoy.getFullYear(), hoy.getMonth() - meses, hoy.getDate()),
  );
  return d.toISOString().slice(0, 10);
};

// ---------------------------------------------------------------------------------------------
// Interpretar el archivo
// ---------------------------------------------------------------------------------------------

export type CampoProducto =
  | "nombre"
  | "precio"
  | "codigo_barras"
  | "codigo"
  | "vigencia"
  | "stock"
  | "minimo";

/**
 * Encabezados aceptados, de MÁS a MENOS preferido (ya normalizados). Si hay varias columnas candidatas
 * para un campo (por ejemplo «Artículo» y «Descripción»), gana la de la lista que viene primero.
 */
const SINONIMOS: Record<CampoProducto, string[]> = {
  nombre: [
    "nombre",
    "nombredelproducto",
    "producto",
    "articulo",
    "descripcion",
    "descripciondelarticulo",
    "detalle",
  ],
  precio: [
    "precioventa",
    "preciodeventa",
    "preciovta",
    "pventa",
    "precio",
    "preciolista",
    "preciopublico",
    "importe",
  ],
  codigo_barras: [
    "codigodebarras",
    "codigobarras",
    "codbarras",
    "codbarra",
    "codigodebarra",
    "barras",
    "ean",
    "ean13",
  ],
  codigo: [
    "codigo",
    "codigoarticulo",
    "codigodearticulo",
    "codarticulo",
    "codart",
    "sku",
    "codigointerno",
    "cod",
  ],
  vigencia: [
    "vigencia",
    "fechavigencia",
    "actualizado",
    "fechaactualizacion",
    "ultimaactualizacion",
    "fecha",
    "fechaprecio",
    "fechamodificacion",
  ],
  stock: ["stock", "stockactual", "existencia", "existencias", "cantidad"],
  minimo: ["minimo", "stockminimo", "stockmin", "puntodepedido", "min"],
};

const ORDEN_DE_CAMPOS: CampoProducto[] = [
  "nombre",
  "precio",
  "codigo_barras",
  "codigo",
  "vigencia",
  "stock",
  "minimo",
];

export interface FilaProducto {
  /** Número de fila como la ve quien abre el archivo (la 1 es el encabezado). */
  numero: number;
  /** Celdas originales, para el archivo de no cargados. */
  original: string[];
  /** Nombre ya prolijo (espacios simples). Vacío si faltaba. */
  nombre: string;
  /** Precio leído (puede ser 0, negativo o null si no se entendió). */
  precio: number | null;
  /** Código de barras y código interno (los que traiga el archivo), ya sin espacios de más. */
  codigoBarras: string | null;
  codigo: string | null;
  /** Fecha de vigencia «YYYY-MM-DD», o null si no trae o no se entendió. */
  vigencia: string | null;
  /** Stock inicial y mínimo leídos (null si no vienen o no sirven). */
  stock: number | null;
  minimo: number | null;
  /** Motivo por el que no se puede cargar (null si está bien). */
  error: string | null;
}

export interface Interpretacion {
  /** Qué columna (índice) se tomó para cada campo. */
  columnas: Partial<Record<CampoProducto, number>>;
  /** Encabezados que no se reconocieron: se ignoran. */
  ignoradas: string[];
  encabezado: string[];
  /** Falta una columna imprescindible, o el archivo no sirve. */
  problema: string | null;
  filas: FilaProducto[];
  /** El archivo trae columna de vigencia / de stock. */
  conVigencia: boolean;
  conStock: boolean;
}

/** «7,79134E+12»: un código largo que Excel convirtió en número. Ya no se puede recuperar. */
const CIENTIFICA = /^\d+([.,]\d+)?e[+-]?\d+$/i;

/**
 * El texto con los códigos para guardarlos en la descripción: solo para bases que todavía no tienen las
 * columnas `codigo_barras` y `codigo`. Con las columnas, la descripción queda vacía.
 */
export const descripcionConCodigos = (
  fila: Pick<FilaProducto, "codigoBarras" | "codigo">,
): string | null => {
  const partes = [
    fila.codigoBarras && `Cód. barras ${fila.codigoBarras}`,
    fila.codigo && `Cód. artículo ${fila.codigo}`,
  ].filter(Boolean);
  return partes.length ? partes.join(" · ") : null;
};

const limpiarTexto = (valor: string | undefined): string =>
  (valor ?? "").replace(/\s+/g, " ").trim();

const vacia = (
  problema: string,
  encabezado: string[] = [],
): Interpretacion => ({
  columnas: {},
  ignoradas: [],
  encabezado,
  problema,
  filas: [],
  conVigencia: false,
  conStock: false,
});

export const interpretarArchivo = (filas: string[][]): Interpretacion => {
  if (!filas.length) return vacia("El archivo está vacío.");
  const [encabezado, ...cuerpo] = filas;
  const normalizados = encabezado.map(normalizarEncabezado);

  const columnas: Partial<Record<CampoProducto, number>> = {};
  const usadas = new Set<number>();
  for (const campo of ORDEN_DE_CAMPOS) {
    for (const sinonimo of SINONIMOS[campo]) {
      const indice = normalizados.findIndex(
        (n, i) => n === sinonimo && !usadas.has(i),
      );
      if (indice >= 0) {
        columnas[campo] = indice;
        usadas.add(indice);
        break;
      }
    }
  }
  const ignoradas = encabezado.filter(
    (titulo, i) => !usadas.has(i) && titulo.trim() !== "",
  );

  if (columnas.nombre === undefined) {
    return vacia(
      "No encontré la columna del nombre. Tiene que llamarse «Nombre», «Artículo» o «Descripción».",
      encabezado,
    );
  }
  if (columnas.precio === undefined) {
    return vacia(
      "No encontré la columna del precio. Tiene que llamarse «Precio» o «Precio venta».",
      encabezado,
    );
  }
  if (cuerpo.length === 0)
    return vacia(
      "El archivo tiene el encabezado pero ninguna fila de productos.",
      encabezado,
    );
  if (cuerpo.length > MAXIMO_FILAS) {
    return vacia(
      `El archivo tiene ${cuerpo.length.toLocaleString("es-AR")} filas y el máximo es ${MAXIMO_FILAS.toLocaleString("es-AR")}. Partilo en varios.`,
      encabezado,
    );
  }

  const celda = (fila: string[], campo: CampoProducto): string | undefined =>
    columnas[campo] === undefined ? undefined : fila[columnas[campo] as number];

  const resultado: FilaProducto[] = cuerpo.map((fila, i) => {
    const nombre = limpiarTexto(celda(fila, "nombre"));
    const textoPrecio = (celda(fila, "precio") ?? "").trim();
    const precio = leerNumero(textoPrecio);
    const barras = limpiarTexto(celda(fila, "codigo_barras"));
    const codigo = limpiarTexto(celda(fila, "codigo"));
    const stock = leerNumero(celda(fila, "stock"));
    const minimo = leerNumero(celda(fila, "minimo"));

    let error: string | null = null;
    if (!nombre) error = "Falta el nombre";
    else if (nombre.length > NOMBRE_MAXIMO)
      error = `El nombre tiene más de ${NOMBRE_MAXIMO} caracteres`;
    else if (barras.length > CODIGO_MAXIMO)
      error = `El código de barras tiene más de ${CODIGO_MAXIMO} caracteres`;
    else if (codigo.length > CODIGO_MAXIMO)
      error = `El código tiene más de ${CODIGO_MAXIMO} caracteres`;
    else if (CIENTIFICA.test(barras))
      error =
        "El código de barras viene en notación científica (el programa que abrió el archivo lo estropeó)";
    else if (CIENTIFICA.test(codigo))
      error =
        "El código viene en notación científica (el programa que abrió el archivo lo estropeó)";
    else if (!textoPrecio) error = "Falta el precio";
    else if (precio === null) error = "El precio no es un número";
    else if (precio < 0) error = "El precio es negativo";
    else if (precio === 0) error = "El precio es 0";
    else if (precio > PRECIO_MAXIMO) error = "El precio es demasiado grande";

    return {
      numero: i + 2,
      original: fila,
      nombre,
      precio,
      codigoBarras: barras || null,
      codigo: codigo || null,
      vigencia: leerFecha(celda(fila, "vigencia")),
      // Un stock que no sirve (negativo, enorme) no rechaza el producto: solo no se carga el stock
      stock: stock !== null && stock >= 0 && stock <= 99_999_999 ? stock : null,
      minimo:
        minimo !== null && minimo >= 0 && minimo <= 99_999_999 ? minimo : null,
      error,
    };
  });

  return {
    columnas,
    ignoradas,
    encabezado,
    problema: null,
    filas: resultado,
    conVigencia: columnas.vigencia !== undefined,
    conStock: columnas.stock !== undefined,
  };
};

// ---------------------------------------------------------------------------------------------
// Qué se crea, qué ya existe, qué se repite
// ---------------------------------------------------------------------------------------------

export type Veredicto =
  "crear" | "actualizar" | "existe" | "repetida" | "invalida" | "filtrada";

export interface FilaAnalizada {
  fila: FilaProducto;
  veredicto: Veredicto;
  /** Por qué no se carga (null si se crea o se actualiza). */
  motivo: string | null;
  /** Para «actualizar» y «existe»: id del producto existente. */
  idExistente?: number;
  /** Por qué dato se reconoció al producto existente. */
  coincidencia?: Coincidencia;
}

export type Coincidencia = "barras" | "codigo" | "nombre";

export interface ProductoExistente {
  id: number;
  nombre: string;
  precio: number;
  /** Solo si la base tiene las columnas de códigos. */
  codigoBarras?: string | null;
  codigo?: string | null;
}

export interface OpcionesAnalisis {
  /** Si un producto ya existe, ¿se le actualiza el precio? (por defecto no). */
  actualizarPrecios: boolean;
  /** Solo precios con vigencia desde esta fecha («YYYY-MM-DD»); null = sin filtro. */
  desde: string | null;
  /** Precio mínimo; null = sin filtro. */
  precioMinimo: number | null;
}

export interface Analisis {
  filas: FilaAnalizada[];
  crear: FilaAnalizada[];
  actualizar: FilaAnalizada[];
  existen: FilaAnalizada[];
  repetidas: FilaAnalizada[];
  invalidas: FilaAnalizada[];
  filtradas: FilaAnalizada[];
  /** Filas que no se cargan (todo menos crear y actualizar), en el orden del archivo. */
  noCargadas: FilaAnalizada[];
  /** Cuántos de los precios que se cargan son menores a PRECIO_BAJO. */
  preciosBajos: number;
  /** ¿Más del 30 % de los precios que se cargan son bajos? */
  avisoPreciosViejos: boolean;
}

/** Los productos del CRM agrupados por un código (los sin código no entran). */
const agruparPorCodigo = (
  existentes: readonly ProductoExistente[],
  codigoDe: (e: ProductoExistente) => string | null | undefined,
): Map<string, ProductoExistente[]> => {
  const mapa = new Map<string, ProductoExistente[]>();
  for (const e of existentes) {
    const codigo = codigoDe(e)?.trim();
    if (!codigo) continue;
    const lista = mapa.get(codigo);
    if (lista) lista.push(e);
    else mapa.set(codigo, [e]);
  }
  return mapa;
};

/**
 * Entre los productos del CRM que tienen ese código: si hay uno solo, ese; si hay varios (la base no obliga a que
 * el código sea único), el que además se llama igual; y si ninguno se llama igual, no se adivina (undefined).
 */
const elegirPorCodigo = (
  candidatos: readonly ProductoExistente[] | undefined,
  nombreClave: string,
  coincidencia: Coincidencia,
): { existente: ProductoExistente; coincidencia: Coincidencia } | undefined => {
  if (!candidatos?.length) return undefined;
  const elegido =
    candidatos.length === 1
      ? candidatos[0]
      : candidatos.find((c) => claveNombre(c.nombre) === nombreClave);
  return elegido ? { existente: elegido, coincidencia } : undefined;
};

const aFecha = (iso: string): string => iso.split("-").reverse().join("/");

/**
 * Decide qué pasa con cada fila. Orden: inválidas → repetidas dentro del archivo (se queda la de vigencia más
 * nueva; sin fechas, la última) → filtros (fecha y precio) → ya existentes en el CRM.
 */
export const analizar = (
  filas: readonly FilaProducto[],
  existentes: readonly ProductoExistente[],
  opciones: OpcionesAnalisis,
): Analisis => {
  const resultado = new Map<number, FilaAnalizada>();
  const poner = (
    fila: FilaProducto,
    veredicto: Veredicto,
    motivo: string | null,
    idExistente?: number,
    coincidencia?: Coincidencia,
  ) =>
    resultado.set(fila.numero, {
      fila,
      veredicto,
      motivo,
      ...(idExistente !== undefined ? { idExistente } : {}),
      ...(coincidencia !== undefined ? { coincidencia } : {}),
    });

  // 1) Inválidas
  const validas: FilaProducto[] = [];
  for (const fila of filas) {
    if (fila.error) poner(fila, "invalida", fila.error);
    else validas.push(fila);
  }

  // 2) Repetidas dentro del archivo: gana la vigencia más nueva (sin fecha = la más vieja); si empatan, la última
  const ganadora = new Map<string, FilaProducto>();
  for (const fila of validas) {
    const clave = claveNombre(fila.nombre);
    const actual = ganadora.get(clave);
    if (!actual) {
      ganadora.set(clave, fila);
      continue;
    }
    const a = actual.vigencia ?? "";
    const b = fila.vigencia ?? "";
    if (b >= a) ganadora.set(clave, fila);
  }
  const sobrevivientes: FilaProducto[] = [];
  for (const fila of validas) {
    const ganó = ganadora.get(claveNombre(fila.nombre));
    if (ganó === fila) {
      sobrevivientes.push(fila);
    } else {
      poner(
        fila,
        "repetida",
        `Repetido en el archivo: se queda la fila ${ganó?.numero}`,
      );
    }
  }

  // 3) Filtros y 4) existentes
  const existentePorNombre = new Map(
    existentes.map((e) => [claveNombre(e.nombre), e] as const),
  );
  const porBarras = agruparPorCodigo(existentes, (e) => e.codigoBarras);
  const porCodigo = agruparPorCodigo(existentes, (e) => e.codigo);
  // Una ficha del CRM a la que ya apunta una fila: otra fila que apunte a la misma no la pisa
  const reclamado = new Map<number, number>();
  for (const fila of sobrevivientes) {
    if (opciones.desde !== null) {
      if (!fila.vigencia) {
        poner(
          fila,
          "filtrada",
          "Sin fecha de vigencia: no se puede saber si el precio está actualizado",
        );
        continue;
      }
      if (fila.vigencia < opciones.desde) {
        poner(
          fila,
          "filtrada",
          `Precio de ${aFecha(fila.vigencia)}, anterior al ${aFecha(opciones.desde)}`,
        );
        continue;
      }
    }
    if (
      opciones.precioMinimo !== null &&
      (fila.precio ?? 0) < opciones.precioMinimo
    ) {
      poner(fila, "filtrada", `Precio menor al mínimo elegido`);
      continue;
    }
    // Se reconoce por el código de barras si viene; si no, por el código; y por último por el nombre (que en la
    // base es único: un producto con ese nombre ya existe aunque su código no coincida)
    const nombreClave = claveNombre(fila.nombre);
    const hallado =
      (fila.codigoBarras
        ? elegirPorCodigo(
            porBarras.get(fila.codigoBarras),
            nombreClave,
            "barras",
          )
        : undefined) ??
      (fila.codigo
        ? elegirPorCodigo(porCodigo.get(fila.codigo), nombreClave, "codigo")
        : undefined);
    const existente = hallado
      ? hallado.existente
      : existentePorNombre.get(nombreClave);
    const coincidencia: Coincidencia | undefined = hallado
      ? hallado.coincidencia
      : existente
        ? "nombre"
        : undefined;
    if (!existente) {
      poner(fila, "crear", null);
      continue;
    }
    const otra = reclamado.get(existente.id);
    if (otra !== undefined) {
      poner(
        fila,
        "repetida",
        `Apunta al mismo producto del CRM que la fila ${otra}: se usa esa`,
      );
      continue;
    }
    reclamado.set(existente.id, fila.numero);
    const por =
      coincidencia === "barras"
        ? " (mismo código de barras)"
        : coincidencia === "codigo"
          ? " (mismo código)"
          : "";
    if (opciones.actualizarPrecios && existente.precio !== fila.precio) {
      poner(fila, "actualizar", null, existente.id, coincidencia);
    } else if (opciones.actualizarPrecios) {
      poner(
        fila,
        "existe",
        `Ya existe con el mismo precio${por}`,
        existente.id,
        coincidencia,
      );
    } else {
      poner(
        fila,
        "existe",
        `Ya existe en el CRM${por}`,
        existente.id,
        coincidencia,
      );
    }
  }

  const todas = filas.map((f) => resultado.get(f.numero) as FilaAnalizada);
  const de = (veredicto: Veredicto) =>
    todas.filter((f) => f.veredicto === veredicto);
  const crear = de("crear");
  const actualizar = de("actualizar");
  const cargan = [...crear, ...actualizar];
  const preciosBajos = cargan.filter(
    (f) => (f.fila.precio ?? 0) < PRECIO_BAJO,
  ).length;
  return {
    filas: todas,
    crear,
    actualizar,
    existen: de("existe"),
    repetidas: de("repetida"),
    invalidas: de("invalida"),
    filtradas: de("filtrada"),
    noCargadas: todas.filter(
      (f) => f.veredicto !== "crear" && f.veredicto !== "actualizar",
    ),
    preciosBajos,
    avisoPreciosViejos:
      cargan.length > 0 && preciosBajos / cargan.length > UMBRAL_PRECIOS_BAJOS,
  };
};

/** Las filas de datos de lo que no se cargó, con su motivo, para el CSV de «no cargados». */
export const filasNoCargadas = (
  encabezado: readonly string[],
  noCargadas: readonly { fila: FilaProducto; motivo: string | null }[],
): string[][] => [
  [...encabezado, "Fila", "Motivo"],
  ...noCargadas.map(({ fila, motivo }) => [
    ...fila.original,
    String(fila.numero),
    motivo ?? "",
  ]),
];

/** Lo que se cargó de stock en una tanda. */
export interface ResumenStockTanda {
  cargados: number;
  fallidos: number;
  /** Primer motivo de un ítem que no se pudo cargar. */
  error: string | null;
}

/**
 * Lo que devolvió `stock_cargar` para una tanda de `enviados` ítems: `{ procesados, errores: [{ producto_id,
 * motivo }] }`. La función NO lanza error por un ítem malo (lo informa y sigue), así que hay que leer el
 * resultado para saber cuántos entraron. Si no devuelve ese formato (una versión sin resultado), se da por
 * cargada toda la tanda.
 */
export const resumirResultadoStock = (
  respuesta: unknown,
  enviados: number,
): ResumenStockTanda => {
  const r =
    respuesta && typeof respuesta === "object"
      ? (respuesta as { procesados?: unknown; errores?: unknown })
      : null;
  if (!r || typeof r.procesados !== "number" || !Array.isArray(r.errores)) {
    return { cargados: enviados, fallidos: 0, error: null };
  }
  const cargados = Math.min(Math.max(Math.trunc(r.procesados), 0), enviados);
  const fallidos = enviados - cargados;
  const primero = r.errores.find(
    (e): e is { motivo: string } =>
      !!e &&
      typeof e === "object" &&
      typeof (e as { motivo?: unknown }).motivo === "string",
  );
  return {
    cargados,
    fallidos,
    error:
      fallidos > 0
        ? (primero?.motivo ?? "No se pudo cargar el stock de algunos productos")
        : null,
  };
};

/** Cuántas filas de `datos` entran en cada tanda de tamaño `largo`. */
export const tandas = <T>(lista: readonly T[], largo: number): T[][] => {
  const salida: T[][] = [];
  for (let i = 0; i < lista.length; i += largo)
    salida.push(lista.slice(i, i + largo));
  return salida;
};
