import { Button } from "@/components/ui/button";
import { BarraBloques } from "@/components/ui/progress";

import { estadoPuntaje, nombreEstadoPuntaje } from "../domain/objetivos";
import { Pill } from "../shared/badges";

const TONO = {
  cumplio: "exito",
  casi: "aviso",
  no_cumplio: "peligro",
} as const;

/** Cumplió / Casi / No cumplió. Sin nada que contar todavía: «Sin datos». */
export const PillPuntaje = ({
  puntaje,
  className,
}: {
  puntaje: number | null;
  className?: string;
}) => {
  const estado = estadoPuntaje(puntaje);
  return (
    <Pill tono={estado ? TONO[estado] : "neutro"} className={className}>
      {nombreEstadoPuntaje(estado)}
    </Pill>
  );
};

/** Diez bloques de 0 a 100; dorados al cumplir. El estado lo dice la Pill. */
export const BarraPuntaje = ({
  puntaje,
  etiqueta,
  className,
}: {
  puntaje: number | null;
  etiqueta: string;
  className?: string;
}) => (
  <BarraBloques
    logrado={puntaje ?? 0}
    total={100}
    etiqueta={etiqueta}
    className={className}
  />
);

/** Aviso de que la base todavía no tiene el puntaje (o de un error al leerlo). */
export const AvisoPuntaje = ({
  texto,
  onRetry,
}: {
  texto: string;
  onRetry?: () => void;
}) => (
  <div
    role="status"
    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-4 text-sm text-muted-foreground"
  >
    {texto}
    {onRetry && (
      <Button variant="outline" className="min-h-10" onClick={onRetry}>
        Reintentar
      </Button>
    )}
  </div>
);
