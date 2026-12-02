import type { Hex } from "./colores";

/**
 * Colores de marca sugeridos a partir del logo que se sube.
 *  - `coloresDominantes`: función pura (sin DOM ni red) sobre los píxeles RGBA, probada en
 *    scripts/probar-colores-logo.mjs.
 *  - `coloresDeArchivo`: lee el archivo en el navegador y llama a la anterior.
 */

/** Por debajo de esta opacidad el píxel no cuenta (fondo transparente, bordes suavizados). */
const ALFA_MINIMO = 128;
/** Diferencia entre el canal más alto y el más bajo por debajo de la cual es un gris. */
const CROMA_MINIMA = 30;
/** Canal más alto por debajo de esto: casi negro. */
const CASI_NEGRO = 35;
/** Canal más bajo por encima de esto: casi blanco. */
const CASI_BLANCO = 225;
/** Si lo de color es menos que esta fracción de lo visible, el logo se toma como solo neutro (ruido de JPEG). */
const FRACCION_MINIMA_COLOR = 0.01;
/** Dos baldes con tonos a menos de estos grados se unen: un degradé de rojos es UN rojo. */
const UNION_TONO_GRADOS = 18;
/** Grupos con menos que esta fracción del color total se descartan (bordes entre dos colores), salvo el primero. */
const FRACCION_MINIMA_GRUPO = 0.05;
/** 4 bits por canal: 4096 baldes posibles. */
const BITS_DESCARTADOS = 4;

interface Balde {
  clave: number;
  cantidad: number;
  r: number;
  g: number;
  b: number;
}

const promedio = (balde: Balde): [number, number, number] => [
  Math.round(balde.r / balde.cantidad),
  Math.round(balde.g / balde.cantidad),
  Math.round(balde.b / balde.cantidad),
];

const aHex = ([r, g, b]: [number, number, number]): Hex =>
  `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;

/** Tono en grados (0–360) de un color con croma; los grises no llegan acá. */
const tono = ([r, g, b]: [number, number, number]): number => {
  const max = Math.max(r, g, b);
  const croma = max - Math.min(r, g, b);
  if (croma === 0) return 0;
  const h =
    max === r
      ? ((g - b) / croma) % 6
      : max === g
        ? (b - r) / croma + 2
        : (r - g) / croma + 4;
  return (h * 60 + 360) % 360;
};

const distanciaDeTono = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};

const esNeutro = (r: number, g: number, b: number) => {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max - min < CROMA_MINIMA || max < CASI_NEGRO || min > CASI_BLANCO;
};

const esCasiBlanco = (r: number, g: number, b: number) =>
  Math.min(r, g, b) > CASI_BLANCO;

const sumar = (baldes: Map<number, Balde>, r: number, g: number, b: number) => {
  const clave =
    ((r >> BITS_DESCARTADOS) << 8) |
    ((g >> BITS_DESCARTADOS) << 4) |
    (b >> BITS_DESCARTADOS);
  const balde = baldes.get(clave);
  if (balde) {
    balde.cantidad++;
    balde.r += r;
    balde.g += g;
    balde.b += b;
  } else {
    baldes.set(clave, { clave, cantidad: 1, r, g, b });
  }
};

/** Más presente primero; a igual cantidad, por clave (determinista). */
const porPresencia = (
  a: { cantidad: number; clave: number },
  b: { cantidad: number; clave: number },
) => b.cantidad - a.cantidad || a.clave - b.clave;

/**
 * Hasta `maximo` colores representativos del logo, del más presente al menos, en «#rrggbb» minúscula.
 * `pixeles` es RGBA, 4 bytes por píxel (como ImageData.data).
 *  - No cuentan los transparentes (alfa < 128).
 *  - Fondos y textos (casi blancos, casi negros, grises) no se sugieren, salvo que el logo sea solo eso: ahí
 *    devuelve el gris o negro dominante (un logo solo blanco no sugiere nada).
 *  - Los tonos parecidos se unen y cada grupo se representa con su balde más poblado (no con un promedio, que
 *    en un degradé daría un color barroso).
 */
export const coloresDominantes = (
  pixeles: Uint8ClampedArray,
  maximo = 4,
): Hex[] => {
  if (maximo < 1) return [];
  const color = new Map<number, Balde>();
  const neutros = new Map<number, Balde>();
  let visibles = 0;
  let deColor = 0;

  for (let i = 0; i + 3 < pixeles.length; i += 4) {
    if (pixeles[i + 3] < ALFA_MINIMO) continue;
    const r = pixeles[i];
    const g = pixeles[i + 1];
    const b = pixeles[i + 2];
    visibles++;
    if (esNeutro(r, g, b)) {
      sumar(neutros, r, g, b);
    } else {
      deColor++;
      sumar(color, r, g, b);
    }
  }
  if (!visibles) return [];

  // Solo neutros (o un rastro de color que es ruido): el gris o negro dominante, nunca el blanco
  if (deColor < visibles * FRACCION_MINIMA_COLOR) {
    const dominante = [...neutros.values()]
      .filter((balde) => !esCasiBlanco(...promedio(balde)))
      .sort(porPresencia)[0];
    return dominante ? [aHex(promedio(dominante))] : [];
  }

  // Une los baldes de tono parecido; el centro de cada grupo es su balde más poblado (el primero que entra)
  const grupos: {
    clave: number;
    cantidad: number;
    representante: [number, number, number];
    tono: number;
  }[] = [];
  for (const balde of [...color.values()].sort(porPresencia)) {
    const rgb = promedio(balde);
    const t = tono(rgb);
    const grupo = grupos.find(
      (g) => distanciaDeTono(g.tono, t) < UNION_TONO_GRADOS,
    );
    if (grupo) grupo.cantidad += balde.cantidad;
    else
      grupos.push({
        clave: balde.clave,
        cantidad: balde.cantidad,
        representante: rgb,
        tono: t,
      });
  }

  return grupos
    .sort(porPresencia)
    .filter(
      (grupo, i) =>
        i === 0 || grupo.cantidad >= deColor * FRACCION_MINIMA_GRUPO,
    )
    .slice(0, maximo)
    .map((grupo) => aHex(grupo.representante));
};

/** Lado máximo de la imagen reducida que se analiza: alcanza para los colores y es instantáneo. */
const LADO_MAXIMO = 64;

/** Colores sugeridos del archivo de logo (en el navegador). Ante cualquier error devuelve [] sin tirar. */
export const coloresDeArchivo = async (archivo: File): Promise<Hex[]> => {
  let imagen: ImageBitmap | null = null;
  try {
    imagen = await createImageBitmap(archivo);
    const escala = Math.min(
      1,
      LADO_MAXIMO / Math.max(imagen.width, imagen.height, 1),
    );
    const ancho = Math.max(1, Math.round(imagen.width * escala));
    const alto = Math.max(1, Math.round(imagen.height * escala));

    let datos: Uint8ClampedArray | null = null;
    if (typeof OffscreenCanvas !== "undefined") {
      const contexto = new OffscreenCanvas(ancho, alto).getContext("2d");
      if (contexto) {
        contexto.drawImage(imagen, 0, 0, ancho, alto);
        datos = contexto.getImageData(0, 0, ancho, alto).data;
      }
    } else {
      const lienzo = document.createElement("canvas");
      lienzo.width = ancho;
      lienzo.height = alto;
      const contexto = lienzo.getContext("2d");
      if (contexto) {
        contexto.drawImage(imagen, 0, 0, ancho, alto);
        datos = contexto.getImageData(0, 0, ancho, alto).data;
      }
    }
    return datos ? coloresDominantes(datos) : [];
  } catch {
    return [];
  } finally {
    imagen?.close();
  }
};
