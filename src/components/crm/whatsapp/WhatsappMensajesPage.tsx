import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useNotify } from "ra-core";
import { useEffect, useMemo, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

import { useCrmDataProvider } from "../providers/dataProvider";
import {
  aPedido,
  BIENVENIDA_POR_DEFECTO,
  CONFIG_INICIAL,
  copiarADias,
  DIAS,
  MAXIMO_TEXTO,
  MAXIMO_TRAMOS,
  mensajeDeEjemplo,
  normalizarConfig,
  validarHorarios,
  ZONAS,
  type ClaveDia,
  type ConfigMensajes,
  type Tramo,
} from "./logica";
import { Cargando } from "../shared/Cargando";

const CLAVE = ["whatsapp", "mensajes"];

const mensajeDe = (causa: unknown, porDefecto: string) =>
  causa instanceof Error && causa.message ? causa.message : porDefecto;

/**
 * Cómo contesta solo el CRM cuando alguien le escribe al WhatsApp de la empresa: el mensaje de
 * bienvenida y, si quieren, un horario de atención con otro mensaje para cuando está cerrado.
 * Solo el administrador de la cuenta.
 */
export const WhatsappMensajesPage = () => {
  const dataProvider = useCrmDataProvider();
  const queryClient = useQueryClient();
  const notify = useNotify();

  const leida = useQuery({
    queryKey: CLAVE,
    staleTime: 0,
    queryFn: async () =>
      normalizarConfig(
        await dataProvider.rpc<unknown>("whatsapp_mensajes_leer"),
      ),
  });

  const [config, setConfig] = useState<ConfigMensajes>(CONFIG_INICIAL);
  const [guardada, setGuardada] = useState<string>(
    JSON.stringify(CONFIG_INICIAL),
  );
  const [guardando, setGuardando] = useState(false);
  const [problema, setProblema] = useState<string | null>(null);
  const [ahora, setAhora] = useState(() => new Date());

  // Lo que llega del servidor pasa al formulario (una sola vez por lectura)
  useEffect(() => {
    if (leida.data) {
      setConfig(leida.data);
      setGuardada(JSON.stringify(leida.data));
    }
  }, [leida.data]);

  // La vista previa se actualiza sola cada minuto
  useEffect(() => {
    const reloj = setInterval(() => setAhora(new Date()), 60_000);
    return () => clearInterval(reloj);
  }, []);

  const cambios = JSON.stringify(config) !== guardada;
  const errorHorarios = config.usa_horario
    ? validarHorarios(config.horarios)
    : null;
  const ejemplo = useMemo(
    () => mensajeDeEjemplo(config, ahora),
    [config, ahora],
  );

  const poner = (parcial: Partial<ConfigMensajes>) => {
    setProblema(null);
    setConfig((previa) => ({ ...previa, ...parcial }));
  };

  const ponerTramos = (dia: ClaveDia, tramos: Tramo[]) =>
    poner({ horarios: { ...config.horarios, [dia]: tramos } });

  const guardar = async () => {
    if (errorHorarios) return;
    setGuardando(true);
    setProblema(null);
    try {
      const respuesta = normalizarConfig(
        await dataProvider.rpc<unknown>("whatsapp_mensajes_guardar", {
          p_datos: aPedido(config),
        }),
      );
      setConfig(respuesta);
      setGuardada(JSON.stringify(respuesta));
      queryClient.setQueryData(CLAVE, respuesta);
      notify("Mensajes guardados", { type: "success" });
    } catch (causa) {
      setProblema(mensajeDe(causa, "No se pudieron guardar los mensajes"));
    } finally {
      setGuardando(false);
    }
  };

  if (leida.isPending) return <Cargando className="max-w-3xl" />;
  if (leida.isError) {
    return (
      <Alert variant="destructive" className="max-w-3xl">
        <AlertDescription>
          {mensajeDe(leida.error, "No se pudo leer la configuración")}
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="font-titulo text-2xl font-semibold">WhatsApp</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Qué contesta el sistema cuando alguien le escribe al WhatsApp del
          negocio. Se usa cuando el número de la empresa esté conectado.
        </p>
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3 rounded-lg border p-4">
          <div>
            <Label htmlFor="wa-activo" className="text-base">
              Contestar automáticamente
            </Label>
            <p className="text-sm text-muted-foreground">
              Si lo apagás, el mensaje se guarda igual en el CRM pero no se
              contesta nada (salvo la baja: «BAJA» siempre se atiende).
            </p>
          </div>
          <Switch
            id="wa-activo"
            checked={config.activo}
            onCheckedChange={(v) => poner({ activo: v })}
          />
        </div>
      </section>

      {config.activo && (
        <>
          <section className="space-y-2">
            <Label htmlFor="wa-bienvenida" className="text-base">
              Mensaje de bienvenida
            </Label>
            <Textarea
              id="wa-bienvenida"
              rows={4}
              maxLength={MAXIMO_TEXTO}
              value={config.bienvenida}
              placeholder={BIENVENIDA_POR_DEFECTO}
              onChange={(e) => poner({ bienvenida: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">
              Si lo dejás vacío se manda el mensaje común. Se manda una vez por
              cliente cada 30 minutos, no con cada mensaje que escribe.{" "}
              {config.bienvenida.length}/{MAXIMO_TEXTO}
            </p>
          </section>

          <section className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-lg border p-4">
              <div>
                <Label htmlFor="wa-horario" className="text-base">
                  Tengo horario de atención
                </Label>
                <p className="text-sm text-muted-foreground">
                  Fuera de horario se manda otro mensaje, por ejemplo «Estamos
                  cerrados, te contestamos mañana».
                </p>
              </div>
              <Switch
                id="wa-horario"
                checked={config.usa_horario}
                onCheckedChange={(v) => poner({ usa_horario: v })}
              />
            </div>

            {config.usa_horario && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="wa-zona">Zona horaria</Label>
                  <Select
                    value={config.zona_horaria}
                    onValueChange={(v) => poner({ zona_horaria: v })}
                  >
                    <SelectTrigger id="wa-zona" className="w-full sm:w-72">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ZONAS.map((z) => (
                        <SelectItem key={z.valor} value={z.valor}>
                          {z.nombre}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <ul className="divide-y rounded-lg border">
                  {DIAS.map(({ clave, nombre }) => {
                    const tramos = config.horarios[clave] ?? [];
                    const abierto = tramos.length > 0;
                    return (
                      <li
                        key={clave}
                        className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center"
                      >
                        {/* Todo el renglón (nombre incluido) activa el día: área táctil de 40px */}
                        <label className="flex min-h-10 w-40 cursor-pointer items-center gap-3">
                          <Switch
                            checked={abierto}
                            aria-label={`${nombre}: abierto`}
                            onCheckedChange={(v) =>
                              ponerTramos(clave, v ? [["09:00", "18:00"]] : [])
                            }
                          />
                          <span className="text-sm font-medium">{nombre}</span>
                        </label>
                        {abierto ? (
                          <div className="flex flex-1 flex-wrap items-center gap-2">
                            {tramos.map(([desde, hasta], i) => (
                              <div
                                key={i}
                                className="flex flex-wrap items-center gap-2"
                              >
                                <Input
                                  type="time"
                                  className="min-h-10 w-32"
                                  value={desde}
                                  aria-label={`${nombre}: abre`}
                                  onChange={(e) =>
                                    ponerTramos(
                                      clave,
                                      tramos.map((t, j) =>
                                        j === i ? [e.target.value, t[1]] : t,
                                      ),
                                    )
                                  }
                                />
                                <span className="text-sm text-muted-foreground">
                                  a
                                </span>
                                <Input
                                  type="time"
                                  className="min-h-10 w-32"
                                  value={hasta}
                                  aria-label={`${nombre}: cierra`}
                                  onChange={(e) =>
                                    ponerTramos(
                                      clave,
                                      tramos.map((t, j) =>
                                        j === i ? [t[0], e.target.value] : t,
                                      ),
                                    )
                                  }
                                />
                                {tramos.length > 1 && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    className="min-h-10 min-w-10"
                                    aria-label={`${nombre}: quitar este horario`}
                                    onClick={() =>
                                      ponerTramos(
                                        clave,
                                        tramos.filter((_, j) => j !== i),
                                      )
                                    }
                                  >
                                    <Trash2 />
                                  </Button>
                                )}
                              </div>
                            ))}
                            {tramos.length < MAXIMO_TRAMOS && (
                              <Button
                                type="button"
                                variant="outline"
                                className="min-h-10"
                                onClick={() =>
                                  ponerTramos(clave, [
                                    ...tramos,
                                    ["16:00", "20:00"],
                                  ])
                                }
                              >
                                <Plus />
                                Otro horario
                              </Button>
                            )}
                          </div>
                        ) : (
                          <span className="text-sm text-muted-foreground">
                            Cerrado
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>

                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto min-h-10 whitespace-normal text-left"
                  onClick={() =>
                    poner({
                      horarios: copiarADias(config.horarios, "lun"),
                    })
                  }
                >
                  Copiar el horario del lunes al resto de la semana (lunes a
                  viernes)
                </Button>
                {errorHorarios && (
                  <p className="text-sm text-destructive">{errorHorarios}</p>
                )}

                <div className="space-y-2">
                  <Label htmlFor="wa-fuera" className="text-base">
                    Mensaje fuera de horario
                  </Label>
                  <Textarea
                    id="wa-fuera"
                    rows={3}
                    maxLength={MAXIMO_TEXTO}
                    value={config.fuera_de_horario}
                    placeholder="Ej.: Ahora estamos cerrados. Te contestamos apenas abramos."
                    onChange={(e) =>
                      poner({ fuera_de_horario: e.target.value })
                    }
                  />
                  <p className="text-xs text-muted-foreground">
                    Si lo dejás vacío se manda el de bienvenida.
                  </p>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      <section className="rounded-lg border bg-muted/30 p-4 text-sm">
        <p className="font-medium">Así contestaría ahora</p>
        {ejemplo.enviaria ? (
          <>
            {ejemplo.abierto !== null && (
              <p className="mt-1 text-muted-foreground">
                En este momento el negocio figura{" "}
                {ejemplo.abierto ? "abierto" : "cerrado"}.
              </p>
            )}
            <p className="mt-2 rounded-md bg-background p-3">{ejemplo.texto}</p>
          </>
        ) : (
          <p className="mt-1 text-muted-foreground">
            No contesta nada: la respuesta automática está apagada.
          </p>
        )}
      </section>

      {problema && (
        <Alert variant="destructive">
          <AlertDescription>{problema}</AlertDescription>
        </Alert>
      )}

      <div className="flex items-center gap-3">
        <Button
          className="min-h-10"
          onClick={guardar}
          disabled={!cambios || guardando || !!errorHorarios}
        >
          {guardando ? "Guardando…" : "Guardar"}
        </Button>
        {cambios && !guardando && (
          <span className="text-sm text-muted-foreground">
            Hay cambios sin guardar
          </span>
        )}
      </div>
    </div>
  );
};
