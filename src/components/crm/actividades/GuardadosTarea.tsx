import { Check, RotateCcw } from "lucide-react";
import { useWatch } from "react-hook-form";

import type { Actividad, TipoActividad } from "../domain/types";
import { GuardarCon } from "../shared/RecordForm";

/**
 * Completar o reabrir desde el modal: guardan el formulario junto con el
 * cambio de estado. Las notas no tienen (siempre están completadas).
 */
export const GuardadosTarea = ({
  actividad,
  alTocarCompletar,
}: {
  actividad?: Actividad;
  /** Recibe dónde estaba el botón que completa, para el «¡Hecho!» al guardar. */
  alTocarCompletar: (caja: DOMRect) => void;
}) => {
  const tipo = useWatch({ name: "tipo" }) as TipoActividad | undefined;
  if (tipo === "nota") return null;

  if (actividad?.completada) {
    return (
      <GuardarCon
        etiqueta="Reabrir"
        icono={<RotateCcw />}
        valores={{ completada: false }}
      />
    );
  }
  return (
    <span
      className="contents"
      onClickCapture={(evento) =>
        alTocarCompletar(
          (evento.target as Element).closest("button")!.getBoundingClientRect(),
        )
      }
    >
      <GuardarCon
        etiqueta={actividad ? "Completar" : "Guardar completada"}
        icono={<Check />}
        variante="success"
        valores={{ completada: true }}
      />
    </span>
  );
};
