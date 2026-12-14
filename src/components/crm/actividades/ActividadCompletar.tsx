import { Check, RotateCcw } from "lucide-react";
import { useNotify, useUpdate } from "ra-core";

import { Button } from "@/components/ui/button";
import { hecho } from "@/juego";

import type { Actividad } from "../domain/types";
import { useRefrescarDatos } from "../shared/useRefrescarDatos";

/**
 * Completar (o reabrir) una tarea desde una fila. Optimista: cambia al
 * instante y vuelve atrás con un aviso si la base lo rechaza. Las notas
 * siempre están completadas: no tienen botón.
 */
export const ActividadCompletar = ({ actividad }: { actividad: Actividad }) => {
  const [actualizar] = useUpdate();
  const notify = useNotify();
  const refrescar = useRefrescarDatos();

  if (actividad.tipo === "nota") return null;

  const completar = !actividad.completada;
  return (
    <Button
      type="button"
      size="sm"
      variant={completar ? "success-ghost" : "ghost"}
      className="min-h-10 shrink-0"
      onClick={(evento) => {
        evento.stopPropagation();
        // Se mide al tocar: cuando responde la base, la fila puede haberse movido
        const caja = evento.currentTarget.getBoundingClientRect();
        actualizar(
          "actividades",
          {
            id: actividad.id,
            data: { completada: completar },
            previousData: actividad,
          },
          {
            mutationMode: "optimistic",
            onError: () =>
              notify("No se pudo actualizar la tarea", { type: "error" }),
            // En modo optimista onSuccess corre antes de la respuesta: acá ya se sabe
            onSettled: (_dato, error) => {
              if (completar && !error) {
                hecho(caja);
                if (actividad.repite) {
                  notify("Tarea completada. La próxima ya quedó programada.", {
                    type: "info",
                  });
                }
              }
              void refrescar();
            },
          },
        );
      }}
    >
      {completar ? <Check /> : <RotateCcw />}
      {completar ? "Completar" : "Reabrir"}
    </Button>
  );
};
