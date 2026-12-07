import logo from "@/assets/logo.webp";
import { cn } from "@/lib/utils";

/**
 * Carga con la marca: el logo de la cuenta latiendo o, si no tiene, el isotipo de
 * Dealflow girando. Aparece a los 150 ms para no parpadear cuando los datos llegan
 * enseguida. `compacto` va en una línea (campos, columnas y secciones chicas).
 */
export const Cargando = ({
  compacto = false,
  etiqueta = "Cargando",
  className,
}: {
  compacto?: boolean;
  etiqueta?: string;
  className?: string;
}) => {
  // Lo deja MarcaDeCuenta; se lee así para no pedir la identidad desde un cargador
  const propio = document.documentElement.dataset.logoCuenta;
  return (
    <div
      role="status"
      className={cn(
        "aparece-tarde flex w-full items-center justify-center text-muted-foreground",
        compacto ? "min-h-10 gap-2" : "min-h-48 flex-col gap-3",
        className,
      )}
    >
      <img
        src={propio ?? logo}
        alt=""
        className={cn(
          "object-contain",
          // Un logo con nombre no se gira
          propio
            ? "motion-safe:animate-pulse"
            : "motion-safe:animate-[spin_1.4s_linear_infinite]",
          compacto ? "size-6" : "size-14",
        )}
      />
      <span className="font-subtitulo text-sm tracking-wide">{etiqueta}…</span>
    </div>
  );
};
