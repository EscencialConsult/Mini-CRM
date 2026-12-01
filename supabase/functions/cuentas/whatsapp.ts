// Cuentas · vincular el número de WhatsApp (phone_number_id de Kapso) a una cuenta. Lógica pura: sin Deno ni
// imports, para probarla con Node 24 (`node supabase/functions/cuentas/whatsapp.prueba.mjs`).

export interface ErrorDeEntrada {
  ok: false;
  estado: number;
  mensaje: string;
  codigo: string;
}

export type PedidoWhatsapp =
  | { ok: true; accion: "vincular"; kapsoNumeroId: string; numero: string | null }
  | { ok: true; accion: "quitar"; numeroId: number };

const rechazo = (mensaje: string, codigo: string): ErrorDeEntrada => ({ ok: false, estado: 400, mensaje, codigo });

/** El phone_number_id de Kapso/Meta: solo dígitos, de 8 a 20. Siempre como texto (un número JSON perdería dígitos). */
export const KAPSO_ID_REGEX = /^\d{8,20}$/;
const NUMERO_MAXIMO = 40;
const DIGITOS_MINIMOS = 6;

/** El número para mostrar: opcional; un teléfono (+ dígitos, espacios, guiones, paréntesis, puntos). */
export const leerNumeroVisible = (valor: unknown): { ok: true; numero: string | null } | ErrorDeEntrada => {
  if (valor === undefined || valor === null) return { ok: true, numero: null };
  if (typeof valor !== "string") return rechazo("El número tiene que ser un texto", "invalid_whatsapp_number");
  const numero = valor.trim().replace(/\s+/g, " ");
  if (numero === "") return { ok: true, numero: null };
  const digitos = numero.replace(/\D/g, "").length;
  if (
    numero.length > NUMERO_MAXIMO ||
    !/^\+?[\d\s().-]+$/.test(numero) ||
    digitos < DIGITOS_MINIMOS ||
    digitos > 20
  ) {
    return rechazo(
      `El número no parece un teléfono (ej.: +54 9 11 5555-1234, hasta ${NUMERO_MAXIMO} caracteres)`,
      "invalid_whatsapp_number",
    );
  }
  return { ok: true, numero };
};

/** Valida el bloque `whatsapp` del PATCH de cuentas. */
export const leerPedidoWhatsapp = (valor: unknown): PedidoWhatsapp | ErrorDeEntrada => {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) {
    return rechazo("Pedido de WhatsApp inválido", "invalid_whatsapp");
  }
  const pedido = valor as Record<string, unknown>;

  if (pedido.accion === "vincular") {
    const id = typeof pedido.kapso_numero_id === "string" ? pedido.kapso_numero_id.trim() : "";
    if (!KAPSO_ID_REGEX.test(id)) {
      return rechazo(
        "El ID del número de Kapso (phone_number_id) son solo dígitos, entre 8 y 20",
        "invalid_kapso_number",
      );
    }
    const numero = leerNumeroVisible(pedido.numero);
    if (!numero.ok) return numero;
    return { ok: true, accion: "vincular", kapsoNumeroId: id, numero: numero.numero };
  }

  if (pedido.accion === "quitar") {
    const id = pedido.numero_id;
    if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) {
      return rechazo("Falta el id del número que se quita", "invalid_whatsapp_id");
    }
    return { ok: true, accion: "quitar", numeroId: id };
  }

  return rechazo("Acción de WhatsApp inválida (vincular o quitar)", "invalid_whatsapp_action");
};

/** Los campos que edita el PATCH común: no se mezclan con el bloque `whatsapp`. */
export const CAMPOS_DE_EDICION = ["nombre", "activa", "modulos", "max_usuarios", "prueba", "dias", "usuario_id"] as const;

export const camposMezclados = (cuerpo: Record<string, unknown>): string[] =>
  CAMPOS_DE_EDICION.filter((campo) => cuerpo[campo] !== undefined);

export interface FilaNumero {
  id: number;
  cuenta_id: number;
  kapso_numero_id: string | null;
  activo: boolean;
}

export type DecisionVinculo =
  | { tipo: "nuevo" }
  | { tipo: "ya_vinculado"; id: number }
  | { tipo: "reactivar"; id: number }
  | { tipo: "otra_cuenta"; cuentaId: number };

/**
 * Qué hacer al vincular `kapsoNumeroId` a `cuentaId`, dadas las filas con ese ID de Kapso (de cualquier cuenta):
 *   - activo en OTRA cuenta → se rechaza (un número de Kapso atiende a una sola cuenta);
 *   - activo en la misma → no se hace nada;
 *   - desactivado en la misma → se reactiva (así no se acumulan filas);
 *   - sin filas → se crea.
 */
export const decidirVinculo = (filas: readonly FilaNumero[], cuentaId: number, kapsoNumeroId: string): DecisionVinculo => {
  const mias = filas.filter((fila) => fila.kapso_numero_id === kapsoNumeroId);
  const ajena = mias.find((fila) => fila.activo && fila.cuenta_id !== cuentaId);
  if (ajena) return { tipo: "otra_cuenta", cuentaId: ajena.cuenta_id };
  const activa = mias.find((fila) => fila.activo && fila.cuenta_id === cuentaId);
  if (activa) return { tipo: "ya_vinculado", id: activa.id };
  const inactiva = [...mias]
    .filter((fila) => fila.cuenta_id === cuentaId)
    .sort((a, b) => b.id - a.id)[0];
  if (inactiva) return { tipo: "reactivar", id: inactiva.id };
  return { tipo: "nuevo" };
};

/** Lo único que la plataforma ve de un número: nunca el secreto del webhook. */
export const publicarNumero = (fila: Record<string, unknown>) => ({
  id: fila.id as number,
  numero: (fila.numero ?? null) as string | null,
  kapso_numero_id: (fila.kapso_numero_id ?? null) as string | null,
  activo: fila.activo === true,
});

/** Agrupa los números por cuenta (todas las cuentas aparecen, con lista vacía si no tienen). */
export const numerosPorCuenta = (
  cuentaIds: readonly number[],
  filas: readonly (Record<string, unknown> & { cuenta_id: number })[],
) => {
  const mapa = new Map<number, ReturnType<typeof publicarNumero>[]>(cuentaIds.map((id) => [id, []]));
  for (const fila of [...filas].sort((a, b) => (a.id as number) - (b.id as number))) {
    mapa.get(fila.cuenta_id)?.push(publicarNumero(fila));
  }
  return mapa;
};
