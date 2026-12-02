import { useQueryClient } from "@tanstack/react-query";
import { Check, MessageCircle, RefreshCw } from "lucide-react";
import { useDataProvider, useNotify } from "ra-core";
import { useEffect, useMemo, useRef, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { plural } from "../domain/format";
import { useRefrescarEtiquetas } from "../etiquetas/useEtiquetas";
import { FiltroEtiqueta, SumarConsentimiento, TODAS } from "./Destinatarios";
import { useRitmo } from "./useRitmo";
import {
  armarParametros,
  CAMPOS_VARIABLE,
  campoSugerido,
  ETIQUETA_ACEPTA,
  MINUTOS_ENTRE_DIFUSIONES,
  motivoTopeDiario,
  nombrePorDefecto,
  problemaDeConexion,
  resumenExcluidos,
  TOPE_POR_DIFUSION,
  type CampoVariable,
  type ConfigVariable,
} from "./logica";
import { EstadoRitmo, RecordatorioConsentimiento } from "./RitmoEnvios";
import {
  useClientesConConsentimiento,
  useDifusionApi,
  useEtiquetasDeConsentimiento,
  usePlantillas,
  type PedidoDifusion,
  type PlantillaDifusion,
  type ResultadoEnvio,
  type Simulacion,
} from "./useDifusiones";

const PASOS = ["Plantilla", "Destinatarios", "Revisar y enviar"] as const;

const mensajeDe = (causa: unknown, porDefecto: string) =>
  causa instanceof Error && causa.message ? causa.message : porDefecto;

/** Indicador de pasos: se puede volver a los anteriores, no saltear los siguientes. */
const Pasos = ({
  actual,
  alElegir,
}: {
  actual: number;
  alElegir: (paso: number) => void;
}) => (
  <ol className="flex min-w-0 items-center gap-2 text-sm" aria-label="Pasos">
    {PASOS.map((nombre, i) => {
      const hecho = i < actual;
      const activo = i === actual;
      return (
        <li key={nombre} className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            disabled={!hecho}
            onClick={() => alElegir(i)}
            aria-current={activo ? "step" : undefined}
            className={cn(
              "flex min-h-10 items-center gap-2 rounded-md px-1 text-left",
              hecho && "cursor-pointer hover:text-foreground",
              !hecho && !activo && "text-muted-foreground",
              activo && "font-medium",
            )}
          >
            <span
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs",
                activo && "border-foreground bg-foreground text-background",
                hecho && "border-success text-success",
              )}
            >
              {hecho ? <Check className="size-3.5" /> : i + 1}
            </span>
            {/* En el celular solo se lee el nombre del paso actual: los tres no entran */}
            <span
              className={cn("truncate", !activo && "sr-only sm:not-sr-only")}
            >
              {nombre}
            </span>
          </button>
          {i < PASOS.length - 1 && (
            <span aria-hidden className="h-px w-4 shrink-0 bg-border" />
          )}
        </li>
      );
    })}
  </ol>
);

export const NuevaDifusionDialog = ({ onClose }: { onClose: () => void }) => {
  const notify = useNotify();
  const dataProvider = useDataProvider();
  const queryClient = useQueryClient();
  const refrescarEtiquetas = useRefrescarEtiquetas();
  const api = useDifusionApi();
  const {
    acepta,
    baja,
    isPending: cargandoEtiquetas,
  } = useEtiquetasDeConsentimiento();
  // Las plantillas no dependen de la etiqueta de consentimiento (que se crea en el paso 2)
  const plantillas = usePlantillas(true);

  const [paso, setPaso] = useState(0);
  const [nombre, setNombre] = useState(() => nombrePorDefecto(new Date()));
  const [plantillaId, setPlantillaId] = useState("");
  const [config, setConfig] = useState<Record<string, ConfigVariable>>({});
  const [filtroEtiqueta, setFiltroEtiqueta] = useState(TODAS);
  const [simulacion, setSimulacion] = useState<Simulacion | null>(null);
  // Exactamente lo que se revisó: es lo que se envía, aunque la lista de clientes cambie después
  const [pedidoRevisado, setPedidoRevisado] = useState<PedidoDifusion | null>(
    null,
  );
  const [errorRevision, setErrorRevision] = useState<string | null>(null);
  const [revisando, setRevisando] = useState(false);
  // Cuenta las veces que cambió lo elegido: una respuesta de una revisión vieja se descarta
  const revision = useRef(0);
  const [confirmado, setConfirmado] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [creando, setCreando] = useState(false);
  const [problema, setProblema] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoEnvio | null>(null);
  const ritmo = useRitmo();

  const plantilla: PlantillaDifusion | undefined = useMemo(
    () => plantillas.data?.find((p) => p.id === plantillaId),
    [plantillas.data, plantillaId],
  );

  // El grupo se filtra en el servidor: el total es el real aunque haya más de los que se traen
  const clientes = useClientesConConsentimiento(
    acepta,
    filtroEtiqueta === TODAS ? null : Number(filtroEtiqueta),
  );
  const destinatarios = useMemo(() => clientes.data ?? [], [clientes.data]);
  const totalDestinatarios = clientes.total ?? destinatarios.length;
  const demasiados = totalDestinatarios > TOPE_POR_DIFUSION;
  const idsKey = destinatarios.map((c) => c.id).join(",");

  const parametros = useMemo(
    () => (plantilla ? armarParametros(plantilla.variables, config) : null),
    [plantilla, config],
  );
  const errorMensaje = !nombre.trim()
    ? "Poné un nombre a la difusión"
    : !plantilla
      ? "Elegí una plantilla"
      : parametros && "error" in parametros
        ? parametros.error
        : null;

  const pedido = (): PedidoDifusion | null =>
    plantilla && parametros && "parametros" in parametros
      ? {
          nombre: nombre.trim(),
          plantilla_id: plantilla.id,
          cliente_ids: destinatarios.map((c) => c.id),
          parametros: parametros.parametros,
        }
      : null;

  // Cualquier cambio en lo elegido invalida la revisión anterior
  useEffect(() => {
    revision.current += 1;
    setSimulacion(null);
    setErrorRevision(null);
    setConfirmado(false);
    setPedidoRevisado(null);
    setRevisando(false);
  }, [plantillaId, config, filtroEtiqueta, nombre, idsKey]);

  const revisar = async () => {
    const listo = pedido();
    if (!listo) return;
    const mia = revision.current;
    setRevisando(true);
    setErrorRevision(null);
    try {
      const hecha = await api.simular(listo);
      // Si mientras tanto cambió algo, esta respuesta es de un pedido que ya no es el actual
      if (mia !== revision.current) return;
      setPedidoRevisado(listo);
      setSimulacion(hecha);
      // La revisión trae el ritmo actualizado y si el envío real fallaría ahora
      ritmo.actualizar(hecha.envio);
      if (hecha.bloqueo?.code === "too_soon") {
        ritmo.esperarHasta(hecha.bloqueo.disponible_en);
      }
    } catch (causa) {
      if (mia !== revision.current) return;
      const conexion = problemaDeConexion(causa);
      setErrorRevision(
        conexion
          ? `${conexion.titulo}. ${conexion.texto}`
          : mensajeDe(causa, "No se pudo revisar la difusión"),
      );
    } finally {
      if (mia === revision.current) setRevisando(false);
    }
  };

  // Al llegar al último paso se revisa sola: no hay un botón más que apretar
  useEffect(() => {
    if (paso === 2 && !simulacion && !errorRevision && !revisando) {
      void revisar();
    }
    // `revisar` cambia en cada render; solo importa el paso y el estado de la revisión
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paso, simulacion, errorRevision, revisando]);

  const crearEtiqueta = async () => {
    setCreando(true);
    try {
      await dataProvider.create("etiquetas", {
        data: { nombre: ETIQUETA_ACEPTA },
      });
      await refrescarEtiquetas();
      notify(`Etiqueta «${ETIQUETA_ACEPTA}» creada`, { type: "success" });
    } catch (causa) {
      notify(mensajeDe(causa, "No se pudo crear la etiqueta"), {
        type: "error",
      });
    } finally {
      setCreando(false);
    }
  };

  const enviar = async () => {
    const listo = pedidoRevisado;
    if (!listo || !simulacion) return;
    setEnviando(true);
    setProblema(null);
    try {
      const hecho = await api.enviar(listo);
      setResultado(hecho);
      void queryClient.invalidateQueries({ queryKey: ["difusiones"] });
      notify(
        `Difusión en marcha: ${plural(hecho.agregados, "mensaje", "mensajes")}`,
        { type: "success" },
      );
    } catch (causa) {
      const estado = (causa as { status?: number } | null)?.status;
      const cuerpo = (
        causa as { body?: { code?: string; disponible_en?: string } } | null
      )?.body;
      if (estado === 429) {
        // Otra persona del equipo pudo enviar justo antes, o se llegó al tope: no es un error, es esperar
        if (cuerpo?.code === "too_soon")
          ritmo.esperarHasta(cuerpo.disponible_en);
        else ritmo.refrescar();
        setProblema(
          `${mensajeDe(
            causa,
            `Para cuidar el número, se manda una difusión cada ${MINUTOS_ENTRE_DIFUSIONES} minutos.`,
          )}${
            cuerpo?.code === "too_soon"
              ? " No se perdió nada: dejá esta ventana abierta y enviala cuando llegue la hora."
              : ""
          }`,
        );
        return;
      }
      const conexion = problemaDeConexion(causa);
      if (conexion) {
        setProblema(`${conexion.titulo}. ${conexion.texto}`);
        return;
      }
      const dudoso = estado === undefined || estado >= 500;
      setProblema(
        `${mensajeDe(causa, "No se pudo enviar la difusión")}${
          dudoso
            ? " Antes de volver a intentar, mirá la lista de difusiones: puede que ya haya salido."
            : ""
        }`,
      );
    } finally {
      setEnviando(false);
    }
  };

  // Lo que frena el envío antes de intentarlo (el servidor lo vuelve a comprobar)
  const motivoNoEnviar = !simulacion
    ? null
    : !ritmo.puedeEnviar
      ? `Todavía no: la próxima difusión se puede enviar a las ${ritmo.hora} (faltan ${ritmo.faltan}).`
      : simulacion.a_enviar > ritmo.topePorEnvio
        ? `Se pueden mandar hasta ${ritmo.topePorEnvio} por difusión.`
        : simulacion.bloqueo?.code === "daily_limit"
          ? simulacion.bloqueo.message
          : motivoTopeDiario(simulacion.a_enviar, ritmo.restantesHoy);

  const puedeSeguir =
    paso === 0
      ? !errorMensaje
      : paso === 1
        ? acepta !== null && totalDestinatarios > 0 && !demasiados
        : false;

  // --- Resultado -------------------------------------------------------------
  if (resultado) {
    const omitidos = resumenExcluidos(resultado.excluidos);
    return (
      <Dialog open onOpenChange={(abierto) => !abierto && onClose()}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>La difusión está en marcha</DialogTitle>
            <DialogDescription>
              Kapso envía {plural(resultado.agregados, "mensaje", "mensajes")}{" "}
              espaciados, para cuidar la calidad del número.
            </DialogDescription>
          </DialogHeader>
          <Alert>
            <MessageCircle />
            <AlertTitle>Podés seguir el avance en la lista</AlertTitle>
            <AlertDescription>
              Se actualiza sola mientras se envía, y podés detenerla: lo que
              todavía no salió no se envía.
            </AlertDescription>
          </Alert>
          {omitidos.length > 0 && (
            <div className="text-sm">
              <p className="font-medium">No se le envió a:</p>
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                {omitidos.map((linea) => (
                  <li key={linea}>{linea}</li>
                ))}
              </ul>
            </div>
          )}
          {!!resultado.rechazados_por_kapso && (
            <p className="text-sm text-muted-foreground">
              Kapso rechazó{" "}
              {plural(
                resultado.rechazados_por_kapso,
                "destinatario",
                "destinatarios",
              )}
              .
            </p>
          )}
          <DialogFooter>
            <Button className="min-h-10" onClick={onClose}>
              Listo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(abierto) => !abierto && !enviando && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Nueva difusión</DialogTitle>
          <DialogDescription>
            Un mensaje de WhatsApp para muchos clientes. Solo le llega a quien
            aceptó recibirlo y nunca a quien pidió la baja.
          </DialogDescription>
        </DialogHeader>
        <Pasos actual={paso} alElegir={setPaso} />

        {/* ------------------------------------------------------------ 1 */}
        {paso === 0 && (
          <div className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="difusion-nombre">Nombre (solo para vos)</Label>
              <Input
                id="difusion-nombre"
                value={nombre}
                maxLength={80}
                onChange={(e) => setNombre(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="difusion-plantilla">Plantilla del mensaje</Label>
              {plantillas.isPending ? (
                <Skeleton className="h-10 w-full" />
              ) : problemaDeConexion(plantillas.error) ? (
                <EstadoConexion
                  problema={problemaDeConexion(plantillas.error)!}
                />
              ) : plantillas.isError ? (
                <Alert variant="destructive">
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                    {mensajeDe(
                      plantillas.error,
                      "No se pudieron leer las plantillas",
                    )}
                    <Button
                      className="min-h-10"
                      variant="outline"
                      onClick={() => void plantillas.refetch()}
                    >
                      <RefreshCw />
                      Reintentar
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : (
                <SelectorPlantilla
                  plantillas={plantillas.data ?? []}
                  valor={plantillaId}
                  alCambiar={(id) => {
                    setPlantillaId(id);
                    setConfig({});
                  }}
                />
              )}
              {plantilla?.cuerpo && plantilla.variables.length === 0 && (
                <VistaPreviaMensaje texto={plantilla.cuerpo} />
              )}
            </div>

            {plantilla && plantilla.variables.length > 0 && (
              <Variables
                plantilla={plantilla}
                config={config}
                alCambiar={setConfig}
              />
            )}
          </div>
        )}

        {/* ------------------------------------------------------------ 2 */}
        {paso === 1 &&
          (cargandoEtiquetas ? (
            <Skeleton className="h-40 w-full" />
          ) : acepta === null ? (
            <div className="space-y-4">
              <Alert>
                <AlertTitle>
                  Primero hay que marcar a quién se le puede escribir
                </AlertTitle>
                <AlertDescription>
                  <p>
                    WhatsApp solo permite mensajes masivos a personas que
                    aceptaron recibirlos. El CRM manda únicamente a los clientes
                    con la etiqueta «{ETIQUETA_ACEPTA}».
                  </p>
                  <p className="mt-2">
                    Creá la etiqueta y después marcá a tus clientes que dieron
                    su consentimiento.
                  </p>
                </AlertDescription>
              </Alert>
              <Button
                className="min-h-10"
                onClick={crearEtiqueta}
                disabled={creando}
              >
                Crear la etiqueta «{ETIQUETA_ACEPTA}»
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <p className="text-sm font-medium">¿A quiénes?</p>
                <p className="text-sm text-muted-foreground">
                  {clientes.isPending
                    ? "Buscando clientes…"
                    : `${plural(totalDestinatarios, "cliente activo", "clientes activos")} con la etiqueta «${ETIQUETA_ACEPTA}»${filtroEtiqueta === TODAS ? "" : " y la etiqueta elegida"}.`}
                </p>
                <FiltroEtiqueta
                  valor={filtroEtiqueta}
                  alCambiar={setFiltroEtiqueta}
                  excluir={[acepta, baja]}
                />
                {demasiados && (
                  <Alert variant="destructive">
                    <AlertDescription>
                      Se pueden mandar hasta {TOPE_POR_DIFUSION} por difusión.
                      Elegí una etiqueta para armar un grupo más chico y mandá
                      el resto en otra difusión.
                    </AlertDescription>
                  </Alert>
                )}
                {!clientes.isPending && totalDestinatarios === 0 && (
                  <Alert>
                    <AlertDescription>
                      Todavía no hay nadie a quien escribirle. Marcá abajo a los
                      clientes que aceptaron recibir mensajes.
                    </AlertDescription>
                  </Alert>
                )}
              </div>
              <RecordatorioConsentimiento />
              <SumarConsentimiento
                idAcepta={acepta}
                idBaja={baja}
                alTerminar={() => void clientes.refetch()}
              />
            </div>
          ))}

        {/* ------------------------------------------------------------ 3 */}
        {paso === 2 && (
          <div className="space-y-4">
            {revisando && <Skeleton className="h-32 w-full" />}
            {errorRevision && (
              <Alert variant="destructive">
                <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                  {errorRevision}
                  <Button
                    className="min-h-10"
                    variant="outline"
                    onClick={revisar}
                  >
                    <RefreshCw />
                    Reintentar
                  </Button>
                </AlertDescription>
              </Alert>
            )}
            {simulacion && (
              <div className="space-y-3 rounded-lg border p-4">
                <p className="text-base font-medium">
                  {simulacion.a_enviar === 0
                    ? "No hay nadie a quien enviarle con estas condiciones"
                    : `Se enviará a ${plural(simulacion.a_enviar, "persona", "personas")}`}
                </p>
                {plantilla && (
                  <p className="text-sm text-muted-foreground">
                    Plantilla «{plantilla.nombre}» · difusión «{nombre.trim()}»
                  </p>
                )}
                {resumenExcluidos(simulacion.excluidos).length > 0 && (
                  <div className="text-sm">
                    <p className="text-muted-foreground">Quedan afuera:</p>
                    <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                      {resumenExcluidos(simulacion.excluidos).map((linea) => (
                        <li key={linea}>{linea}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {!!simulacion.muestras?.length && (
                  <div className="space-y-1 text-sm">
                    <p className="text-muted-foreground">
                      Así le llega a la gente:
                    </p>
                    {simulacion.muestras.map((m) => (
                      <p
                        key={m.cliente_id}
                        className="rounded-md bg-muted/40 p-2"
                      >
                        {m.mensaje}
                      </p>
                    ))}
                  </div>
                )}
                {simulacion.a_enviar > 0 && (
                  <div className="flex items-start gap-2 border-t pt-3">
                    <Checkbox
                      id="difusion-confirmar"
                      checked={confirmado}
                      onCheckedChange={(v) => setConfirmado(v === true)}
                      className="mt-0.5"
                    />
                    <Label
                      htmlFor="difusion-confirmar"
                      className="text-sm font-normal"
                    >
                      Entiendo que los mensajes salen ahora y no se pueden
                      recuperar. Si hace falta, puedo detener lo que todavía no
                      se envió.
                    </Label>
                  </div>
                )}
              </div>
            )}
            {simulacion && simulacion.a_enviar > 0 && (
              <div className="space-y-2 rounded-lg border px-4 py-3 text-sm">
                <EstadoRitmo ritmo={ritmo} />
                {motivoNoEnviar && (
                  <p className="text-destructive">{motivoNoEnviar}</p>
                )}
              </div>
            )}
            {problema && (
              <Alert variant="destructive">
                <AlertDescription>{problema}</AlertDescription>
              </Alert>
            )}
          </div>
        )}

        {paso === 0 && errorMensaje && plantilla !== undefined && (
          <p className="text-sm text-destructive">{errorMensaje}</p>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            className="min-h-10"
            variant="ghost"
            onClick={() => (paso === 0 ? onClose() : setPaso(paso - 1))}
            disabled={enviando}
          >
            {paso === 0 ? "Cancelar" : "Atrás"}
          </Button>
          {paso < 2 ? (
            <Button
              className="min-h-10"
              onClick={() => setPaso(paso + 1)}
              disabled={!puedeSeguir}
            >
              Siguiente
            </Button>
          ) : (
            <Button
              className="min-h-10"
              onClick={enviar}
              disabled={
                !simulacion ||
                simulacion.a_enviar === 0 ||
                !confirmado ||
                enviando ||
                !!motivoNoEnviar
              }
              title={motivoNoEnviar ?? undefined}
            >
              {enviando
                ? "Enviando…"
                : simulacion && simulacion.a_enviar > 0
                  ? `Enviar a ${plural(simulacion.a_enviar, "persona", "personas")}`
                  : "Enviar"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/** Cómo se lee el mensaje: una burbuja simple, respetando los saltos de línea de la plantilla. */
const VistaPreviaMensaje = ({
  texto,
  nota,
}: {
  texto: string;
  nota?: string;
}) => (
  <div className="space-y-1">
    <p className="text-sm font-medium">Vista previa</p>
    <p className="rounded-lg rounded-tl-none border bg-muted/40 p-3 text-sm break-words whitespace-pre-wrap">
      {texto}
    </p>
    {nota && <p className="text-xs text-muted-foreground">{nota}</p>}
  </div>
);

/** Un problema de la conexión que no se arregla reintentando: qué pasa y qué hacer. */
export const EstadoConexion = ({
  problema,
}: {
  problema: { titulo: string; texto: string };
}) => (
  <Alert>
    <AlertTitle>{problema.titulo}</AlertTitle>
    <AlertDescription>{problema.texto}</AlertDescription>
  </Alert>
);

const SelectorPlantilla = ({
  plantillas,
  valor,
  alCambiar,
}: {
  plantillas: PlantillaDifusion[];
  valor: string;
  alCambiar: (id: string) => void;
}) => {
  const compatibles = plantillas.filter((p) => p.compatible);
  const otras = plantillas.filter((p) => !p.compatible);
  return (
    <>
      <Select value={valor} onValueChange={alCambiar}>
        <SelectTrigger id="difusion-plantilla" className="w-full">
          <SelectValue placeholder="Elegí una plantilla aprobada" />
        </SelectTrigger>
        <SelectContent>
          {compatibles.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.nombre}
            </SelectItem>
          ))}
          {otras.map((p) => (
            <SelectItem key={p.id} value={p.id} disabled>
              {p.nombre} — {p.motivo_incompatible ?? "no se puede usar acá"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!compatibles.length && (
        <EstadoConexion
          problema={{
            titulo: "No hay plantillas aprobadas",
            texto:
              "Para mandar difusiones hace falta una plantilla aprobada por Meta. Se crean en Kapso y Meta las revisa en hasta 24 horas.",
          }}
        />
      )}
    </>
  );
};

const Variables = ({
  plantilla,
  config,
  alCambiar,
}: {
  plantilla: PlantillaDifusion;
  config: Record<string, ConfigVariable>;
  alCambiar: (siguiente: Record<string, ConfigVariable>) => void;
}) => {
  const ejemplo: Record<string, string> = {};
  for (const variable of plantilla.variables) {
    const c = config[variable] ?? campoSugerido(variable);
    ejemplo[variable] = c.campo === "texto" ? c.texto : `[${variable}]`;
  }
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">Completar el mensaje</p>
      {plantilla.variables.map((variable) => {
        const c = config[variable] ?? campoSugerido(variable);
        return (
          <div
            key={variable}
            className="grid gap-2 sm:grid-cols-[10rem_1fr] sm:items-center"
          >
            <span className="font-mono text-xs">{`{{${variable}}}`}</span>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Select
                value={c.campo}
                onValueChange={(campo) =>
                  alCambiar({
                    ...config,
                    [variable]: { ...c, campo: campo as CampoVariable },
                  })
                }
              >
                <SelectTrigger
                  className="w-full sm:w-60"
                  aria-label={`De dónde sale ${variable}`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CAMPOS_VARIABLE.map((campo) => (
                    <SelectItem key={campo.valor} value={campo.valor}>
                      {campo.etiqueta}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {c.campo === "texto" && (
                <Input
                  value={c.texto}
                  maxLength={200}
                  placeholder="Texto"
                  aria-label={`Texto de ${variable}`}
                  onChange={(e) =>
                    alCambiar({
                      ...config,
                      [variable]: { ...c, texto: e.target.value },
                    })
                  }
                />
              )}
            </div>
          </div>
        );
      })}
      {plantilla.cuerpo && (
        <VistaPreviaMensaje
          texto={plantilla.cuerpo.replace(
            /\{\{\s*([\w-]+)\s*\}\}/g,
            (todo, v: string) => ejemplo[v] || todo,
          )}
          nota="Los datos entre corchetes salen de cada cliente."
        />
      )}
    </div>
  );
};
