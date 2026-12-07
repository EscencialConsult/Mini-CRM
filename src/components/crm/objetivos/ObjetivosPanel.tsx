import { ChevronRight } from "lucide-react";
import { Link } from "react-router";

import {
  PERIODOS_OBJETIVO,
  nombreTipoObjetivo,
  type AvanceObjetivo,
  type PeriodoObjetivo,
} from "../domain/objetivos";
import { hoyArgentina } from "../domain/ultimaCompra";
import { useCrmIdentity, useEsAdministrador } from "../providers/authProvider";
import { FilaAvance } from "./AvanceObjetivos";
import { NOTA_VENTAS_COMPARTIDAS, textoCumplidas } from "./formatoObjetivos";
import { PillPuntaje } from "./Puntaje";
import { useObjetivosAvance } from "./useObjetivosAvance";
import { usePuntaje } from "./usePuntaje";

const vistaDe = (periodo: string) =>
  PERIODOS_OBJETIVO.find((p) => p.id === periodo)?.vista.toLowerCase() ?? "";

/** Resumen del equipo por período: «Hoy: 3 de 5 cumplidos». */
const ResumenEquipo = ({ filas }: { filas: AvanceObjetivo[] }) => (
  <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
    {PERIODOS_OBJETIVO.map((periodo) => {
      const delPeriodo = filas.filter((fila) => fila.periodo === periodo.id);
      if (!delPeriodo.length) return null;
      const cumplidos = delPeriodo.filter((fila) => fila.cumplido).length;
      return (
        <li key={periodo.id}>
          <span className="text-muted-foreground">{periodo.vista}: </span>
          <span className="font-medium tabular-nums">
            {cumplidos} de {delPeriodo.length}
          </span>{" "}
          {delPeriodo.length === 1 ? "cumplido" : "cumplidos"}
        </li>
      );
    })}
  </ul>
);

const PUNTAJES: readonly { periodo: PeriodoObjetivo; titulo: string }[] = [
  { periodo: "diario", titulo: "Hoy" },
  { periodo: "semanal", titulo: "Semana" },
  { periodo: "mensual", titulo: "Mes" },
];

/** Un período de «Tu puntaje». */
const MiPuntaje = ({
  periodo,
  titulo,
  usuarioId,
}: {
  periodo: PeriodoObjetivo;
  titulo: string;
  usuarioId: string;
}) => {
  const { data } = usePuntaje(periodo, hoyArgentina());
  const fila = data?.find((opcion) => opcion.usuario_id === usuarioId);
  return (
    <div className="px-3 first:pl-0 last:pr-0">
      <dt className="font-subtitulo text-xs tracking-wide text-muted-foreground uppercase">
        {titulo}
      </dt>
      <dd>
        <span className="font-titulo block text-3xl leading-tight font-semibold tabular-nums">
          {fila?.puntaje ?? "—"}
        </span>
        <PillPuntaje puntaje={fila?.puntaje ?? null} />
        {fila && (
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {textoCumplidas(fila.cumplidas, fila.metas)}
          </span>
        )}
      </dd>
    </div>
  );
};

/** Puntaje propio de hoy, la semana y el mes. Sin la función en la base, no aparece. */
const TuPuntaje = ({ usuarioId }: { usuarioId: string }) => {
  // El mes junta las tres clases de meta: si ahí no está, no hay puntaje que mostrar
  const { data } = usePuntaje("mensual", hoyArgentina());
  if (!data?.some((fila) => fila.usuario_id === usuarioId)) return null;
  return (
    <div className="space-y-1.5 border-b pb-3">
      <h3 className="text-sm font-medium">Tu puntaje</h3>
      <dl className="grid grid-cols-3 divide-x sm:max-w-md">
        {PUNTAJES.map((opcion) => (
          <MiPuntaje key={opcion.periodo} {...opcion} usuarioId={usuarioId} />
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        Provisional mientras el período está en curso.
      </p>
    </div>
  );
};

/**
 * Bloque del panel: el vendedor ve su avance de hoy, esta semana y este mes; el administrador, además,
 * cuántos objetivos del equipo van cumplidos. Sin objetivos (o si la base todavía no tiene la función)
 * no aparece.
 */
export const ObjetivosPanel = () => {
  const { identity } = useCrmIdentity();
  const esAdmin = useEsAdministrador();
  const { data } = useObjetivosAvance(hoyArgentina(), !!identity);
  if (!identity || !data?.length) return null;
  const mios = data.filter((fila) => fila.usuario_id === identity.id);
  const delEquipo = esAdmin
    ? data.filter((fila) => fila.usuario_id !== identity.id)
    : [];
  if (!mios.length && !delEquipo.length) return null;

  return (
    <section
      aria-labelledby="panel-objetivos"
      className="space-y-2 rounded-xl border bg-card p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="panel-objetivos" className="font-semibold">
          {mios.length ? "Mis objetivos" : "Objetivos del equipo"}
        </h2>
        <Link
          to="/objetivos"
          className="-mr-2 inline-flex min-h-10 items-center gap-1 rounded px-2 text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          Ver todo
          <ChevronRight aria-hidden className="size-4" />
        </Link>
      </div>
      {mios.length > 0 && <TuPuntaje usuarioId={identity.id} />}
      {mios.length > 0 && (
        <ul className="divide-y">
          {mios.map((fila) => (
            <FilaAvance
              key={fila.objetivo_id}
              fila={fila}
              titulo={`${nombreTipoObjetivo(fila.tipo)} · ${vistaDe(fila.periodo)}`}
            />
          ))}
        </ul>
      )}
      {mios.length > 0 && delEquipo.length > 0 && (
        <h3 className="pt-2 text-sm font-medium">Equipo</h3>
      )}
      {delEquipo.length > 0 && <ResumenEquipo filas={delEquipo} />}
      {mios.some((fila) => fila.tipo.startsWith("ventas_")) && (
        <p className="text-xs text-muted-foreground">
          {NOTA_VENTAS_COMPARTIDAS}
        </p>
      )}
    </section>
  );
};
