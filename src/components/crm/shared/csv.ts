/**
 * Escritura de celdas CSV para Excel en español (separador `;`, coma decimal).
 *
 * Un texto que Excel o LibreOffice leerían como fórmula (empieza con `=`, `+`,
 * `-`, `@`, tabulación o retorno de carro) se antecede con una comilla simple.
 * Hace falta porque los nombres de los clientes pueden venir de un formulario
 * público: sin esto, un visitante podría ejecutar una fórmula (por ejemplo
 * `=HYPERLINK(...)`) en la planilla de quien exporta.
 */

const PUEDE_SER_FORMULA = /^[\t\r]|^\s*[=+\-@]/;

/**
 * Solo cifras y signos de cuenta: no puede llamar a ninguna función ni apuntar a
 * una celda, así que es inofensivo (teléfonos como «+54 9 11 2233-4455», importes
 * negativos) y se deja tal cual.
 */
const SOLO_CIFRAS = /^[\d\s().,+-]+$/;

const neutralizarFormula = (texto: string): string =>
  PUEDE_SER_FORMULA.test(texto) && !SOLO_CIFRAS.test(texto)
    ? `'${texto}`
    : texto;

/** Una celda lista para escribir en un CSV con `;`. */
export const celdaCsv = (valor: unknown): string => {
  const texto =
    typeof valor === "number"
      ? String(valor).replace(".", ",")
      : neutralizarFormula(String(valor ?? ""));
  return /[";\n\r]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
};

/**
 * Un teléfono para escribir en una planilla: Excel lo muestra como texto, sin error de fórmula ni
 * notación científica. Dos cosas lo rompen:
 *  · un «+» (o «00») inicial: Excel lo lee como fórmula. Se saca y el código de país queda primero
 *    («+54 9 11 5555-1201» → «54 9 11 5555-1201»);
 *  · el número pelado («1155551201»): Excel lo guarda como número («1,16E+09») y pierde los ceros de
 *    adelante. Se agrupa con un espacio y un guion («11 5555-1201»), que no son números ni fechas.
 * Solo cambia eso: el resultado se sigue escribiendo con `celdaCsv`, que neutraliza cualquier texto que
 * empiece con = - @ (un «teléfono» tipeado como «=1+1» sale con comilla, como siempre).
 */
export const telefonoCsv = (telefono: string | null | undefined): string => {
  const texto = String(telefono ?? "")
    .trim()
    .replace(/^\+\s*/, "")
    .replace(/^00(?=\d)/, "");
  if (/^\d{8,}$/.test(texto)) {
    const resto = texto.slice(0, -8);
    return `${resto ? `${resto} ` : ""}${texto.slice(-8, -4)}-${texto.slice(-4)}`;
  }
  return texto;
};
