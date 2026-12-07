import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import {
  moverPeriodo,
  periodoDe,
  type PeriodoObjetivo,
} from "../domain/objetivos";
import { hoyArgentina } from "../domain/ultimaCompra";
import { VISTAS_PERIODO, tituloPeriodo } from "./periodos";

const NOMBRE: Record<PeriodoObjetivo, string> = {
  diario: "día",
  semanal: "semana",
  mensual: "mes",
};

/** Día / Semana / Mes con flechas. No deja avanzar más allá del período en curso. */
export const SelectorPeriodo = ({
  periodo,
  fecha,
  onPeriodo,
  onFecha,
}: {
  periodo: PeriodoObjetivo;
  fecha: string;
  onPeriodo: (periodo: PeriodoObjetivo) => void;
  onFecha: (fecha: string) => void;
}) => {
  const enCurso = periodoDe(periodo, fecha).hasta >= hoyArgentina();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <ToggleGroup
        type="single"
        variant="outline"
        value={periodo}
        onValueChange={(valor) => valor && onPeriodo(valor as PeriodoObjetivo)}
        aria-label="Período"
      >
        {VISTAS_PERIODO.map((opcion) => (
          <ToggleGroupItem
            key={opcion.id}
            value={opcion.id}
            className="min-h-10 px-4"
          >
            {opcion.name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="flex w-full items-center justify-between gap-2 sm:w-auto">
        <Button
          variant="outline"
          size="icon"
          className="size-10"
          aria-label={`Ver ${NOMBRE[periodo]} anterior`}
          onClick={() => onFecha(moverPeriodo(periodo, fecha, -1))}
        >
          <ChevronLeft />
        </Button>
        <p
          aria-live="polite"
          className="font-titulo min-w-0 text-center text-sm font-semibold tabular-nums sm:min-w-64"
        >
          {tituloPeriodo(periodo, fecha)}
        </p>
        <Button
          variant="outline"
          size="icon"
          className="size-10"
          aria-label={`Ver ${NOMBRE[periodo]} siguiente`}
          disabled={enCurso}
          onClick={() => onFecha(moverPeriodo(periodo, fecha, 1))}
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
};
