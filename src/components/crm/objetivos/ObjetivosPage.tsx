import { Plus } from "lucide-react";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";

import { formatFecha } from "../domain/format";
import {
  nombrePeriodoObjetivo,
  nombreTipoObjetivo,
  type Objetivo,
} from "../domain/objetivos";
import { useEsAdministrador } from "../providers/authProvider";
import { Pill } from "../shared/badges";
import { CrmList, type ColumnaLista } from "../shared/CrmList";
import { useCloseRecord, useRecordRoute } from "../shared/useRecordRoute";
import { useUsuarios } from "../shared/useUsuarios";
import { AvanceObjetivos } from "./AvanceObjetivos";
import { valorObjetivo } from "./formatoObjetivos";
import { ObjetivoFormDialog } from "./ObjetivoFormDialog";

const NombreVendedor = ({ id }: { id: string }) => {
  const { opcionesTodas } = useUsuarios();
  return <>{opcionesTodas.find((opcion) => opcion.id === id)?.name ?? "—"}</>;
};

const vigencia = (objetivo: Objetivo): string =>
  objetivo.vigente_hasta
    ? `Del ${formatFecha(objetivo.vigente_desde)} al ${formatFecha(objetivo.vigente_hasta)}`
    : `Desde el ${formatFecha(objetivo.vigente_desde)}`;

const columnas = (esAdmin: boolean): ColumnaLista<Objetivo>[] => [
  ...(esAdmin
    ? [
        {
          id: "usuario_id",
          encabezado: "Vendedor",
          etiquetaTarjeta: "Vendedor",
          celda: (objetivo: Objetivo) => (
            <NombreVendedor id={objetivo.usuario_id} />
          ),
        },
      ]
    : []),
  {
    id: "tipo",
    encabezado: "Qué se mide",
    orden: "tipo",
    celda: (objetivo) => nombreTipoObjetivo(objetivo.tipo),
  },
  {
    id: "meta",
    encabezado: "Meta",
    orden: "meta",
    alinear: "derecha",
    etiquetaTarjeta: "Meta",
    celda: (objetivo) => valorObjetivo(objetivo.tipo, objetivo.meta),
  },
  {
    id: "periodo",
    encabezado: "Cada cuánto",
    orden: "periodo",
    etiquetaTarjeta: "Cada cuánto",
    celda: (objetivo) => nombrePeriodoObjetivo(objetivo.periodo),
  },
  {
    id: "vigente_desde",
    encabezado: "Vigencia",
    orden: "vigente_desde",
    etiquetaTarjeta: "Vigencia",
    celda: vigencia,
  },
  {
    id: "activo",
    encabezado: "Estado",
    orden: "activo",
    etiquetaTarjeta: "Estado",
    celda: (objetivo) =>
      objetivo.activo ? (
        <Pill tono="exito">Activo</Pill>
      ) : (
        <Pill>Inactivo</Pill>
      ),
  },
];

/**
 * Objetivos por vendedor: arriba el avance del período; abajo las metas cargadas. El administrador
 * carga y edita (panel lateral); el vendedor ve solo lo suyo.
 */
export const ObjetivosPage = () => {
  const ruta = useRecordRoute("objetivos");
  const cerrar = useCloseRecord("objetivos");
  const esAdmin = useEsAdministrador();

  return (
    <>
      <CrmList<Objetivo>
        resource="objetivos"
        titulo={esAdmin ? "Objetivos" : "Mis objetivos"}
        sort={{ field: "creado_en", order: "DESC" }}
        acciones={
          esAdmin && (
            <Button asChild className="min-h-10">
              <Link to="/objetivos/create">
                <Plus />
                Nuevo objetivo
              </Link>
            </Button>
          )
        }
        encabezado={
          <>
            <AvanceObjetivos esAdmin={esAdmin} />
            <h2 className="font-subtitulo pt-4 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Metas cargadas
            </h2>
          </>
        }
        columnas={columnas(esAdmin)}
        tituloFila={(objetivo) =>
          `${nombreTipoObjetivo(objetivo.tipo)} · ${nombrePeriodoObjetivo(objetivo.periodo).toLowerCase()}`
        }
        hrefDe={esAdmin ? (objetivo) => `/objetivos/${objetivo.id}` : undefined}
        vacio={
          esAdmin
            ? "Todavía no hay objetivos. Cargá el primero con «Nuevo objetivo»."
            : "Todavía no tenés objetivos asignados."
        }
      />
      {esAdmin && ruta.mode === "create" && (
        <ObjetivoFormDialog onClose={cerrar} />
      )}
      {esAdmin && ruta.mode === "edit" && (
        <ObjetivoFormDialog key={ruta.id} id={ruta.id} onClose={cerrar} />
      )}
    </>
  );
};
