import { useQueryClient } from "@tanstack/react-query";
import { MessageCircle, OctagonX, Plus, RefreshCw } from "lucide-react";
import { useGetList, useNotify } from "ra-core";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import { formatFechaHora, plural } from "../domain/format";
import { Pill } from "../shared/badges";
import { CrmList, type ColumnaLista } from "../shared/CrmList";
import {
  ESTADOS_DIFUSION,
  estaEnCurso,
  limpiarError,
  puedeDetener,
  resumenMetricas,
  textoMotivoCorte,
} from "./logica";
import { NuevaDifusionDialog } from "./NuevaDifusionDialog";
import { PanelRitmo } from "./RitmoEnvios";
import { useDifusionApi, type Difusion } from "./useDifusiones";

/** Cada cuánto se consulta a Kapso cómo va una difusión que se está enviando. */
const CADA_CUANTO_MS = 20_000;

const mensajeDe = (causa: unknown, porDefecto: string) =>
  causa instanceof Error && causa.message ? causa.message : porDefecto;

/** Mientras haya difusiones enviándose, trae sus números sola (sin apretar «Actualizar»). */
const useSeguimientoAutomatico = () => {
  const api = useDifusionApi();
  const queryClient = useQueryClient();
  const { data } = useGetList<Difusion>("difusiones", {
    pagination: { page: 1, perPage: 20 },
    sort: { field: "creada_en", order: "DESC" },
    filter: { estado: "enviando" },
  });
  const ids = (data ?? []).map((d) => d.id);
  const claves = ids.join(",");
  const consultando = useRef(false);

  useEffect(() => {
    if (!claves) return;
    const consultar = async () => {
      // Con la pestaña oculta no se le pregunta a Kapso: se retoma al volver
      if (consultando.current || document.visibilityState === "hidden") return;
      consultando.current = true;
      try {
        await Promise.allSettled(
          claves.split(",").map((id) => api.estado(Number(id))),
        );
        await queryClient.invalidateQueries({ queryKey: ["difusiones"] });
      } finally {
        consultando.current = false;
      }
    };
    void consultar();
    const reloj = setInterval(() => void consultar(), CADA_CUANTO_MS);
    const alVolver = () => void consultar();
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      clearInterval(reloj);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, [claves, api, queryClient]);
};

/** Actualizar y detener una difusión (en la tabla y en la tarjeta móvil). */
const AccionesDifusion = ({ difusion }: { difusion: Difusion }) => {
  const api = useDifusionApi();
  const notify = useNotify();
  const queryClient = useQueryClient();
  const [ocupada, setOcupada] = useState(false);
  const [confirmando, setConfirmando] = useState(false);

  const recargar = () =>
    queryClient.invalidateQueries({ queryKey: ["difusiones"] });

  const actualizar = async () => {
    setOcupada(true);
    try {
      await api.estado(difusion.id);
      await recargar();
    } catch (causa) {
      notify(mensajeDe(causa, "No se pudo consultar el estado"), {
        type: "error",
      });
    } finally {
      setOcupada(false);
    }
  };

  const detener = async () => {
    setOcupada(true);
    try {
      await api.detener(difusion.id);
      notify("Difusión detenida: lo que faltaba enviar no se envía", {
        type: "success",
      });
      setConfirmando(false);
      await recargar();
    } catch (causa) {
      notify(mensajeDe(causa, "No se pudo detener la difusión"), {
        type: "error",
      });
    } finally {
      setOcupada(false);
    }
  };

  if (!estaEnCurso(difusion.estado)) return null;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button
        className="min-h-10"
        variant="outline"
        onClick={actualizar}
        disabled={ocupada}
      >
        <RefreshCw />
        Actualizar
      </Button>
      {puedeDetener(difusion.estado) &&
        (confirmando ? (
          <>
            <Button
              className="min-h-10"
              variant="destructive"
              onClick={detener}
              disabled={ocupada}
            >
              <OctagonX />
              Sí, detener
            </Button>
            <Button
              className="min-h-10"
              variant="ghost"
              onClick={() => setConfirmando(false)}
              disabled={ocupada}
            >
              No
            </Button>
          </>
        ) : (
          <Button
            className="min-h-10"
            variant="outline"
            onClick={() => setConfirmando(true)}
            disabled={ocupada}
          >
            <OctagonX />
            Detener
          </Button>
        ))}
    </span>
  );
};

const columnas: ColumnaLista<Difusion>[] = [
  {
    id: "nombre",
    encabezado: "Difusión",
    orden: "creada_en",
    enlace: false,
    celda: (d) => (
      <span className="block">
        {d.nombre}
        <span className="block text-xs font-normal text-muted-foreground">
          {formatFechaHora(d.creada_en)}
          {d.plantilla_nombre ? ` · ${d.plantilla_nombre}` : ""}
        </span>
      </span>
    ),
  },
  {
    id: "estado",
    encabezado: "Estado",
    orden: "estado",
    etiquetaTarjeta: "Estado",
    celda: (d) => {
      const estado = ESTADOS_DIFUSION[d.estado] ?? ESTADOS_DIFUSION.borrador;
      return <Pill tono={estado.tono}>{estado.etiqueta}</Pill>;
    },
  },
  {
    id: "mensajes",
    encabezado: "Mensajes",
    alinear: "derecha",
    etiquetaTarjeta: "Mensajes",
    celda: (d) =>
      d.total_agregados === null
        ? plural(d.total_pedidos, "cliente", "clientes")
        : plural(d.total_agregados, "mensaje", "mensajes"),
  },
  {
    id: "resultado",
    encabezado: "Resultado",
    etiquetaTarjeta: "Resultado",
    celda: (d) => {
      const metricas = resumenMetricas(d.metricas);
      const corte = d.metricas?.motivo_corte;
      if (!metricas && !corte && !d.error) {
        return <span className="text-muted-foreground">—</span>;
      }
      return (
        <span className="block">
          {metricas}
          {corte && (
            <span className="block text-warning-foreground">
              {textoMotivoCorte(corte)}
            </span>
          )}
          {d.error && (
            <span className="block text-destructive">
              {limpiarError(d.error)}
            </span>
          )}
        </span>
      );
    },
  },
  {
    id: "acciones",
    encabezado: "",
    etiquetaTarjeta: "",
    alinear: "derecha",
    celda: (d) => <AccionesDifusion difusion={d} />,
  },
];

/** Cómo funciona, para quien nunca hizo una difusión. */
const PasosIniciales = () => (
  <div className="mb-4 rounded-xl border bg-card p-5">
    <p className="flex items-center gap-2 font-medium">
      <MessageCircle className="size-4" aria-hidden />
      Enviá un mensaje de WhatsApp a muchos clientes a la vez
    </p>
    <ol className="mt-3 grid gap-3 text-sm text-muted-foreground sm:grid-cols-3">
      <li>
        <span className="font-medium text-foreground">
          1. Elegí el mensaje.
        </span>{" "}
        Usá una plantilla aprobada por WhatsApp y completá sus datos.
      </li>
      <li>
        <span className="font-medium text-foreground">2. Elegí a quiénes.</span>{" "}
        Solo reciben quienes aceptaron; quien pidió la baja nunca.
      </li>
      <li>
        <span className="font-medium text-foreground">3. Revisá y enviá.</span>{" "}
        Ves a cuántos llega y cómo se lee antes de mandar. Podés detenerlo.
      </li>
    </ol>
  </div>
);

/** Difusiones por WhatsApp: historial y alta de una nueva (administradores y a quien se las cedan). */
export const DifusionesPage = () => {
  const [nueva, setNueva] = useState(false);
  useSeguimientoAutomatico();
  const { total } = useGetList<Difusion>("difusiones", {
    pagination: { page: 1, perPage: 1 },
    sort: { field: "creada_en", order: "DESC" },
  });

  return (
    <>
      <CrmList<Difusion>
        resource="difusiones"
        titulo="Difusiones"
        sort={{ field: "creada_en", order: "DESC" }}
        encabezado={
          <>
            {total === 0 && <PasosIniciales />}
            <PanelRitmo />
          </>
        }
        acciones={
          <Button className="min-h-10" onClick={() => setNueva(true)}>
            <Plus />
            Nueva difusión
          </Button>
        }
        columnas={columnas}
        tituloFila={(d) => d.nombre}
        accionesTarjeta={(d) => <AccionesDifusion difusion={d} />}
        vacio="Todavía no enviaste ninguna difusión. Empezá con “Nueva difusión”."
        detalleDelError
      />
      {nueva && <NuevaDifusionDialog onClose={() => setNueva(false)} />}
    </>
  );
};
