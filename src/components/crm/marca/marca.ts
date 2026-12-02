import { useCrmIdentity } from "../providers/authProvider";
import { getSupabaseClient } from "../providers/supabase";
import { rutaDeLogo } from "./colores";

/** Bucket público con los logos de las cuentas (solo la plataforma sube o borra). */
export const BUCKET_MARCAS = "marcas";

/** La dirección pública del logo guardado (null si la cuenta no tiene). */
export const urlDeLogo = (ruta: string | null | undefined): string | null =>
  ruta
    ? getSupabaseClient().storage.from(BUCKET_MARCAS).getPublicUrl(ruta).data
        .publicUrl
    : null;

/** Sube el logo y devuelve dónde quedó; un nombre nuevo cada vez, así nadie ve el viejo en caché. */
export const subirLogo = async (cuentaId: number, archivo: File) => {
  const ruta = rutaDeLogo(cuentaId, archivo.type, crypto.randomUUID());
  const { error } = await getSupabaseClient()
    .storage.from(BUCKET_MARCAS)
    .upload(ruta, archivo, {
      contentType: archivo.type,
      cacheControl: "31536000",
      upsert: false,
    });
  if (error) {
    throw new Error(
      /exceeded|too large|size/i.test(error.message)
        ? "El logo pesa más de 512 KB"
        : /mime|type/i.test(error.message)
          ? "El logo tiene que ser una imagen PNG, JPG o WEBP"
          : "No se pudo subir el logo. Probá de nuevo.",
    );
  }
  return ruta;
};

/** Borra un logo que ya no se usa (si falla, solo queda un archivo huérfano: no se avisa). */
export const borrarLogo = async (ruta: string | null | undefined) => {
  if (!ruta) return;
  await getSupabaseClient()
    .storage.from(BUCKET_MARCAS)
    .remove([ruta])
    .catch(() => undefined);
};

/** El logo de la cuenta, si tiene: lo muestra el menú en lugar del de Dealflow. */
export const useLogoDeCuenta = () => {
  const { identity } = useCrmIdentity();
  return {
    ruta: identity?.cuenta?.marca_logo ?? null,
    nombre: identity?.cuenta?.nombre ?? "",
  };
};
