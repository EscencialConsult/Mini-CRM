import { normalizarHex } from "./colores";
import { borrarLogo, subirLogo } from "./marca";

/** Lo que se está editando de la marca de una empresa, antes de guardarlo. */
export interface BorradorMarca {
  /** Lo que se escribió (puede estar incompleto); vacío = colores de Dealflow. */
  color: string;
  /** Logo nuevo elegido, todavía sin subir. */
  archivo: File | null;
  /** Quitar el logo que ya tiene. */
  quitarLogo: boolean;
}

export const BORRADOR_VACIO: BorradorMarca = {
  color: "",
  archivo: null,
  quitarLogo: false,
};

export const colorDelBorrador = (borrador: BorradorMarca) =>
  borrador.color.trim() === "" ? null : normalizarHex(borrador.color);

/** El color escrito no es un color (no se puede guardar así). */
export const colorInvalido = (borrador: BorradorMarca) =>
  borrador.color.trim() !== "" && !normalizarHex(borrador.color);

/** ¿Hay algo para guardar respecto de lo que ya tiene la cuenta? */
export const hayCambiosDeMarca = (
  borrador: BorradorMarca,
  colorGuardado: string | null | undefined,
) =>
  (colorDelBorrador(borrador) ?? "") !== (colorGuardado ?? "") ||
  borrador.archivo !== null ||
  borrador.quitarLogo;

type Rpc = (funcion: string, args: Record<string, unknown>) => Promise<unknown>;

/**
 * Guarda la marca de una cuenta: primero sube el logo nuevo y después la guarda en la base. El logo
 * anterior NO se borra: las landings ya creadas guardan su dirección y quedarían con la imagen rota.
 * Si la base rechaza el cambio, se borra el logo recién subido (no lo usa nadie).
 * `colorInvalidoSeIgnora`: en el alta, un color a medio escribir no frena el logo.
 */
export const guardarMarca = async (
  rpc: Rpc,
  cuentaId: number,
  borrador: BorradorMarca,
  logoGuardado: string | null | undefined,
  { colorInvalidoSeIgnora = false } = {},
) => {
  if (colorInvalido(borrador) && !colorInvalidoSeIgnora) {
    throw new Error("El color tiene que ser de la forma #RRGGBB");
  }
  let subido: string | null = null;
  try {
    if (borrador.archivo) subido = await subirLogo(cuentaId, borrador.archivo);
    const logoFinal =
      subido ?? (borrador.quitarLogo ? null : (logoGuardado ?? null));
    await rpc("cuenta_marca_guardar", {
      p_cuenta_id: cuentaId,
      p_color: colorInvalido(borrador) ? null : colorDelBorrador(borrador),
      p_logo: logoFinal,
    });
  } catch (causa) {
    if (subido) await borrarLogo(subido);
    throw causa;
  }
};
