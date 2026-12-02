/**
 * Lógica pura del módulo Stock (sin React ni red): se prueba con Node
 * (scripts/probar-stock.mjs). La base es la que descuenta al vender y la que guarda los
 * movimientos; esto solo valida el pedido y explica el estado en pantalla.
 */

export type EstadoStock = "sin_control" | "sin_stock" | "bajo" | "ok";

export const ESTADOS_STOCK: Record<
  EstadoStock,
  { etiqueta: string; tono: "neutro" | "exito" | "aviso" | "peligro" | "info" }
> = {
  ok: { etiqueta: "Con stock", tono: "exito" },
  bajo: { etiqueta: "Stock bajo", tono: "aviso" },
  sin_stock: { etiqueta: "Sin stock", tono: "peligro" },
  sin_control: { etiqueta: "Sin control", tono: "neutro" },
};

/** Lo que se puede anotar a mano, dicho como lo diría quien atiende el depósito. */
export type TipoMovimiento = "entrada" | "salida" | "ajuste";

export const TIPOS_MOVIMIENTO: {
  valor: TipoMovimiento;
  etiqueta: string;
  ayuda: string;
  cantidad: string;
}[] = [
  {
    valor: "entrada",
    etiqueta: "Entró mercadería",
    ayuda:
      "Compra a un proveedor, devolución de un cliente, producción propia.",
    cantidad: "¿Cuántas unidades entraron?",
  },
  {
    valor: "salida",
    etiqueta: "Salió o se perdió",
    ayuda:
      "Rotura, vencimiento, muestra regalada, consumo propio. Las ventas se descuentan solas.",
    cantidad: "¿Cuántas unidades salieron?",
  },
  {
    valor: "ajuste",
    etiqueta: "Conté y hay…",
    ayuda:
      "Hiciste un recuento: ponés cuántas hay en realidad y se corrige la diferencia.",
    cantidad: "¿Cuántas unidades hay en total?",
  },
];

/** Nombre de cada tipo de movimiento en el historial (incluye los que genera el sistema). */
export const NOMBRE_TIPO: Record<string, string> = {
  inicial: "Stock inicial",
  entrada: "Entrada",
  salida: "Salida",
  ajuste: "Ajuste por recuento",
  venta: "Venta",
  devolucion_venta: "Venta revertida",
};

/** Cuánto stock queda después de anotar el movimiento (para mostrarlo antes de guardar). */
export const stockResultante = (
  actual: number,
  tipo: TipoMovimiento,
  cantidad: number,
): number => {
  if (tipo === "entrada") return actual + cantidad;
  if (tipo === "salida") return actual - cantidad;
  return cantidad;
};

/** La diferencia con signo que se guarda (un ajuste guarda lo que falta o sobra). */
export const diferencia = (
  actual: number,
  tipo: TipoMovimiento,
  cantidad: number,
): number => stockResultante(actual, tipo, cantidad) - actual;

/**
 * Una cantidad escrita en es-AR, con el mismo criterio que el recuento por archivo (leerNumero): la coma es el
 * decimal y el punto separa miles («1.250» = 1250, «1.250,5» = 1250,5). Sin coma, un punto seguido de 1 o 2
 * cifras es decimal («12.5»). Hasta 2 decimales; null si no es un número válido.
 */
export const leerCantidad = (texto: string): number | null => {
  const t = texto.trim().replace(/\s+/g, "");
  let limpio: string | null = null;
  if (/^-?(\d+|[1-9]\d{0,2}(\.\d{3})+)(,\d{1,2})?$/.test(t)) {
    // Coma decimal (opcional) y puntos de miles en grupos de tres
    limpio = t.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d+\.\d{1,2}$/.test(t)) {
    limpio = t;
  }
  if (limpio === null) return null;
  const n = Number(limpio);
  // La base guarda hasta 10 dígitos enteros: más que eso es un error de tipeo
  return Number.isFinite(n) && Math.abs(n) < 1_000_000_000 ? n : null;
};

/** Qué falta para poder guardar el movimiento (null = está bien). */
export const validarMovimiento = (
  tipo: TipoMovimiento,
  cantidadTexto: string,
  motivo: string,
  actual: number,
): string | null => {
  const cantidad = leerCantidad(cantidadTexto);
  if (cantidad === null) return "Escribí una cantidad válida";
  if (tipo === "ajuste") {
    if (cantidad < 0) return "El total no puede ser negativo";
    if (cantidad === actual) return "Es la misma cantidad que ya figura";
    if (!motivo.trim()) return "Contanos el motivo del ajuste";
    return null;
  }
  if (cantidad <= 0) return "La cantidad tiene que ser mayor a cero";
  if (tipo === "salida" && !motivo.trim()) return "Contanos por qué salió";
  return null;
};

export interface FilaStock {
  controla_stock: boolean;
  stock_actual: number | null;
  stock_minimo: number | null;
  valor?: number | null;
  estado: EstadoStock;
}

export interface ResumenStock {
  controlados: number;
  sinStock: number;
  bajos: number;
  sinControl: number;
  valor: number;
}

/** Los números de arriba de la pantalla. */
export const resumirStock = (filas: readonly FilaStock[]): ResumenStock => {
  const r: ResumenStock = {
    controlados: 0,
    sinStock: 0,
    bajos: 0,
    sinControl: 0,
    valor: 0,
  };
  for (const f of filas) {
    if (!f.controla_stock) {
      r.sinControl++;
      continue;
    }
    r.controlados++;
    if (f.estado === "sin_stock") r.sinStock++;
    if (f.estado === "bajo") r.bajos++;
    r.valor += Math.max(0, Number(f.valor ?? 0));
  }
  return r;
};

/** «3 unidades», «1 unidad», «2,5 unidades». */
export const textoUnidades = (cantidad: number): string => {
  const abs = Math.abs(cantidad);
  const n = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(
    cantidad,
  );
  return `${n} ${abs === 1 ? "unidad" : "unidades"}`;
};

/**
 * Qué decirle a quien arma una venta sobre el stock del producto elegido. Es solo un aviso:
 * una venta nunca se bloquea (si no alcanza, el stock queda en negativo y se repone después).
 */
export const avisoDeStock = (
  stock: number,
  cantidad: number,
): { tono: "info" | "aviso" | "peligro"; texto: string } => {
  if (stock <= 0) {
    return {
      tono: "peligro",
      texto: "No hay stock de este producto: la venta lo deja en negativo.",
    };
  }
  if (Number.isFinite(cantidad) && cantidad > stock) {
    return {
      tono: "aviso",
      texto: `Solo hay ${textoUnidades(stock)} en stock: con esta cantidad faltarían ${textoUnidades(cantidad - stock)}.`,
    };
  }
  return { tono: "info", texto: `Hay ${textoUnidades(stock)} en stock.` };
};

/**
 * Qué tan lleno está un producto respecto de su mínimo, para la barra de nivel del listado. La barra mide hasta
 * 3 veces el mínimo (la marca del mínimo queda en un tercio): llena = holgado, por debajo de la marca = reponer.
 * Sin mínimo no hay con qué comparar: null (no se dibuja barra).
 */
export const nivelDeStock = (
  stock: number,
  minimo: number,
): { relleno: number; marca: number } | null => {
  if (!(minimo > 0) || !Number.isFinite(stock)) return null;
  const relleno = Math.min(1, Math.max(0, stock / (minimo * 3)));
  return { relleno, marca: 1 / 3 };
};
