import { SlidersHorizontal } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * En el celular los filtros van plegados detrás de «Filtros», para que el listado se vea sin
 * scrollear; desde `md` quedan siempre a la vista, en la misma fila que el buscador.
 */
export const FiltrosPlegables = ({
  activos,
  children,
}: {
  /** Cuántos filtros hay puestos: se avisa en el botón aunque estén plegados. */
  activos: number;
  children: ReactNode;
}) => {
  const [abierto, setAbierto] = useState(false);
  const id = useId();

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="min-h-10 md:hidden"
        aria-expanded={abierto}
        aria-controls={id}
        onClick={() => setAbierto((valor) => !valor)}
      >
        <SlidersHorizontal />
        {activos > 0 ? `Filtros (${activos})` : "Filtros"}
      </Button>
      <div
        id={id}
        className={cn(
          abierto ? "flex w-full flex-col gap-2" : "hidden",
          "md:contents",
        )}
      >
        {children}
      </div>
    </>
  );
};
