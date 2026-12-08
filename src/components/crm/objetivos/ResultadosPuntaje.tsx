import { ChevronDown, Download } from "lucide-react";
import { useStore } from "ra-core";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { aCsv, descargarArchivo } from "../clientes/importacion/csv";
import { formatNumero, plural } from "../domain/format";
import {
  estadoPuntaje,
  faltaMigracion,
  faltante,
  nombreEstadoPuntaje,
  nombrePeriodoObjetivo,
  nombreTipoObjetivo,
  periodoDe,
  tablaDePosiciones,
  type MetaPuntaje,
  type PeriodoObjetivo,
  type PuntajeVendedor,
} from "../domain/objetivos";
import { hoyArgentina } from "../domain/ultimaCompra";
import { AvanceObjetivos } from "./AvanceObjetivos";
import {
  NOTA_VENTAS_COMPARTIDAS,
  textoCumplidas,
  valorObjetivo,
} from "./formatoObjetivos";
import { AvisoPuntaje, BarraPuntaje, PillPuntaje } from "./Puntaje";
import { SelectorPeriodo } from "./SelectorPeriodo";
import { usePuntaje } from "./usePuntaje";
import { Cargando } from "../shared/Cargando";

const UNIDADES: Record<PeriodoObjetivo, [string, string]> = {
  diario: ["día", "días"],
  semanal: ["semana", "semanas"],
  mensual: ["mes", "meses"],
};

/** Qué pasó con una meta, en una línea. */
const textoMeta = (meta: MetaPuntaje): string => {
  if (meta.unidades === 0) return "Todavía no cuenta";
  const logrado = valorObjetivo(meta.tipo, meta.logrado);
  const objetivo = valorObjetivo(meta.tipo, meta.meta);
  const [singular, pluralTexto] = UNIDADES[meta.periodo];
  if (meta.unidades === 1) {
    const falta = meta.cumplida
      ? ""
      : ` · faltan ${valorObjetivo(meta.tipo, faltante(meta.logrado, meta.meta))}`;
    return `${logrado} de ${objetivo}${falta}`;
  }
  return `Cumplió ${formatNumero(meta.unidades_cumplidas)} de ${plural(meta.unidades, singular, pluralTexto)} · meta ${objetivo} por ${singular} · ${logrado} en total`;
};

export const DetalleMetas = ({ fila }: { fila: PuntajeVendedor }) => (
  <ul className="divide-y">
    {fila.detalle.map((meta) => {
      const nombre = `${nombreTipoObjetivo(meta.tipo)} · ${nombrePeriodoObjetivo(meta.periodo).toLowerCase()}`;
      return (
        <li
          key={meta.objetivo_id}
          className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 py-2.5 sm:grid-cols-[minmax(10rem,15rem)_1fr_4rem] sm:items-center sm:gap-4"
        >
          <p className="text-sm font-medium">
            {nombre}
            <span className="block text-xs font-normal text-muted-foreground">
              Peso {meta.peso}
            </span>
          </p>
          <div className="order-last col-span-2 space-y-1 sm:order-none sm:col-span-1">
            <BarraPuntaje
              puntaje={meta.unidades === 0 ? null : meta.avance}
              etiqueta={`${nombre} de ${fila.vendedor}`}
            />
            <p className="text-xs text-muted-foreground tabular-nums">
              {textoMeta(meta)}
            </p>
          </div>
          <p className="font-titulo text-base font-semibold tabular-nums sm:text-right">
            {meta.unidades === 0 ? "—" : `${Math.floor(meta.avance)} %`}
          </p>
        </li>
      );
    })}
  </ul>
);

/** Un vendedor en la tabla de posiciones; se abre para ver cada meta. */
const FilaPosicion = ({
  fila,
  posicion,
  abiertaAlInicio,
}: {
  fila: PuntajeVendedor;
  /** Sin definir (el vendedor mirando lo suyo): no se muestra la columna. */
  posicion?: number | null;
  abiertaAlInicio: boolean;
}) => {
  const [abierta, setAbierta] = useState(abiertaAlInicio);
  const idDetalle = `puntaje-${fila.usuario_id}`;
  return (
    <li>
      <button
        type="button"
        aria-expanded={abierta}
        aria-controls={idDetalle}
        onClick={() => setAbierta((valor) => !valor)}
        className={cn(
          "grid min-h-16 w-full items-center gap-x-3 gap-y-2 px-3 py-3 text-left hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset md:gap-x-4 md:px-4",
          posicion === undefined
            ? "grid-cols-[1fr_auto_auto] md:grid-cols-[minmax(10rem,16rem)_1fr_4rem_7rem_1.25rem]"
            : "grid-cols-[auto_1fr_auto_auto] md:grid-cols-[2rem_minmax(10rem,16rem)_1fr_4rem_7rem_1.25rem]",
        )}
      >
        {posicion !== undefined && (
          <span className="font-titulo w-6 text-lg font-semibold text-muted-foreground tabular-nums">
            {posicion === null ? "—" : `${posicion}º`}
          </span>
        )}
        <span className="min-w-0">
          <span className="block truncate font-medium">{fila.vendedor}</span>
          <span className="block text-xs text-muted-foreground">
            {textoCumplidas(fila.cumplidas, fila.metas)}
          </span>
        </span>
        <BarraPuntaje
          puntaje={fila.puntaje}
          etiqueta={`Puntaje de ${fila.vendedor}`}
          className="order-last col-span-full md:order-none md:col-span-1"
        />
        <span className="text-right">
          <span className="font-titulo block text-2xl leading-none font-semibold tabular-nums">
            {fila.puntaje ?? "—"}
          </span>
          <PillPuntaje puntaje={fila.puntaje} className="mt-1 md:hidden" />
        </span>
        <PillPuntaje puntaje={fila.puntaje} className="hidden md:inline-flex" />
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 text-muted-foreground transition-transform motion-reduce:transition-none",
            abierta && "rotate-180",
          )}
        />
      </button>
      {abierta && (
        <div id={idDetalle} className="border-t bg-muted/30 px-3 md:px-4">
          <DetalleMetas fila={fila} />
        </div>
      )}
    </li>
  );
};

const exportar = (
  filas: PuntajeVendedor[],
  periodo: PeriodoObjetivo,
  fecha: string,
) => {
  const { desde, hasta } = periodoDe(periodo, fecha);
  const posiciones = tablaDePosiciones(filas);
  descargarArchivo(
    `puntaje-${periodo}-${desde}.csv`,
    aCsv([
      [
        "Posición",
        "Vendedor",
        "Desde",
        "Hasta",
        "Puntaje",
        "Estado",
        "Provisional",
        "Qué se mide",
        "Cada cuánto",
        "Peso",
        "Meta",
        "Logrado",
        "Avance %",
        "Períodos que contaron",
        "Períodos cumplidos",
      ],
      ...posiciones.flatMap((fila) =>
        fila.detalle.map((meta) => [
          fila.posicion ?? "",
          fila.vendedor,
          desde,
          hasta,
          fila.puntaje ?? "",
          nombreEstadoPuntaje(estadoPuntaje(fila.puntaje)),
          fila.provisional ? "Sí" : "No",
          nombreTipoObjetivo(meta.tipo),
          nombrePeriodoObjetivo(meta.periodo),
          meta.peso,
          meta.meta,
          meta.logrado,
          meta.avance,
          meta.unidades,
          meta.unidades_cumplidas,
        ]),
      ),
    ]),
  );
};

/**
 * Resultados del día, la semana o el mes: el administrador ve la tabla de posiciones; el vendedor,
 * solo su puntaje (lo filtra la base). Sin la migración del puntaje, muestra el avance de siempre.
 */
export const ResultadosPuntaje = ({ esAdmin }: { esAdmin: boolean }) => {
  const [periodo, setPeriodo] = useStore<PeriodoObjetivo>(
    "objetivos.periodo",
    "semanal",
  );
  const [fecha, setFecha] = useState(() => hoyArgentina());
  const { data, isPending, error, refetch } = usePuntaje(periodo, fecha);

  if (error && faltaMigracion(error)) {
    return (
      <div className="space-y-4">
        <AvisoPuntaje texto="El puntaje todavía no está disponible: falta actualizar la base. Mientras tanto, este es el avance de cada meta." />
        <AvanceObjetivos esAdmin={esAdmin} />
      </div>
    );
  }

  const filas = tablaDePosiciones(data ?? []);
  const provisional = filas.some((fila) => fila.provisional);
  const conVentas = filas.some((fila) =>
    fila.detalle.some((meta) => meta.tipo.startsWith("ventas_")),
  );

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
      ) : filas.length === 0 ? (
        <AvisoPuntaje
          texto={
            esAdmin
              ? "No hay metas que cuenten en este período. Cargá una con «Nuevo objetivo»."
              : "No tenés metas que cuenten en este período."
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {provisional
                ? "Puntaje provisional: el período sigue en curso."
                : "Período cerrado."}
            </p>
            {esAdmin && (
              <Button
                variant="outline"
                className="min-h-10"
                onClick={() => exportar(data ?? [], periodo, fecha)}
              >
                <Download />
                Exportar CSV
              </Button>
            )}
          </div>
          <ol className="divide-y rounded-lg border">
            {filas.map((fila) => (
              <FilaPosicion
                key={`${periodo}-${fila.usuario_id}`}
                fila={fila}
                posicion={esAdmin ? fila.posicion : undefined}
                abiertaAlInicio={!esAdmin}
              />
            ))}
          </ol>
        </>
      )}
      <p className="text-xs text-muted-foreground">
        Puntaje de 0 a 100: Cumplió es 100, Casi de 80 a 99.
        {conVentas && ` ${NOTA_VENTAS_COMPARTIDAS}`}
      </p>
    </div>
  );
};
