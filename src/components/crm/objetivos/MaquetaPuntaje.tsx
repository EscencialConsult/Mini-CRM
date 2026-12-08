import { useStore } from "ra-core";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import {
  faltaMigracion,
  nombrePeriodoObjetivo,
  nombreTipoObjetivo,
  tablaDePosiciones,
  type PeriodoObjetivo,
  type PuntajeVendedor,
} from "../domain/objetivos";
import { hoyArgentina } from "../domain/ultimaCompra";
import { Cargando } from "../shared/Cargando";
import { Button } from "@/components/ui/button";
import { Edificio } from "./Edificio";
import { textoCumplidas } from "./formatoObjetivos";
import { AvisoPuntaje, PillPuntaje } from "./Puntaje";
import { DetalleMetas } from "./ResultadosPuntaje";
import { SelectorPeriodo } from "./SelectorPeriodo";
import { usePuntaje } from "./usePuntaje";

/** Un edificio: un vendedor (administrador) o una meta propia (vendedor). */
interface Lote {
  id: string;
  titulo: string;
  bajada: string;
  avance: number | null;
  /** Lo que se muestra al tocarlo. */
  fila: PuntajeVendedor;
}

const lotesDelEquipo = (filas: PuntajeVendedor[]): Lote[] =>
  tablaDePosiciones(filas).map((fila) => ({
    id: fila.usuario_id,
    titulo: fila.vendedor,
    bajada: fila.posicion === null ? "Sin datos" : `${fila.posicion}º`,
    avance: fila.puntaje,
    fila,
  }));

const lotesPropios = (fila: PuntajeVendedor | undefined): Lote[] =>
  (fila?.detalle ?? []).map((meta) => ({
    id: String(meta.objetivo_id),
    titulo: nombreTipoObjetivo(meta.tipo),
    bajada: nombrePeriodoObjetivo(meta.periodo),
    avance: meta.unidades === 0 ? null : Math.floor(meta.avance),
    fila: { ...fila!, detalle: [meta] },
  }));

/**
 * El puntaje como maqueta: el administrador ve un edificio por vendedor, en orden de posición; el
 * vendedor, uno por cada meta suya. Los números aparecen al tocar un edificio.
 *
 * Mejoras:
 * - Tooltips con el puntaje al pasar el mouse.
 * - Mejor manejo de estados (pending/error).
 * - Indicador de período en el texto descriptivo.
 * - Optimización para móvil.
 * - Mejoras de accesibilidad.
 * - Mensajes claros cuando no hay datos.
 */
export const MaquetaPuntaje = ({ esAdmin }: { esAdmin: boolean }) => {
  const [periodo, setPeriodo] = useStore<PeriodoObjetivo>(
    "objetivos.periodo",
    "semanal",
  );
  const [fecha, setFecha] = useState(() => hoyArgentina());
  const [elegido, setElegido] = useState<string | null>(null);
  const ficha = useRef<HTMLDivElement>(null);
  const { data, isPending, error, refetch } = usePuntaje(periodo, fecha);

  const lotes = esAdmin ? lotesDelEquipo(data ?? []) : lotesPropios(data?.[0]);
  const actual = lotes.find((lote) => lote.id === elegido);

  // Tooltip state: muestra el puntaje al pasar el mouse sobre un edificio
  const [hoveredLote, setHoveredLote] = useState<Lote | null>(null);

  // En el celular la ficha queda debajo de la maqueta: se trae a la vista
  useEffect(() => {
    if (elegido) ficha.current?.scrollIntoView({ block: "nearest" });
  }, [elegido]);

  if (error && faltaMigracion(error)) {
    return (
      <AvisoPuntaje texto="La maqueta todavía no está disponible: falta actualizar la base." />
    );
  }

  // Si no hay lotes de datos, mostramos un mensaje en lugar de la lista vacía
  if (lotes.length === 0) {
    return (
      <div className="p-6 text-center text-muted-foreground">
        <p className="text-lg font-medium">
          {esAdmin
            ? "Aún no hay objetivos cargados para este período."
            : "Aún no tenés objetivos asignados en este período."}
        </p>
        {esAdmin && (
          <p className="mt-2 text-sm">
            <Button
              asChild
              onClick={() => setPeriodo("semanal")}
              className="min-h-10 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
            >
              <i className="ph ph-plus-circle mr-2 size-4" aria-hidden />
              Cargar primer objetivo
            </Button>
        </p>)}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <SelectorPeriodo
        periodo={periodo}
        fecha={fecha}
        onPeriodo={setPeriodo}
        onFecha={setFecha}
      />

      {isPending ? (
        <Cargando />
      ) : error ? (
        <AvisoPuntaje
          texto="No se pudo cargar el puntaje."
          onRetry={() => void refetch()}
        />
      ) : (
        <>
          <p className="text-sm text-pretty text-muted-foreground">
            {esAdmin
              ? "Un edificio por vendedor: cada piso son 10 puntos."
              : "Un edificio por cada meta tuya: cada piso es un 10 % de avance."}{" "}
            Con 100 se techa. Tocá uno para ver el detalle.
            {data?.some((fila) => fila.provisional) &&
              " El período sigue en curso."}
          </p>

          <ul className="flex flex-wrap justify-center rounded-lg border bg-card px-1 py-3">
            {lotes.map((lote) => {
              const marcado = lote.id === elegido;
              return (
                <li
                  key={`${periodo}-${lote.id}`}
                  className="w-1/3 min-w-0 sm:w-36"
                  onMouseEnter={() => setHoveredLote(lote)}
                  onMouseLeave={() => setHoveredLote(null)}
                >
                  <button
                    type="button"
                    aria-pressed={marcado}
                    onClick={() => setElegido(marcado ? null : lote.id)}
                    className="flex h-full w-full flex-col items-center rounded-lg pb-2 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                    aria-label={
                      marcado && hoveredLote === lote
                        ? `Desseleccionar ${lote.titulo}`
                        : `Ver detalle de ${lote.titulo}: ${lote.avance ?? 0} puntos`
                    }
                  >
                    <Edificio
                      avance={lote.avance}
                      elegido={marcado}
                      alturaMaxima={10}
                    />
                    <span
                      className={cn(
                        "mt-1 max-w-full px-1 text-center text-sm leading-tight text-balance break-words",
                        marcado ? "font-semibold" : "font-medium",
                      )}
                    >
                      {lote.titulo}
                    </span>
                    <span className="font-subtitulo text-xs text-muted-foreground">
                      {lote.bajada}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {/* Tooltip visible cuando el mouse está sobre un edificio */}
          {hoveredLote && (
            <div
              className="fixed right-4 top-4 bg-primary text-white px-4 py-3 rounded-lg shadow-lg z-50 max-w-xs text-sm"
              role="tooltip"
            >
              <p className="font-medium">{hoveredLote.titulo}</p>
              <p className="mt-1">{hoveredLote.avance ?? 0} puntos</p>
              <p className="text-xs opacity-80">{periodo ?? "período actual"}</p>
            </div>
          )}

          <div ref={ficha} aria-live="polite">
            {actual && (
              <section className="rounded-lg border">
                {/* Con una sola meta, su renglón ya dice nombre y avance */}
                {esAdmin && (
                  <header className="flex items-center justify-between gap-3 border-b px-3 py-3 md:px-4">
                    <div className="min-w-0">
                      <h2 className="truncate text-base font-semibold">
                        {actual.titulo}
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        {textoCumplidas(
                          actual.fila.cumplidas,
                          actual.fila.metas,
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <PillPuntaje puntaje={actual.avance} />
                      <p className="font-titulo text-2xl leading-none font-semibold tabular-nums">
                        {actual.avance ?? "—"}
                      </p>
                    </div>
                  </header>
                )}
                <div className="px-3 md:px-4">
                  <DetalleMetas fila={actual.fila} />
                </div>
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
};