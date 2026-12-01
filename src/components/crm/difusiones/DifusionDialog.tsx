import { MessageCircle, OctagonX, RefreshCw } from "lucide-react";
import { useDataProvider, useGetList, useNotify } from "ra-core";
import { useEffect, useMemo, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

import { formatFechaHora, plural } from "../domain/format";
import { useEtiquetas, useRefrescarEtiquetas } from "../etiquetas/useEtiquetas";
import { Pill } from "../shared/badges";
import {
  armarParametros,
  CAMPOS_VARIABLE,
  campoSugerido,
  ESTADOS_DIFUSION,
  ETIQUETA_ACEPTA,
  estaEnCurso,
  etiquetasConConsentimiento,
  nombrePorDefecto,
  puedeDetener,
  resumenExcluidos,
  resumenMetricas,
  type CampoVariable,
  type ConfigVariable,
} from "./logica";
import {
  MAXIMO_POR_ENVIO,
  useClientesConConsentimiento,
  useDifusionApi,
  useEtiquetasDeConsentimiento,
  useHistorial,
  usePlantillas,
  type Difusion,
  type PedidoDifusion,
  type PlantillaDifusion,
  type ResultadoEnvio,
  type Simulacion,
} from "./useDifusiones";

const TODAS = "__todas__";

const mensajeDe = (causa: unknown, porDefecto: string) =>
  causa instanceof Error && causa.message ? causa.message : porDefecto;

// ---------------------------------------------------------------------------
// Pestaña «Nueva difusión»
// ---------------------------------------------------------------------------

const NuevaDifusion = ({ alEnviar }: { alEnviar: () => void }) => {
  const notify = useNotify();
  const dataProvider = useDataProvider();
  const refrescarEtiquetas = useRefrescarEtiquetas();
  const api = useDifusionApi();
  const {
    acepta,
    baja,
    isPending: cargandoEtiquetas,
  } = useEtiquetasDeConsentimiento();

  const plantillas = usePlantillas(acepta !== null);
  const clientes = useClientesConConsentimiento(acepta);

  const [nombre, setNombre] = useState(() => nombrePorDefecto(new Date()));
  const [plantillaId, setPlantillaId] = useState("");
  const [config, setConfig] = useState<Record<string, ConfigVariable>>({});
  const [filtroEtiqueta, setFiltroEtiqueta] = useState(TODAS);
  const [simulacion, setSimulacion] = useState<Simulacion | null>(null);
  const [confirmado, setConfirmado] = useState(false);
  const [trabajando, setTrabajando] = useState<
    "simulando" | "enviando" | "creando" | null
  >(null);
  const [problema, setProblema] = useState<string | null>(null);
  const [resultado, setResultado] = useState<ResultadoEnvio | null>(null);

  const plantilla: PlantillaDifusion | undefined = useMemo(
    () => plantillas.data?.find((p) => p.id === plantillaId),
    [plantillas.data, plantillaId],
  );

  const destinatarios = useMemo(() => {
    const todos = clientes.data ?? [];
    if (filtroEtiqueta === TODAS) return todos;
    const id = Number(filtroEtiqueta);
    return todos.filter((c) => c.etiquetas.includes(id));
  }, [clientes.data, filtroEtiqueta]);

  const demasiados = destinatarios.length > MAXIMO_POR_ENVIO;

  // Cualquier cambio en el pedido invalida la revisión anterior
  useEffect(() => {
    setSimulacion(null);
    setConfirmado(false);
    setProblema(null);
  }, [plantillaId, config, filtroEtiqueta, nombre]);

  const crearEtiqueta = async () => {
    setTrabajando("creando");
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
      setTrabajando(null);
    }
  };

  const pedido = (): PedidoDifusion | string => {
    if (!nombre.trim()) return "Poné un nombre a la difusión";
    if (!plantilla) return "Elegí una plantilla";
    if (!destinatarios.length) return "No hay clientes para enviar";
    const armado = armarParametros(plantilla.variables, config);
    if ("error" in armado) return armado.error;
    return {
      nombre: nombre.trim(),
      plantilla_id: plantilla.id,
      cliente_ids: destinatarios.map((c) => c.id),
      parametros: armado.parametros,
    };
  };

  const revisar = async () => {
    const listo = pedido();
    if (typeof listo === "string") {
      setProblema(listo);
      return;
    }
    setTrabajando("simulando");
    setProblema(null);
    try {
      setSimulacion(await api.simular(listo));
    } catch (causa) {
      setProblema(mensajeDe(causa, "No se pudo revisar la difusión"));
    } finally {
      setTrabajando(null);
    }
  };

  const enviar = async () => {
    const listo = pedido();
    if (typeof listo === "string" || !simulacion) return;
    setTrabajando("enviando");
    setProblema(null);
    try {
      const hecho = await api.enviar(listo);
      setResultado(hecho);
      notify(
        `Difusión en marcha: ${plural(hecho.agregados, "mensaje", "mensajes")}`,
        { type: "success" },
      );
    } catch (causa) {
      setProblema(mensajeDe(causa, "No se pudo enviar la difusión"));
    } finally {
      setTrabajando(null);
    }
  };

  // --- Resultado -------------------------------------------------------------
  if (resultado) {
    const omitidos = resumenExcluidos(resultado.excluidos);
    return (
      <div className="space-y-4">
        <Alert>
          <MessageCircle />
          <AlertTitle>La difusión está en marcha</AlertTitle>
          <AlertDescription>
            Kapso envía {plural(resultado.agregados, "mensaje", "mensajes")}{" "}
            espaciados, para cuidar la calidad del número. Podés seguir el
            avance en «Historial» y detenerla mientras se envía.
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
            : revisá el historial para ver cómo quedó.
          </p>
        )}
        <Button onClick={alEnviar}>Ver el historial</Button>
      </div>
    );
  }

  // --- Sin la etiqueta de consentimiento -------------------------------------
  if (cargandoEtiquetas) return <Skeleton className="h-40 w-full" />;
  if (acepta === null) {
    return (
      <div className="space-y-4">
        <Alert>
          <AlertTitle>
            Primero hay que marcar a quién se le puede escribir
          </AlertTitle>
          <AlertDescription>
            <p>
              WhatsApp solo permite mensajes masivos a personas que aceptaron
              recibirlos. El CRM manda únicamente a los clientes con la etiqueta
              «{ETIQUETA_ACEPTA}».
            </p>
            <p className="mt-2">
              Creá la etiqueta y después ponésela a cada cliente que dio su
              consentimiento (desde su ficha o al cargarlos).
            </p>
          </AlertDescription>
        </Alert>
        <Button onClick={crearEtiqueta} disabled={trabajando === "creando"}>
          Crear la etiqueta «{ETIQUETA_ACEPTA}»
        </Button>
      </div>
    );
  }

  // --- Formulario ------------------------------------------------------------
  const compatibles = (plantillas.data ?? []).filter((p) => p.compatible);
  const otras = (plantillas.data ?? []).filter((p) => !p.compatible);
  const ejemplo: Record<string, string> = {};
  for (const variable of plantilla?.variables ?? []) {
    const c = config[variable] ?? campoSugerido(variable);
    ejemplo[variable] = c.campo === "texto" ? c.texto : `[${variable}]`;
  }

  return (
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
        ) : plantillas.isError ? (
          <Alert variant="destructive">
            <AlertDescription className="flex items-center justify-between gap-3">
              {mensajeDe(
                plantillas.error,
                "No se pudieron leer las plantillas",
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => void plantillas.refetch()}
              >
                <RefreshCw />
                Reintentar
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <Select value={plantillaId} onValueChange={setPlantillaId}>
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
        )}
        {plantillas.data && !compatibles.length && (
          <p className="text-sm text-muted-foreground">
            Todavía no hay plantillas aprobadas por Meta para este número. Se
            crean en Kapso y Meta las revisa en hasta 24 horas.
          </p>
        )}
        {plantilla?.cuerpo && (
          <Textarea
            readOnly
            rows={4}
            aria-label="Texto de la plantilla"
            value={plantilla.cuerpo}
            className="resize-none bg-muted/40 text-sm"
          />
        )}
      </div>

      {plantilla && plantilla.variables.length > 0 && (
        <div className="space-y-3">
          <p className="text-sm font-medium">Completar el mensaje</p>
          {plantilla.variables.map((variable) => {
            const c = config[variable] ?? campoSugerido(variable);
            return (
              <div
                key={variable}
                className="grid gap-2 sm:grid-cols-[10rem_1fr] sm:items-center"
              >
                <Label className="font-mono text-xs">{`{{${variable}}}`}</Label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Select
                    value={c.campo}
                    onValueChange={(campo) =>
                      setConfig((previo) => ({
                        ...previo,
                        [variable]: { ...c, campo: campo as CampoVariable },
                      }))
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
                        setConfig((previo) => ({
                          ...previo,
                          [variable]: { ...c, texto: e.target.value },
                        }))
                      }
                    />
                  )}
                </div>
              </div>
            );
          })}
          {plantilla.cuerpo && (
            <p className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">
              {plantilla.cuerpo.replace(
                /\{\{\s*([\w-]+)\s*\}\}/g,
                (todo, v: string) => ejemplo[v] || todo,
              )}
            </p>
          )}
        </div>
      )}

      <div className="space-y-2">
        <p className="text-sm font-medium">¿A quiénes?</p>
        <p className="text-sm text-muted-foreground">
          {clientes.isPending
            ? "Buscando clientes…"
            : `${plural(destinatarios.length, "cliente activo", "clientes activos")} con la etiqueta «${ETIQUETA_ACEPTA}»${filtroEtiqueta === TODAS ? "" : " y la etiqueta elegida"}.`}
        </p>
        <FiltroEtiqueta
          valor={filtroEtiqueta}
          alCambiar={setFiltroEtiqueta}
          excluir={[acepta, baja]}
        />
        {demasiados && (
          <Alert variant="destructive">
            <AlertDescription>
              Hay más de {MAXIMO_POR_ENVIO} clientes. Por seguridad se envía de
              a {MAXIMO_POR_ENVIO} como máximo: elegí otra etiqueta para
              dividirlos en grupos.
            </AlertDescription>
          </Alert>
        )}
      </div>

      <SumarConsentimiento
        idAcepta={acepta}
        idBaja={baja}
        alTerminar={() => void clientes.refetch()}
      />

      {problema && (
        <Alert variant="destructive">
          <AlertDescription>{problema}</AlertDescription>
        </Alert>
      )}

      {simulacion && (
        <div className="space-y-3 rounded-lg border p-4">
          <p className="font-medium">
            {simulacion.a_enviar === 0
              ? "No hay nadie a quien enviarle con estas condiciones"
              : `Se enviará a ${plural(simulacion.a_enviar, "persona", "personas")}`}
          </p>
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
              <p className="text-muted-foreground">Así le llega a la gente:</p>
              {simulacion.muestras.map((m) => (
                <p key={m.cliente_id} className="rounded-md bg-muted/40 p-2">
                  {m.mensaje}
                </p>
              ))}
            </div>
          )}
          {simulacion.a_enviar > 0 && (
            <div className="flex items-start gap-2">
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
                Entiendo que los mensajes salen ahora y no se pueden recuperar.
                Si hace falta, puedo detener lo que todavía no se envió.
              </Label>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          onClick={revisar}
          disabled={
            !plantilla ||
            demasiados ||
            !destinatarios.length ||
            trabajando !== null
          }
        >
          {trabajando === "simulando"
            ? "Revisando…"
            : "Revisar antes de enviar"}
        </Button>
        <Button
          onClick={enviar}
          disabled={
            !simulacion ||
            simulacion.a_enviar === 0 ||
            !confirmado ||
            trabajando !== null
          }
        >
          {trabajando === "enviando"
            ? "Enviando…"
            : simulacion && simulacion.a_enviar > 0
              ? `Enviar a ${plural(simulacion.a_enviar, "persona", "personas")}`
              : "Enviar"}
        </Button>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Marcar a un grupo como «Acepta WhatsApp»
// ---------------------------------------------------------------------------

/**
 * Para no etiquetar cliente por cliente: marca de una vez a un grupo. Nunca toca a quien
 * pidió la baja y deja el cambio en el historial de cada ficha (auditoría).
 */
const SumarConsentimiento = ({
  idAcepta,
  idBaja,
  alTerminar,
}: {
  idAcepta: number;
  idBaja: number | null;
  alTerminar: () => void;
}) => {
  const notify = useNotify();
  const dataProvider = useDataProvider();
  const [abierto, setAbierto] = useState(false);
  const [grupo, setGrupo] = useState(TODAS);
  const [confirmado, setConfirmado] = useState(false);
  const [avance, setAvance] = useState<number | null>(null);

  const candidatos = useGetList<{
    id: number;
    nombre_completo: string;
    etiquetas: number[];
    telefono: string | null;
  }>(
    "clientes",
    {
      pagination: { page: 1, perPage: MAXIMO_POR_ENVIO + 1 },
      sort: { field: "nombre_completo", order: "ASC" },
      filter:
        grupo === TODAS
          ? { estado: "activo" }
          : { estado: "activo", etiquetas: Number(grupo) },
      meta: { columns: ["id", "nombre_completo", "etiquetas", "telefono"] },
    },
    { enabled: abierto },
  );

  const pendientes = useMemo(
    () =>
      (candidatos.data ?? []).flatMap((cliente) => {
        const nuevas = etiquetasConConsentimiento(
          cliente.etiquetas,
          idAcepta,
          idBaja,
        );
        return nuevas && (cliente.telefono ?? "").trim()
          ? [{ cliente, nuevas }]
          : [];
      }),
    [candidatos.data, idAcepta, idBaja],
  );
  const recortado = pendientes.length > MAXIMO_POR_ENVIO;
  const aMarcar = pendientes.slice(0, MAXIMO_POR_ENVIO);

  const marcar = async () => {
    setAvance(0);
    let fallidos = 0;
    // De a 10: no se satura la conexión y se ve el avance
    for (let i = 0; i < aMarcar.length; i += 10) {
      const tanda = aMarcar.slice(i, i + 10);
      const resultados = await Promise.allSettled(
        tanda.map(({ cliente, nuevas }) =>
          dataProvider.update("clientes", {
            id: cliente.id,
            data: { etiquetas: nuevas },
            previousData: cliente,
          }),
        ),
      );
      fallidos += resultados.filter((r) => r.status === "rejected").length;
      setAvance(i + tanda.length);
    }
    setAvance(null);
    setConfirmado(false);
    const hechos = aMarcar.length - fallidos;
    notify(
      fallidos
        ? `${plural(hechos, "cliente marcado", "clientes marcados")}; ${plural(fallidos, "no se pudo marcar", "no se pudieron marcar")}`
        : `${plural(hechos, "cliente marcado", "clientes marcados")} como «${ETIQUETA_ACEPTA}»`,
      { type: fallidos ? "warning" : "success" },
    );
    await candidatos.refetch();
    alTerminar();
  };

  if (!abierto) {
    return (
      <Button
        variant="link"
        className="h-auto justify-start p-0 text-sm"
        onClick={() => setAbierto(true)}
      >
        ¿Tus clientes ya aceptaron recibir mensajes? Marcalos de una vez
      </Button>
    );
  }

  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
      <p className="text-sm font-medium">
        Marcar clientes como «{ETIQUETA_ACEPTA}»
      </p>
      <p className="text-sm text-muted-foreground">
        Hacelo solo con quienes te dieron permiso para escribirles (te
        escribieron ellos, lo aceptaron al comprar o en un formulario). Los que
        pidieron la baja y los que no tienen teléfono se saltean. El cambio
        queda registrado en la ficha de cada cliente.
      </p>
      <FiltroEtiqueta
        valor={grupo}
        alCambiar={(valor) => {
          setGrupo(valor);
          setConfirmado(false);
        }}
        excluir={[idAcepta, idBaja]}
        textoTodos="Todos mis clientes activos"
        textoEtiqueta={(nombre) => `Solo los que tienen «${nombre}»`}
      />
      <p className="text-sm">
        {candidatos.isPending
          ? "Buscando…"
          : pendientes.length === 0
            ? "No hay clientes para marcar en este grupo."
            : `Se van a marcar ${plural(aMarcar.length, "cliente", "clientes")}${recortado ? ` (los primeros ${MAXIMO_POR_ENVIO}; después repetí)` : ""}.`}
      </p>
      {pendientes.length > 0 && (
        <div className="flex items-start gap-2">
          <Checkbox
            id="difusion-consentimiento"
            checked={confirmado}
            onCheckedChange={(v) => setConfirmado(v === true)}
            className="mt-0.5"
          />
          <Label
            htmlFor="difusion-consentimiento"
            className="text-sm font-normal"
          >
            Confirmo que estas personas aceptaron recibir mensajes por WhatsApp
            de mi empresa.
          </Label>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={marcar}
          disabled={!confirmado || !pendientes.length || avance !== null}
        >
          {avance === null
            ? "Marcar como que aceptaron"
            : `Marcando… ${avance} de ${aMarcar.length}`}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setAbierto(false)}
          disabled={avance !== null}
        >
          Cerrar
        </Button>
      </div>
    </div>
  );
};

/** Elegir una segunda etiqueta para acotar el grupo (opcional). */
const FiltroEtiqueta = ({
  valor,
  alCambiar,
  excluir,
  textoTodos = "Todos los que aceptaron",
  textoEtiqueta = (nombre: string) => `Solo los que además tienen «${nombre}»`,
}: {
  valor: string;
  alCambiar: (valor: string) => void;
  excluir: (number | null)[];
  textoTodos?: string;
  textoEtiqueta?: (nombre: string) => string;
}) => {
  const { etiquetas } = useEtiquetas();
  const opciones = etiquetas.filter((e) => !excluir.includes(e.id));
  if (!opciones.length) return null;
  return (
    <Select value={valor} onValueChange={alCambiar}>
      <SelectTrigger
        className="w-full sm:w-72"
        aria-label="Acotar por etiqueta"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={TODAS}>{textoTodos}</SelectItem>
        {opciones.map((e) => (
          <SelectItem key={e.id} value={String(e.id)}>
            {textoEtiqueta(e.nombre)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};

// ---------------------------------------------------------------------------
// Pestaña «Historial»
// ---------------------------------------------------------------------------

const FilaDifusion = ({
  difusion,
  alCambiar,
}: {
  difusion: Difusion;
  alCambiar: () => void;
}) => {
  const api = useDifusionApi();
  const notify = useNotify();
  const [ocupada, setOcupada] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const estado = ESTADOS_DIFUSION[difusion.estado] ?? ESTADOS_DIFUSION.borrador;
  const metricas = resumenMetricas(difusion.metricas);

  const actualizar = async () => {
    setOcupada(true);
    try {
      await api.estado(difusion.id);
      alCambiar();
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
      alCambiar();
    } catch (causa) {
      notify(mensajeDe(causa, "No se pudo detener la difusión"), {
        type: "error",
      });
    } finally {
      setOcupada(false);
    }
  };

  return (
    <li className="space-y-2 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium">{difusion.nombre}</p>
          <p className="text-xs text-muted-foreground">
            {formatFechaHora(difusion.creada_en)}
            {difusion.plantilla_nombre ? ` · ${difusion.plantilla_nombre}` : ""}
          </p>
        </div>
        <Pill tono={estado.tono}>{estado.etiqueta}</Pill>
      </div>
      <p className="text-sm text-muted-foreground">
        {difusion.total_agregados === null
          ? `${plural(difusion.total_pedidos, "cliente elegido", "clientes elegidos")}`
          : `${plural(difusion.total_agregados, "mensaje", "mensajes")}`}
        {difusion.total_excluidos > 0 &&
          ` · ${difusion.total_excluidos} quedaron afuera`}
      </p>
      {metricas && <p className="text-sm">{metricas}</p>}
      {difusion.error && (
        <p className="text-sm text-destructive">{difusion.error}</p>
      )}
      {difusion.metricas?.motivo_corte && (
        <p className="text-sm text-warning-foreground">
          Se cortó: {difusion.metricas.motivo_corte}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {estaEnCurso(difusion.estado) && (
          <Button
            size="sm"
            variant="outline"
            onClick={actualizar}
            disabled={ocupada}
          >
            <RefreshCw />
            Actualizar
          </Button>
        )}
        {puedeDetener(difusion.estado) &&
          (confirmando ? (
            <>
              <Button
                size="sm"
                variant="destructive"
                onClick={detener}
                disabled={ocupada}
              >
                <OctagonX />
                Sí, detener
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setConfirmando(false)}
                disabled={ocupada}
              >
                No
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setConfirmando(true)}
              disabled={ocupada}
            >
              <OctagonX />
              Detener
            </Button>
          ))}
      </div>
    </li>
  );
};

const HistorialDifusiones = () => {
  const { data, isPending, error, refetch } = useHistorial();

  if (isPending) return <Skeleton className="h-40 w-full" />;
  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          {mensajeDe(error, "No se pudo leer el historial")}
        </AlertDescription>
      </Alert>
    );
  }
  if (!data?.length) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        Todavía no hiciste ninguna difusión.
      </p>
    );
  }
  return (
    <ul className="space-y-3">
      {data.map((difusion) => (
        <FilaDifusion
          key={difusion.id}
          difusion={difusion}
          alCambiar={() => void refetch()}
        />
      ))}
    </ul>
  );
};

// ---------------------------------------------------------------------------
// Diálogo
// ---------------------------------------------------------------------------

export const DifusionDialog = ({ onClose }: { onClose: () => void }) => {
  const [pestana, setPestana] = useState("nueva");
  return (
    <Dialog open onOpenChange={(abierto) => !abierto && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Difusión por WhatsApp</DialogTitle>
          <DialogDescription>
            Mandá un mensaje a muchos clientes a la vez. Solo le llega a quien
            aceptó recibirlo y nunca a quien pidió la baja.
          </DialogDescription>
        </DialogHeader>
        <Tabs value={pestana} onValueChange={setPestana}>
          <TabsList>
            <TabsTrigger value="nueva">Nueva difusión</TabsTrigger>
            <TabsTrigger value="historial">Historial</TabsTrigger>
          </TabsList>
          <TabsContent value="nueva" className="pt-4">
            <NuevaDifusion alEnviar={() => setPestana("historial")} />
          </TabsContent>
          <TabsContent value="historial" className="pt-4">
            <HistorialDifusiones />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
};
