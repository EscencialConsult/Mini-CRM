import { Plus } from "lucide-react";
import { useStore } from "ra-core";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { formatFecha } from "../domain/format";
import {
  nombrePeriodoObjetivo,
  nombreTipoObjetivo,
  textoDias,
  type Objetivo,
} from "../domain/objetivos";
import { hoyArgentina } from "../domain/ultimaCompra";
import { useEsAdministrador } from "../providers/authProvider";
import { Pill } from "../shared/badges";
import { CrmList, type ColumnaLista } from "../shared/CrmList";
import { useCloseRecord, useRecordRoute } from "../shared/useRecordRoute";
import { useUsuarios } from "../shared/useUsuarios";
import { valorObjetivo } from "./formatoObjetivos";
import { HistorialPuntaje } from "./HistorialPuntaje";
import { MaquetaPuntaje } from "./MaquetaPuntaje";
import { ObjetivoFormDialog } from "./ObjetivoFormDialog";
import { ResultadosPuntaje } from "./ResultadosPuntaje";

const NombreVendedor = ({ id }: { id: string }) => {
  const { opcionesTodas } = useUsuarios();
  return <>{opcionesTodas.find((opcion) => opcion.id === id)?.name ?? "—"}</>;
};

const vigencia = (objetivo: Objetivo): string =>
  objetivo.vigente_hasta
    ? `Del ${formatFecha(objetivo.vigente_desde)} al ${formatFecha(objetivo.vigente_hasta)}`
    : `Desde el ${formatFecha(objetivo.vigente_desde)}`;

const cadaCuanto = (objetivo: Objetivo): string => {
  const nombre = nombrePeriodoObjetivo(objetivo.periodo);
  return objetivo.periodo === "diario" && objetivo.dias
    ? `${nombre} · ${textoDias(objetivo.dias).toLowerCase()}`
    : nombre;
};

const EstadoObjetivo = ({ objetivo }: { objetivo: Objetivo }) => {
  const hoy = hoyArgentina();
  if (!objetivo.activo) return <Pill>Anulado</Pill>;
  if (objetivo.vigente_hasta && objetivo.vigente_hasta < hoy) {
    return <Pill>Terminado</Pill>;
  }
  if (objetivo.vigente_desde > hoy) return <Pill tono="info">Programado</Pill>;
  return <Pill tono="exito">Vigente</Pill>;
};

/** Columnas que aparecen en la vista de "Metas" (lista de objetivos). */
const columnasMetas = (esAdmin: boolean): ColumnaLista<Objetivo>[] => [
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
    celda: (objetivo) => (
      <span className="whitespace-normal">{cadaCuanto(objetivo)}</span>
    ),
  },
  {
    id: "peso",
    encabezado: "Peso",
    alinear: "derecha",
    etiquetaTarjeta: "Peso",
    celda: (objetivo) => objetivo.peso ?? 1,
  },
  {
    id: "vigente_desde",
    encabezado: "Vigencia",
    orden: "vigente_desde",
    etiquetaTarjeta: "Vigencia",
    celda: (objetivo) => (
      <span className="whitespace-normal">{vigencia(objetivo)}</span>
    ),
  },
  {
    id: "activo",
    encabezado: "Estado",
    orden: "activo",
    etiquetaTarjeta: "Estado",
    celda: (objetivo) => <EstadoObjetivo objetivo={objetivo} />,
  },
];

type Pestana = "resultados" | "maqueta" | "historial" | "metas";

const PESTANAS: readonly { id: Pestana; etiqueta: string }[] = [
  { id: "resultados", etiqueta: "Resultados" },
  { id: "maqueta", etiqueta: "Maqueta" },
  { id: "historial", etiqueta: "Historial" },
  { id: "metas", etiqueta: "Metas" },
];

/**
 * Objetivos por vendedor en cuatro pestañas: resultados del período (lista o maqueta),
 * historial y metas cargadas. El administrador ve al equipo y carga o cambia metas
 * (panel lateral); el vendedor ve solo lo suyo.
 *
 * Guía de uso:
 * - "Resultados": ver el puntaje numérico y estadísticas del período.
 * - "Maqueta": ver una representación 3D tipo videojuego del avance (cada piso = 10 pts).
 * - "Historial": ver las mediciones anteriores y evolución.
 * - "Metas": listado completo para administrar (cargar/editar metas).
 */
export const ObjetivosPage = () => {
  const ruta = useRecordRoute("objetivos");
  const cerrar = useCloseRecord("objetivos");
  const esAdmin = useEsAdministrador();
  const [elegida, setElegida] = useStore<Pestana>(
    "objetivos.pestana",
    "resultados",
  );
  // El alta y la edición se abren sobre las metas
  const pestana = ruta.mode === "list" ? elegida : "metas";

  return (
    <section className="space-y-4 py-2">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          {esAdmin ? "Objetivos" : "Mis objetivos"}
        </h1>
        {esAdmin && (
          <Button asChild className="min-h-10">
            <Link to="/objetivos/create">
              <Plus />
              Nuevo objetivo
            </Link>
          </Button>
        )}
      </header>

      <Tabs
        value={pestana}
        onValueChange={(valor) => setElegida(valor as Pestana)}
        className="gap-4"
      >
        <TabsList className="h-11 w-full sm:w-fit">
          {PESTANAS.map((opcion) => (
            <TabsTrigger
              key={opcion.id}
              value={opcion.id}
              className="px-2 sm:px-4"
            >
              {opcion.etiqueta}
            </TabsTrigger>
          ))}
        </TabsList>

        {/* Pestaña: Resultados - puntaje numérico y estadísticas */}
        <TabsContent value="resultados">
          <ResultadosPuntaje esAdmin={esAdmin} />
        </TabsContent>

        {/* Pestaña: Maqueta - representación 3D tipo videojuego */}
        {/* Muestra edificios isométricos: cada piso son 10 puntos. */}
        <TabsContent value="maqueta">
          <MaquetaPuntaje esAdmin={esAdmin} />
        </TabsContent>

        {/* Pestaña: Historial - mediciones anteriores y evolución */}
        <TabsContent value="historial">
          <HistorialPuntaje />
        </TabsContent>

        {/* Pestaña: Metas - listado para administrar cargas y ediciones */}
        <TabsContent value="metas">
          <CrmList<Objetivo>
            resource="objetivos"
            sort={{ field: "creado_en", order: "DESC" }}
            columnas={columnasMetas(esAdmin)}
            tituloFila={(objetivo) =>
              `${nombreTipoObjetivo(objetivo.tipo)} · ${nombrePeriodoObjetivo(objetivo.periodo).toLowerCase()}`
            }
            hrefDe={
              esAdmin ? (objetivo) => `/objetivos/${objetivo.id}` : undefined
            }
            vacio={
              esAdmin
                ? "Todavía no hay objetivos. Cargá el primero con «Nuevo objetivo»."
                : "Todavía no tenés objetivos asignados."
            }
          />
        </TabsContent>
      </Tabs>

      {esAdmin && ruta.mode === "create" && (
        <ObjetivoFormDialog onClose={cerrar} />
      )}
      {esAdmin && ruta.mode === "edit" && (
        <ObjetivoFormDialog key={ruta.id} id={ruta.id} onClose={cerrar} />
      )}
    </section>
  );
};