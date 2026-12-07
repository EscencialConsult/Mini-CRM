/**
 * Colores de marca por cuenta: a partir de UN color que elige la plataforma se arman las variables
 * del tema (claro y oscuro) cuidando que el texto se lea. Sin React ni red: se prueba con Node
 * (scripts/probar-marca.mjs).
 */

export type Hex = `#${string}`;

/** Sugerencias para elegir rápido (todas se leen bien en claro y en oscuro una vez ajustadas). */
export const COLORES_SUGERIDOS: { nombre: string; hex: Hex }[] = [
  { nombre: "Rojo", hex: "#c62828" },
  { nombre: "Naranja", hex: "#e65100" },
  { nombre: "Verde", hex: "#2e7d32" },
  { nombre: "Turquesa", hex: "#00838f" },
  { nombre: "Azul", hex: "#1565c0" },
  { nombre: "Violeta", hex: "#6a1b9a" },
  { nombre: "Bordó", hex: "#8e2440" },
  { nombre: "Gris", hex: "#37474f" },
];

/** «#ABC», «abc», «#AaBbCc» → «#aabbcc». Null si no es un color. */
export const normalizarHex = (texto: string | null | undefined): Hex | null => {
  const limpio = (texto ?? "").trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/.test(limpio)) {
    return `#${[...limpio].map((c) => c + c).join("")}`;
  }
  return /^[0-9a-f]{6}$/.test(limpio) ? `#${limpio}` : null;
};

const aRgb = (hex: Hex): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const aHex = ([r, g, b]: [number, number, number]): Hex =>
  `#${[r, g, b]
    .map((v) =>
      Math.round(Math.min(255, Math.max(0, v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

/** Luminancia relativa (WCAG 2). */
export const luminancia = (hex: Hex): number => {
  const [r, g, b] = aRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** Contraste WCAG entre dos colores: de 1 (igual) a 21 (negro sobre blanco). */
export const contraste = (a: Hex, b: Hex): number => {
  const [x, y] = [luminancia(a), luminancia(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

/** Mezcla `hex` con `hacia` (0 = igual, 1 = todo `hacia`). */
export const mezclar = (hex: Hex, hacia: Hex, t: number): Hex => {
  const a = aRgb(hex);
  const b = aRgb(hacia);
  return aHex(
    [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as [number, number, number],
  );
};

/**
 * El color más parecido a `hex` que se lee sobre `fondo` con al menos `minimo` de contraste:
 * sobre un fondo claro se oscurece de a poco; sobre uno oscuro, se aclara.
 */
export const ajustarContraste = (hex: Hex, fondo: Hex, minimo: number): Hex => {
  const hacia: Hex = luminancia(fondo) > 0.4 ? "#000000" : "#ffffff";
  for (let paso = 0; paso <= 20; paso++) {
    const candidato = mezclar(hex, hacia, paso / 20);
    if (contraste(candidato, fondo) >= minimo) return candidato;
  }
  return hacia;
};

const TEXTO_CLARO: Hex = "#fefeff";
const TEXTO_OSCURO: Hex = "#1a181d";

/** El texto (casi blanco o casi negro) que mejor se lee sobre un color. */
export const textoSobre = (hex: Hex): Hex =>
  contraste(TEXTO_CLARO, hex) >= contraste(TEXTO_OSCURO, hex)
    ? TEXTO_CLARO
    : TEXTO_OSCURO;

// Fondos del tema (los de src/index.css, en hex aproximado)
const FONDO_CLARO: Hex = "#ffffff";
const FONDO_OSCURO: Hex = "#1a181d";

export interface VariablesDeMarca {
  claro: Record<string, string>;
  oscuro: Record<string, string>;
}

/** Las variables del tema que cambian con el color de la cuenta (contraste 4.5:1 para texto). */
// --- OKLCH: para teñir los grises del tema con el tono de la marca -------------

const aLineal = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const aGamma = (v: number) =>
  255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** Un color en OKLCH: luminosidad (0-1), croma y tono (grados). */
export const aOklch = (hex: Hex): { l: number; c: number; h: number } => {
  const [r, g, b] = aRgb(hex).map(aLineal);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const h = (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h };
};

/** OKLCH → hex (lo que se sale de la pantalla se recorta). */
export const deOklch = (l: number, c: number, h: number): Hex => {
  const rad = (h * Math.PI) / 180;
  const A = c * Math.cos(rad);
  const B = c * Math.sin(rad);
  const l_ = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m_ = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s_ = (l - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return aHex([
    aGamma(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_),
    aGamma(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_),
    aGamma(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_),
  ]);
};

/**
 * Los grises del tema (fondo, menú, tarjetas, bordes…) con el tono de la marca, muy suave: así el
 * CRM combina con el color de la empresa y no queda el lavanda de Dealflow. Una marca gris o
 * negra deja los grises neutros.
 */
const neutrosDeMarca = (color: Hex) => {
  const { c, h } = aOklch(color);
  // Croma igual al de los grises de Dealflow (0.004-0.01): apenas un matiz, nunca un fondo de color
  const n = (l: number, croma: number): Hex =>
    deOklch(l, c < 0.03 ? 0 : croma, h);
  return {
    claro: {
      // La tinta también toma el tono: si no, queda el violeta de Dealflow
      "--foreground": n(0.23, 0.012),
      "--card-foreground": n(0.23, 0.012),
      "--popover-foreground": n(0.23, 0.012),
      "--secondary-foreground": n(0.23, 0.012),
      "--accent-foreground": n(0.23, 0.012),
      "--sidebar-foreground": n(0.28, 0.014),
      "--sidebar-accent-foreground": n(0.23, 0.012),
      "--background": n(0.975, 0.004),
      "--secondary": n(0.955, 0.006),
      "--muted": n(0.962, 0.005),
      "--muted-foreground": n(0.49, 0.015),
      "--accent": n(0.945, 0.006),
      "--border": n(0.9, 0.008),
      "--input": n(0.88, 0.009),
      "--sidebar": n(0.97, 0.005),
      "--sidebar-accent": n(0.935, 0.008),
      "--sidebar-border": n(0.9, 0.008),
      "--chart-3": n(0.72, 0.02),
      "--chart-5": n(0.84, 0.015),
      "--etiqueta-gris": n(0.5, 0.015),
    },
    oscuro: {
      "--foreground": n(0.96, 0.004),
      "--card-foreground": n(0.96, 0.004),
      "--popover-foreground": n(0.96, 0.004),
      "--secondary-foreground": n(0.96, 0.004),
      "--accent-foreground": n(0.96, 0.004),
      "--sidebar-foreground": n(0.92, 0.006),
      "--sidebar-accent-foreground": n(0.96, 0.004),
      "--border": n(0.34, 0.01),
      "--input": n(0.38, 0.012),
      "--sidebar-border": n(0.27, 0.008),
      "--background": n(0.2, 0.006),
      "--card": n(0.25, 0.008),
      "--popover": n(0.25, 0.008),
      "--secondary": n(0.3, 0.009),
      "--muted": n(0.28, 0.008),
      "--muted-foreground": n(0.74, 0.015),
      "--accent": n(0.31, 0.009),
      "--sidebar": n(0.15, 0.005),
      "--sidebar-accent": n(0.24, 0.008),
      "--chart-3": n(0.7, 0.02),
      "--chart-5": n(0.82, 0.015),
      "--etiqueta-gris": n(0.75, 0.015),
    },
  };
};

/**
 * El color de la marca con la intensidad acotada: un rojo o un verde «de logo» en un botón grande
 * cansa la vista. Se conserva el tono y la luminosidad; solo baja la saturación si se pasa.
 */
export const CROMA_MAXIMO = 0.15;
export const suavizar = (color: Hex): Hex => {
  const { l, c, h } = aOklch(color);
  return c <= CROMA_MAXIMO ? color : deOklch(l, CROMA_MAXIMO, h);
};

/**
 * Las variables del tema que cambian con el color de la cuenta: el color principal (con contraste
 * 4.5:1 para texto contra la superficie menos favorable de cada modo) y los grises teñidos.
 */
export const variablesDeMarca = (original: Hex): VariablesDeMarca => {
  const color = suavizar(original);
  const neutros = neutrosDeMarca(color);
  const armar = (fondo: Hex) => {
    // 4.6 y no 4.5: el texto del botón es casi blanco (#fefeff), no blanco puro
    const principal = ajustarContraste(color, fondo, 4.6);
    const texto = textoSobre(principal);
    const suave = ajustarContraste(color, fondo, 3);
    return {
      "--primary": principal,
      "--primary-foreground": texto,
      "--sidebar-primary": principal,
      "--sidebar-primary-foreground": texto,
      "--ring": suave,
      "--sidebar-ring": suave,
      // La barra del ítem activo y los acentos de marca dejan el degradé de Dealflow
      "--marca-1": principal,
      "--marca-2": principal,
      "--marca-3": principal,
      "--viz-1": suave,
      "--chart-1": suave,
    };
  };
  return {
    // En claro, la superficie menos favorable para leer el color es «accent» (la más oscura)
    claro: { ...neutros.claro, ...armar(neutros.claro["--accent"]) },
    // En oscuro, la más clara: «accent» también
    oscuro: { ...neutros.oscuro, ...armar(neutros.oscuro["--accent"]) },
  };
};

/** La hoja de estilos que pisa el tema: va después de index.css, así gana a igual especificidad. */
export const cssDeMarca = (color: Hex): string => {
  const { claro, oscuro } = variablesDeMarca(color);
  const bloque = (vars: Record<string, string>) =>
    Object.entries(vars)
      .map(([k, v]) => `${k}:${v};`)
      .join("");
  return `:root{${bloque(claro)}}.dark{${bloque(oscuro)}}`;
};

/** Qué tan bien se ve el color elegido tal cual (para avisar antes de guardar). */
export const avisoDeColor = (color: Hex): string | null => {
  if (contraste(color, FONDO_CLARO) < 3) {
    return "Es un color muy claro: en los botones y textos se va a usar una versión más oscura para que se lea.";
  }
  if (contraste(color, FONDO_OSCURO) < 3) {
    return "Es un color muy oscuro: en modo oscuro se va a usar una versión más clara para que se lea.";
  }
  return null;
};

export const FORMATOS_LOGO = ["image/png", "image/jpeg", "image/webp"] as const;
export const TAMANO_MAXIMO_LOGO = 512 * 1024;

/** Por qué no sirve un archivo como logo (null = sirve). */
export const problemaDeLogo = (archivo: {
  type: string;
  size: number;
}): string | null => {
  if (!(FORMATOS_LOGO as readonly string[]).includes(archivo.type)) {
    return "El logo tiene que ser una imagen PNG, JPG o WEBP.";
  }
  if (archivo.size > TAMANO_MAXIMO_LOGO) {
    return "El logo pesa más de 512 KB: achicalo o guardalo como PNG o WEBP.";
  }
  return null;
};

/** Dónde se guarda el logo de una cuenta: «<cuenta>/<nombre único>.<ext>». */
export const rutaDeLogo = (cuentaId: number, tipo: string, unico: string) => {
  const extension =
    tipo === "image/png" ? "png" : tipo === "image/webp" ? "webp" : "jpg";
  return `${cuentaId}/${unico.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64) || "logo"}.${extension}`;
};

/** Un logo es «ancho» (trae el nombre escrito) si mide más de 1,6 veces su alto. */
export const esLogoAncho = (ancho: number, alto: number) =>
  alto > 0 && ancho / alto > 1.6;
