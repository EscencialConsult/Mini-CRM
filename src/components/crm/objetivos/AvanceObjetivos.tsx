import { useStore } from "ra-core";
import { useState } from "react";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

import { formatPorcentaje } from "../domain/format";
import {
  PERIODOS_OBJETIVO,
  agruparPorVendedor,
  faltante,
  fraccionBarra,
  nombreTipoObjetivo,
  periodoDe,
  periodoRecortado,
  type AvanceObjetivo,
  type PeriodoObjetivo,
} from "../domain/objetivos";
import { hoyArgentina } from "../domain/ultimaCompra";
import { Pill } from "../shared/badges";
import {
  NOTA_VENTAS_COMPARTIDAS,
  textoCuenta,
  textoRango,
  valorObjetivo,
} from "./formatoObjetivos";
import { useObjetivosAvance } from "./useObjetivosAvance";

/** Barra de avance: plana, verde al cumplir. */
export const BarraAvance = ({
  fila,
  etiqueta,
}: {
  fila: AvanceObjetivo;
  etiqueta: string;
}) => (
  <div
    role="progressbar"
    aria-label={etiqueta}
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(fraccionBarra(fila.logrado, fila.meta) * 100)}
    className="h-2 overflow-hidden rounded-full bg-muted"
  >
    <div
      className={cn(
        "h-full rounded-full",
        fila.cumplido ? "bg-success" : "bg-primary",
      )}
      style={{ width: `${fraccionBarra(fila.logrado, fila.meta) * 100}%` }}
    />
  </div>
);

export const EstadoAvance = ({ cumplido }: { cumplido: boolean }) =>
  cumplido ? (
    <Pill tono="exito">Cumplido</Pill>
  ) : (
    <Pill tono="aviso">Pendiente</Pill>
  );

/** Un objetivo: qué mide, barra con «logrado de meta», porcentaje y estado. */
export const FilaAvance = ({
  fila,
  titulo,
  editable,
}: {
  fila: AvanceObjetivo;
  /** Texto de la primera columna (por defecto, qué mide). */
  titulo?: string;
  /** El administrador abre el objetivo para editarlo. */
  editable?: boolean;
}) => {
  const nombre = titulo ?? nombreTipoObjetivo(fila.tipo);
  return (
    <li className="grid gap-1.5 py-2 sm:grid-cols-[minmax(9rem,13rem)_1fr_auto] sm:items-center sm:gap-4">
      {editable ? (
        <Link
          to={`/objetivos/${fila.objetivo_id}`}
          className="-mx-1 inline-flex min-h-10 items-center self-start rounded px-1 text-sm font-medium underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:self-center"
        >
          {nombre}
        </Link>
      ) : (
        <span className="text-sm font-medium">{nombre}</span>
      )}
      <div className="space-y-1">
        <BarraAvance fila={fila} etiqueta={`${nombre} de ${fila.vendedor}`} />
        <p className="text-xs text-muted-foreground tabular-nums">
          {valorObjetivo(fila.tipo, fila.logrado)} de{" "}
          {valorObjetivo(fila.tipo, fila.meta)}
          {!fila.cumplido &&
            ` · faltan ${valorObjetivo(fila.tipo, faltante(fila.logrado, fila.meta))}`}
          {periodoRecortado(fila) &&
            ` · ${textoCuenta(fila.desde, fila.hasta)}`}
        </p>
      </div>
      <div className="flex items-center justify-between gap-3 sm:justify-end">
        <span className="font-titulo text-lg font-semibold tabular-nums">
          {formatPorcentaje(fila.porcentaje / 100)}
        </span>
        <EstadoAvance cumplido={fila.cumplido} />
      </div>
    </li>
  );
};

export const ErrorAvance = ({ onRetry }: { onRetry: () => void }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
    No se pudo cargar el avance de los objetivos.
    <Button variant="outline" className="min-h-10" onClick={onRetry}>
      Reintentar
    </Button>
  </div>
);

/**
 * Avance del período elegido (día, semana o mes que contiene la fecha), agrupado por vendedor. El
 * administrador ve a todo el equipo; el vendedor, lo suyo (lo filtra la base).
 */
export const AvanceObjetivos = ({ esAdmin }: { esAdmin: boolean }) => {
  const [periodo, setPeriodo] = useStore<PeriodoObjetivo>(
    "objetivos.periodo",
    "diario",
  );
  const [fecha, setFecha] = useState(() => hoyArgentina());
  const { data, isPending, isError, refetch } = useObjetivosAvance(fecha);
  const rango = periodoDe(periodo, fecha);
  const filas = (data ?? []).filter((fila) => fila.periodo === periodo);
  const grupos = agruparPorVendedor(filas);
  const conVentas = filas.some((fila) => fila.tipo.startsWith("ventas_"));
  const vista =
    PERIODOS_OBJETIVO.find((p) => p.id === periodo) ?? PERIODOS_OBJETIVO[0];

  return (
    <section aria-labelledby="objetivos-avance" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2
            id="objetivos-avance"
            className="font-subtitulo text-xs font-medium tracking-wide text-muted-foreground uppercase"
          >
            Avance
          </h2>
          <p className="text-sm">{textoRango(rango.desde, rango.hasta)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            variant="outline"
            value={periodo}
            onValueChange={(valor) =>
              valor && setPeriodo(valor as PeriodoObjetivo)
            }
            aria-label="Período"
          >
            {PERIODOS_OBJETIVO.map((opcion) => (
              <ToggleGroupItem
                key={opcion.id}
                value={opcion.id}
                className="min-h-10 px-3"
              >
                {opcion.vista}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <label className="sr-only" htmlFor="objetivos-fecha">
            Fecha del período
          </label>
          <Input
            id="objetivos-fecha"
            type="date"
            value={fecha}
            onChange={(evento) =>
              evento.target.value && setFecha(evento.target.value)
            }
            className="min-h-10 w-40"
          />
        </div>
      </div>

      {isPending ? (
        <div className="space-y-2">
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
        </div>
      ) : isError ? (
        <ErrorAvance onRetry={() => void refetch()} />
      ) : grupos.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          {esAdmin
            ? `Nadie tiene objetivos ${vista.name.toLowerCase()}. Cargá uno con «Nuevo objetivo».`
            : `No tenés objetivos ${vista.name.toLowerCase()}.`}
        </p>
      ) : (
        <div className="divide-y rounded-lg border">
          {grupos.map((grupo) => (
            <div key={grupo.usuario_id} className="px-4 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <h3 className="font-medium">{grupo.vendedor}</h3>
                <span className="text-sm text-muted-foreground tabular-nums">
                  {grupo.cumplidos} de {grupo.filas.length}{" "}
                  {grupo.filas.length === 1 ? "cumplido" : "cumplidos"}
                </span>
              </div>
              <ul>
                {grupo.filas.map((fila) => (
                  <FilaAvance
                    key={fila.objetivo_id}
                    fila={fila}
                    editable={esAdmin}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {conVentas && (
        <p className="text-xs text-muted-foreground">
          {NOTA_VENTAS_COMPARTIDAS}
        </p>
      )}
    </section>
  );
};
