/**
 * Recuento de stock desde un archivo (lógica pura, sin React ni red): se prueba con Node
 * (scripts/probar-recuento-stock.mjs). El archivo manda: la cantidad que trae es lo que HAY, y el
 * servidor (función stock_recontar) registra la diferencia como un ajuste por recuento.
 */
import {
  claveNombre,
  leerNumero,
  normalizarEncabezado,
} from "../../productos/importacion/interpretar.ts";

export const MAXIMO_FILAS = 5000;
export const CANTIDAD_MAXIMA = 999_999_999;

/** Encabezados aceptados (ya normalizados: sin tildes, mayúsculas ni signos). */
const SINONIMOS = {
  barras: [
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
  nombre: [
    "nombre",
    "nombredelproducto",
    "producto",
    "articulo",
    "descripcion",
    "descripciondelarticulo",
    "detalle",
  ],
  // «Contado» va primero: si el archivo trae el stock del sistema Y lo contado, manda lo contado
  cantidad: [
    "cantidadcontada",
    "contado",
    "cantidad",
    "stock",
    "stockactual",
    "existencia",
    "existencias",
    "saldo",
    "inventario",
  ],
  minimo: ["minimo", "stockminimo", "stockmin", "puntodepedido", "min"],
} as const;

type Campo = keyof typeof SINONIMOS;

export interface FilaRecuento {
  /** Número de fila como la ve quien abre el archivo (la 1 es lo primero que se ve). */
  numero: number;
  original: string[];
  barras: string;
  codigo: string;
  nombre: string;
  cantidad: number | null;
  minimo: number | null;
  /** Por qué no se puede usar la fila (vacío si está bien). */
  error: string;
}

export interface InterpretacionRecuento {
  filas: FilaRecuento[];
  /** Qué columnas se encontraron. */
  columnas: Record<Campo, boolean>;
  /** Si el archivo no sirve, el motivo (y `filas` queda vacío). */
  problema: string | null;
}

const vacia = (): Record<Campo, boolean> => ({
  barras: false,
  codigo: false,
  nombre: false,
  cantidad: false,
  minimo: false,
});

/** Para comparar códigos: solo dígitos y letras, sin ceros a la izquierda («0123» = «123»). */
export const claveCodigo = (texto: string): string =>
  texto
    .replace(/[^0-9a-zA-Z]/g, "")
    .toLowerCase()
    .replace(/^0+(?=.)/, "");

const posicionEncabezados = (fila: string[]) => {
  const normalizados = fila.map(normalizarEncabezado);
  const columnas: Partial<Record<Campo, number>> = {};
  (Object.keys(SINONIMOS) as Campo[]).forEach((campo) => {
    // Gana el sinónimo más preferido (el que viene primero en la lista)
    for (const sinonimo of SINONIMOS[campo]) {
      const indice = normalizados.indexOf(sinonimo);
      if (indice >= 0) {
        columnas[campo] = indice;
        break;
      }
    }
  });
  return columnas;
};

const celda = (fila: string[], indice: number | undefined): string =>
  indice === undefined ? "" : (fila[indice] ?? "").trim();

/** Lee las filas de un CSV (ya separado en celdas) y detecta las columnas. */
export const interpretarRecuento = (
  filas: string[][],
): InterpretacionRecuento => {
  // El encabezado puede no ser la primera fila (los sistemas viejos agregan un título)
  let cabecera = -1;
  let posiciones: Partial<Record<Campo, number>> = {};
  for (let i = 0; i < Math.min(filas.length, 8); i++) {
    const p = posicionEncabezados(filas[i]);
    const hayId =
      p.barras !== undefined ||
      p.codigo !== undefined ||
      p.nombre !== undefined;
    if (hayId && p.cantidad !== undefined) {
      cabecera = i;
      posiciones = p;
      break;
    }
  }
  const columnas = vacia();
  if (cabecera < 0) {
    return {
      filas: [],
      columnas,
      problema:
        "No encontré las columnas. El archivo necesita una con el código de barras, el código o el nombre del producto, y otra con la cantidad (por ejemplo «Código de barras», «Cantidad»).",
    };
  }
  (Object.keys(posiciones) as Campo[]).forEach((c) => (columnas[c] = true));

  const datos = filas.slice(cabecera + 1);
  if (datos.length > MAXIMO_FILAS) {
    return {
      filas: [],
      columnas,
      problema: `El archivo tiene ${datos.length} filas y el máximo es ${MAXIMO_FILAS}: partilo en dos.`,
    };
  }

  const resultado: FilaRecuento[] = [];
  datos.forEach((original, i) => {
    if (original.every((c) => !(c ?? "").trim())) return; // fila vacía
    const barras = celda(original, posiciones.barras);
    const codigo = celda(original, posiciones.codigo);
    const nombre = celda(original, posiciones.nombre).replace(/\s+/g, " ");
    const textoCantidad = celda(original, posiciones.cantidad);
    const cantidad = leerNumero(textoCantidad);
    const textoMinimo = celda(original, posiciones.minimo);
    const minimo = textoMinimo ? leerNumero(textoMinimo) : null;

    let error = "";
    if (!barras && !codigo && !nombre) error = "No tiene código ni nombre";
    else if (cantidad === null) {
      error = textoCantidad
        ? "La cantidad no es un número"
        : "Falta la cantidad";
    } else if (cantidad < 0) error = "La cantidad no puede ser negativa";
    else if (cantidad > CANTIDAD_MAXIMA)
      error = "La cantidad es demasiado grande";
    else if (textoMinimo && (minimo === null || minimo < 0)) {
      error = "El mínimo no es un número válido";
    }
    resultado.push({
      numero: cabecera + 2 + i,
      original,
      barras,
      codigo,
      nombre,
      cantidad,
      minimo,
      error,
    });
  });
  return { filas: resultado, columnas, problema: null };
};

// ---------------------------------------------------------------------------------------------
// Cruce con los productos de la cuenta
// ---------------------------------------------------------------------------------------------

export interface ProductoParaRecuento {
  id: number;
  stock_minimo?: number | null;
  nombre: string;
  codigo_barras: string | null;
  codigo: string | null;
  controla_stock: boolean;
  stock_actual: number | null;
}

export type VeredictoRecuento =
  | "cambia"
  | "activa"
  | "sin_cambios"
  | "no_encontrado"
  | "ambiguo"
  | "invalido"
  | "repetido";

export interface FilaAnalizadaRecuento {
  fila: FilaRecuento;
  veredicto: VeredictoRecuento;
  producto?: ProductoParaRecuento;
  /** Stock que figura hoy (0 si no controlaba). */
  actual?: number;
  motivo: string;
}

export interface AnalisisRecuento {
  filas: FilaAnalizadaRecuento[];
  cambian: number;
  activan: number;
  sinCambios: number;
  noEncontrados: number;
  ambiguos: number;
  invalidos: number;
  repetidos: number;
  /** Suma de lo que sube y de lo que baja el stock, para que se vea de un vistazo. */
  sube: number;
  baja: number;
  /** Filas que cambian de golpe (10 veces o más): suele ser un punto de miles mal leído. */
  saltos: FilaAnalizadaRecuento[];
  /** Lo que se manda al servidor (una entrada por producto). */
  items: { producto_id: number; cantidad: number; minimo: number | null }[];
}

const indexar = (
  productos: readonly ProductoParaRecuento[],
  clave: (p: ProductoParaRecuento) => string | null | undefined,
  normalizar: (t: string) => string,
) => {
  const mapa = new Map<string, ProductoParaRecuento[]>();
  for (const p of productos) {
    const k = clave(p);
    if (!k || !k.trim()) continue;
    const norm = normalizar(k);
    if (!norm) continue;
    mapa.set(norm, [...(mapa.get(norm) ?? []), p]);
  }
  return mapa;
};

/**
 * Cruza cada fila con un producto: primero por código de barras, después por código y por último por
 * nombre. Si un código coincide con más de un producto, no se adivina: queda «ambiguo». Si el mismo
 * producto aparece dos veces en el archivo, vale la última fila.
 */
export const analizarRecuento = (
  filas: readonly FilaRecuento[],
  productos: readonly ProductoParaRecuento[],
): AnalisisRecuento => {
  const porBarras = indexar(productos, (p) => p.codigo_barras, claveCodigo);
  const porCodigo = indexar(productos, (p) => p.codigo, claveCodigo);
  const porNombre = indexar(productos, (p) => p.nombre, claveNombre);

  const analizadas: FilaAnalizadaRecuento[] = filas.map((fila) => {
    if (fila.error) return { fila, veredicto: "invalido", motivo: fila.error };

    const criterios: [
      Map<string, ProductoParaRecuento[]>,
      string,
      (t: string) => string,
      string,
    ][] = [
      [porBarras, fila.barras, claveCodigo, "código de barras"],
      [porCodigo, fila.codigo, claveCodigo, "código"],
      [porNombre, fila.nombre, claveNombre, "nombre"],
    ];
    for (const [mapa, texto, normalizar, etiqueta] of criterios) {
      const hallados = texto ? (mapa.get(normalizar(texto)) ?? []) : [];
      if (hallados.length === 1) {
        const producto = hallados[0];
        const actual = producto.controla_stock
          ? Number(producto.stock_actual ?? 0)
          : 0;
        const nuevo = fila.cantidad as number;
        if (!producto.controla_stock) {
          return {
            fila,
            veredicto: "activa",
            producto,
            actual,
            motivo: "Empieza a controlarse con esta cantidad",
          };
        }
        // Misma cantidad pero otro mínimo: también es un cambio (el servidor lo aplica)
        const minimoCambia =
          fila.minimo !== null &&
          producto.stock_minimo !== undefined &&
          Number(producto.stock_minimo) !== fila.minimo;
        return nuevo === actual && !minimoCambia
          ? {
              fila,
              veredicto: "sin_cambios",
              producto,
              actual,
              motivo: "Ya figura esa cantidad",
            }
          : {
              fila,
              veredicto: "cambia",
              producto,
              actual,
              motivo:
                nuevo === actual
                  ? `Cambia el mínimo a ${fila.minimo}`
                  : `Pasa de ${actual} a ${nuevo}`,
            };
      }
      if (hallados.length > 1) {
        return {
          fila,
          veredicto: "ambiguo",
          motivo: `Hay ${hallados.length} productos con ese ${etiqueta}: no se sabe cuál es`,
        };
      }
    }
    return {
      fila,
      veredicto: "no_encontrado",
      motivo: "No hay ningún producto con ese código ni con ese nombre",
    };
  });

  // Un mismo producto dos veces: vale la última fila; las anteriores quedan «repetidas»
  const ultima = new Map<number, number>();
  analizadas.forEach((a, i) => {
    if (a.producto) ultima.set(a.producto.id, i);
  });
  analizadas.forEach((a, i) => {
    if (a.producto && ultima.get(a.producto.id) !== i) {
      a.veredicto = "repetido";
      a.motivo = "El producto aparece otra vez más abajo: vale esa fila";
    }
  });

  const cuenta = (v: VeredictoRecuento) =>
    analizadas.filter((a) => a.veredicto === v).length;
  let sube = 0;
  let baja = 0;
  const items: AnalisisRecuento["items"] = [];
  const saltos: FilaAnalizadaRecuento[] = [];
  for (const a of analizadas) {
    if (a.veredicto !== "cambia" && a.veredicto !== "activa") continue;
    const nuevo = a.fila.cantidad as number;
    const dif = nuevo - (a.actual ?? 0);
    const actual = a.actual ?? 0;
    if (
      a.veredicto === "cambia" &&
      Math.abs(dif) >= 50 &&
      (actual > 0 ? nuevo >= actual * 10 || nuevo * 10 <= actual : false)
    ) {
      saltos.push(a);
    }
    if (a.veredicto === "cambia") {
      if (dif > 0) sube += dif;
      else baja += -dif;
    }
    items.push({
      producto_id: (a.producto as ProductoParaRecuento).id,
      cantidad: nuevo,
      minimo: a.fila.minimo,
    });
  }
  return {
    filas: analizadas,
    cambian: cuenta("cambia"),
    activan: cuenta("activa"),
    sinCambios: cuenta("sin_cambios"),
    noEncontrados: cuenta("no_encontrado"),
    ambiguos: cuenta("ambiguo"),
    invalidos: cuenta("invalido"),
    repetidos: cuenta("repetido"),
    sube: Math.round(sube * 100) / 100,
    baja: Math.round(baja * 100) / 100,
    saltos,
    items,
  };
};

/** Filas que no se aplican (con la fila y el motivo), para bajarlas y corregirlas. */
export const filasNoAplicadas = (
  analisis: AnalisisRecuento,
): (string | number)[][] =>
  analisis.filas
    .filter(
      (a) =>
        a.veredicto === "no_encontrado" ||
        a.veredicto === "ambiguo" ||
        a.veredicto === "invalido" ||
        a.veredicto === "repetido",
    )
    .map((a) => [a.fila.numero, ...a.fila.original, a.motivo]);
