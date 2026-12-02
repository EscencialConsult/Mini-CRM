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
export const variablesDeMarca = (color: Hex): VariablesDeMarca => {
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
  return { claro: armar(FONDO_CLARO), oscuro: armar(FONDO_OSCURO) };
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
