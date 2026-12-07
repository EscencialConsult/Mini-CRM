import { Archive, ArchiveRestore, Ban, Trash2 } from "lucide-react";
import {
  RecordContextProvider,
  ResourceContextProvider,
  SaveContextProvider,
  required,
  useGetOne,
  useInput,
  useNotify,
} from "ra-core";
import { useState, type ReactNode } from "react";
import { useWatch } from "react-hook-form";

import { SelectInput } from "@/components/admin/select-input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

import {
  DIAS_POR_DEFECTO,
  PERIODOS_OBJETIVO,
  TIPOS_OBJETIVO,
  faltaMigracion,
  nombrePeriodoObjetivo,
  nombreTipoObjetivo,
  periodoDe,
  type CambioObjetivo,
  type CargaObjetivo,
  type Objetivo,
  type PeriodoObjetivo,
  type TipoObjetivo,
} from "../domain/objetivos";
import { formatFecha, plural } from "../domain/format";
import { hoyArgentina } from "../domain/ultimaCompra";
import { useCrmDataProvider } from "../providers/dataProvider";
import { ConfirmarBorrado } from "../shared/ConfirmarBorrado";
import { RecordDialog } from "../shared/RecordDialog";
import { RecordForm } from "../shared/RecordForm";
import { DialogoCargando } from "../shared/RecordFormDialog";
import { SeccionFormulario } from "../shared/SeccionFormulario";
import { useRefrescarDatos } from "../shared/useRefrescarDatos";
import { useUsuarios } from "../shared/useUsuarios";
import {
  DesdeSigueAlPeriodo,
  DiasInput,
  MetaInput,
  PesoInput,
  VendedoresInput,
  VigenciaInputs,
} from "./camposObjetivo";
import { NOTA_VENTAS_COMPARTIDAS, valorObjetivo } from "./formatoObjetivos";
import { usePuntaje } from "./usePuntaje";

type Valores = Record<string, unknown>;

const mensajeDe = (error: unknown): string =>
  error instanceof Error ? error.message : "No se pudo guardar";

/** ¿La base ya tiene el puntaje? Sin la migración no se ofrecen peso, días ni dar de baja. */
const useConPuntaje = () => {
  const { error } = usePuntaje("diario", hoyArgentina());
  return !(error && faltaMigracion(error));
};

/** Guardado propio (RPC) dentro del formulario estándar del panel. */
const Formulario = ({
  save,
  children,
}: {
  save: (valores: Valores) => Promise<void>;
  children: ReactNode;
}) => {
  const [saving, setSaving] = useState(false);
  const notify = useNotify();
  const guardar = async (valores: Valores) => {
    setSaving(true);
    try {
      await save(valores);
    } catch (error) {
      notify(mensajeDe(error), { type: "error" });
    } finally {
      setSaving(false);
    }
  };
  return (
    <ResourceContextProvider value="objetivos">
      <SaveContextProvider
        value={{ save: guardar, saving, mutationMode: "pessimistic" }}
      >
        {children}
      </SaveContextProvider>
    </ResourceContextProvider>
  );
};

/** Ayuda de cómo se mide el tipo elegido (y la aclaración de ventas compartidas). */
const AyudaTipo = ({ tipo }: { tipo?: TipoObjetivo }) => {
  const definicion = TIPOS_OBJETIVO.find((t) => t.id === tipo);
  if (!definicion) return null;
  return (
    <p className="text-sm text-muted-foreground">
      {definicion.ayuda}
      {tipo?.startsWith("ventas_") && ` ${NOTA_VENTAS_COMPARTIDAS}`}
    </p>
  );
};

const CamposAlta = ({ conPuntaje }: { conPuntaje: boolean }) => {
  const tipo = useWatch({ name: "tipo" }) as TipoObjetivo | undefined;
  const periodo = useWatch({ name: "periodo" }) as PeriodoObjetivo | undefined;
  return (
    // Un solo bloque: la grilla del formulario estira sus filas y separaría las secciones
    <div className="space-y-6">
      <DesdeSigueAlPeriodo />
      <SeccionFormulario titulo="Para quién">
        <VendedoresInput />
      </SeccionFormulario>
      <SeccionFormulario titulo="Meta">
        <SelectInput
          source="tipo"
          label="Qué se mide"
          choices={[...TIPOS_OBJETIVO]}
          validate={required()}
        />
        <AyudaTipo tipo={tipo} />
        <div className="grid gap-4 sm:grid-cols-2">
          <MetaInput tipo={tipo} />
          <SelectInput
            source="periodo"
            label="Cada cuánto"
            choices={[...PERIODOS_OBJETIVO]}
            validate={required()}
          />
        </div>
        {conPuntaje && periodo === "diario" && <DiasInput />}
        {conPuntaje && <PesoInput />}
      </SeccionFormulario>
      <SeccionFormulario titulo="Vigencia">
        <VigenciaInputs />
      </SeccionFormulario>
    </div>
  );
};

/** Alta de la misma meta para uno o varios vendedores. */
const AltaObjetivo = ({ onClose }: { onClose: () => void }) => {
  const dataProvider = useCrmDataProvider();
  const refrescar = useRefrescarDatos();
  const notify = useNotify();
  const { opcionesTodas } = useUsuarios();
  const conPuntaje = useConPuntaje();

  const nombres = (ids: string[]) =>
    ids
      .map((id) => opcionesTodas.find((opcion) => opcion.id === id)?.name ?? id)
      .join(", ");

  const guardar = async (valores: Valores) => {
    const usuarios = valores.usuarios as string[];
    const hasta = (valores.vigente_hasta as string | null) || null;
    let cargadas = 0;
    let repetidos: string[] = [];

    if (conPuntaje) {
      const filas = await dataProvider.rpc<CargaObjetivo[]>(
        "objetivos_cargar",
        {
          p_usuarios: usuarios,
          p_tipo: valores.tipo,
          p_periodo: valores.periodo,
          p_meta: valores.meta,
          p_peso: valores.peso,
          p_dias: valores.dias,
          p_desde: valores.vigente_desde,
          p_hasta: hasta,
        },
      );
      cargadas = filas.filter((fila) => fila.objetivo_id !== null).length;
      repetidos = filas
        .filter((fila) => fila.objetivo_id === null)
        .map((fila) => fila.usuario_id);
    } else {
      // Base sin actualizar: de a uno y sin peso ni días
      let fallo: unknown;
      for (const usuario_id of usuarios) {
        try {
          await dataProvider.create("objetivos", {
            data: {
              usuario_id,
              tipo: valores.tipo,
              periodo: valores.periodo,
              meta: valores.meta,
              vigente_desde: valores.vigente_desde,
              vigente_hasta: hasta,
              activo: true,
            },
          });
          cargadas += 1;
        } catch (error) {
          fallo = error;
          repetidos.push(usuario_id);
        }
      }
      if (!cargadas) throw fallo;
    }

    if (!cargadas) {
      notify(`Ya tenían esa meta en esas fechas: ${nombres(repetidos)}.`, {
        type: "warning",
      });
      return;
    }
    await refrescar();
    const resumen = plural(cargadas, "meta cargada", "metas cargadas");
    notify(
      repetidos.length
        ? `${resumen}. No se cargó para: ${nombres(repetidos)} (ya la tenían).`
        : resumen,
      { type: repetidos.length ? "warning" : "success" },
    );
    onClose();
  };

  return (
    <RecordDialog
      title="Nuevo objetivo"
      description="La misma meta para uno o varios vendedores."
      size="md"
      onClose={onClose}
    >
      <Formulario save={guardar}>
        <RecordForm
          defaultValues={{
            usuarios: [],
            periodo: "diario",
            peso: 1,
            dias: [...DIAS_POR_DEFECTO],
            vigente_desde: periodoDe("diario", hoyArgentina()).desde,
          }}
          onCancel={onClose}
        >
          <CamposAlta conPuntaje={conPuntaje} />
        </RecordForm>
      </Formulario>
    </RecordDialog>
  );
};

/** Cuándo rige un cambio de meta, peso o días. */
const ModoInput = ({ periodo }: { periodo: PeriodoObjetivo }) => {
  const { field } = useInput({ source: "modo" });
  const nombre = { diario: "día", semanal: "semana", mensual: "mes" }[periodo];
  const opciones = [
    {
      id: "proximo",
      titulo: "Desde el próximo período",
      ayuda: `Lo ya medido queda como está. Rige desde ${periodo === "semanal" ? "la próxima semana" : `el próximo ${nombre}`}.`,
    },
    {
      id: "corregir",
      titulo: "Corregir también lo anterior",
      ayuda:
        "Para un error de carga: cambia los resultados que ya se mostraron.",
    },
  ];
  return (
    <RadioGroup
      aria-label="Cuándo rige el cambio"
      value={field.value as string}
      onValueChange={field.onChange}
      className="gap-1"
    >
      {opciones.map((opcion) => (
        <label
          key={opcion.id}
          className="flex min-h-10 cursor-pointer items-start gap-3 rounded px-1 py-1.5 hover:bg-muted/60"
        >
          <RadioGroupItem value={opcion.id} className="mt-0.5" />
          <span className="text-sm">
            <span className="font-medium">{opcion.titulo}</span>
            <span className="block text-muted-foreground">{opcion.ayuda}</span>
          </span>
        </label>
      ))}
    </RadioGroup>
  );
};

const Confirmar = ({
  boton,
  titulo,
  detalle,
  confirmar,
  variante = "outline",
}: {
  variante?: "outline" | "ghost";
  boton: ReactNode;
  titulo: string;
  detalle: string;
  confirmar: () => Promise<void>;
}) => {
  const [abierto, setAbierto] = useState(false);
  const [cargando, setCargando] = useState(false);
  const notify = useNotify();
  const aceptar = async () => {
    setCargando(true);
    try {
      await confirmar();
    } catch (error) {
      notify(mensajeDe(error), { type: "error" });
      setCargando(false);
    }
  };
  return (
    <>
      <Button
        type="button"
        variant={variante}
        className="min-h-10"
        onClick={() => setAbierto(true)}
      >
        {boton}
      </Button>
      <Dialog
        open={abierto}
        onOpenChange={(valor) => !cargando && setAbierto(valor)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{titulo}</DialogTitle>
            <DialogDescription>{detalle}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={cargando}
              onClick={() => setAbierto(false)}
            >
              Volver
            </Button>
            <Button
              type="button"
              loading={cargando}
              onClick={() => void aceptar()}
            >
              Confirmar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

/** Borrado definitivo: se lleva también los resultados pasados. */
const Eliminar = ({
  objetivo,
  onHecho,
}: {
  objetivo: Objetivo;
  onHecho: (mensaje: string) => Promise<void>;
}) => {
  const dataProvider = useCrmDataProvider();
  const notify = useNotify();
  const [abierto, setAbierto] = useState(false);
  const [cargando, setCargando] = useState(false);
  const eliminar = async () => {
    setCargando(true);
    try {
      await dataProvider.delete("objetivos", {
        id: objetivo.id,
        previousData: objetivo,
      });
      await onHecho("Objetivo eliminado");
    } catch (error) {
      notify(mensajeDe(error), { type: "error" });
      setCargando(false);
    }
  };
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        className="min-h-10 text-destructive hover:text-destructive"
        onClick={() => setAbierto(true)}
      >
        <Trash2 />
        Eliminar
      </Button>
      <ConfirmarBorrado
        abierto={abierto}
        onAbiertoChange={setAbierto}
        descripcion="este objetivo"
        detalle="Se borran también sus resultados pasados. Para dejar de medirla sin perder el historial, usá Dar de baja."
        cargando={cargando}
        onConfirmar={() => void eliminar()}
      />
    </>
  );
};

/**
 * Dar de baja (deja de contar y conserva lo medido) como acción principal; anular (carga
 * equivocada), volver a activar y eliminar, como secundarias.
 */
const AccionesObjetivo = ({
  objetivo,
  conPuntaje,
  onHecho,
}: {
  objetivo: Objetivo;
  conPuntaje: boolean;
  onHecho: (mensaje: string) => Promise<void>;
}) => {
  const dataProvider = useCrmDataProvider();
  const activar = (activo: boolean) =>
    dataProvider.update("objetivos", {
      id: objetivo.id,
      data: { activo },
      previousData: objetivo,
    });
  const vigente =
    !objetivo.vigente_hasta || objetivo.vigente_hasta >= hoyArgentina();

  return (
    <div className="space-y-3">
      {!objetivo.activo ? (
        <Confirmar
          boton={
            <>
              <ArchiveRestore />
              Activar
            </>
          }
          titulo="Activar el objetivo"
          detalle="Vuelve a contar en el avance y en el puntaje."
          confirmar={async () => {
            await activar(true);
            await onHecho("Objetivo activado");
          }}
        />
      ) : (
        conPuntaje &&
        vigente && (
          <div className="space-y-1.5">
            <Confirmar
              boton={
                <>
                  <Archive />
                  Dar de baja
                </>
              }
              titulo="Dar de baja el objetivo"
              detalle="Cuenta hasta que termine el período en curso. Los resultados pasados se conservan."
              confirmar={async () => {
                const hasta = await dataProvider.rpc<string | null>(
                  "objetivo_dar_de_baja",
                  { p_id: objetivo.id },
                );
                await onHecho(
                  hasta
                    ? `Objetivo dado de baja: cuenta hasta el ${formatFecha(hasta)}`
                    : "Objetivo anulado: todavía no había empezado a contar",
                );
              }}
            />
            <p className="text-sm text-muted-foreground">
              Se deja de medir y el historial queda como está.
            </p>
          </div>
        )
      )}
      <div className="flex flex-wrap gap-2">
        {objetivo.activo && (
          <Confirmar
            variante="ghost"
            boton={
              <>
                <Ban />
                Anular
              </>
            }
            titulo="Anular el objetivo"
            detalle="Para una carga equivocada: deja de contar también en los resultados pasados. Si la meta valió y ya no corre, usá «Dar de baja»."
            confirmar={async () => {
              await activar(false);
              await onHecho("Objetivo anulado");
            }}
          />
        )}
        <Eliminar objetivo={objetivo} onHecho={onHecho} />
      </div>
    </div>
  );
};

const mismosDias = (a: number[], b: number[]) => a.join() === b.join();

const EdicionObjetivo = ({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) => {
  const dataProvider = useCrmDataProvider();
  const refrescar = useRefrescarDatos();
  const notify = useNotify();
  const { opcionesTodas } = useUsuarios();
  const conPuntaje = useConPuntaje();
  const { data: objetivo, error } = useGetOne<Objetivo>("objetivos", {
    id: Number(id),
  });

  if (error) {
    return (
      <RecordDialog title="Objetivo" onClose={onClose}>
        <p className="p-6 text-sm text-muted-foreground">
          No se encontró el objetivo.
        </p>
      </RecordDialog>
    );
  }
  if (!objetivo) return <DialogoCargando onClose={onClose} />;

  const peso = objetivo.peso ?? 1;
  const dias = objetivo.dias ?? [...DIAS_POR_DEFECTO];
  // Una meta anulada no cuenta y la función no la acepta: solo meta y fechas
  const conReparto = conPuntaje && objetivo.activo;
  const vendedor =
    opcionesTodas.find((opcion) => opcion.id === objetivo.usuario_id)?.name ??
    "—";

  const terminar = async (mensaje: string) => {
    await refrescar();
    notify(mensaje, { type: "success" });
    onClose();
  };

  const guardar = async (valores: Valores) => {
    const desde = valores.vigente_desde as string;
    const hasta = (valores.vigente_hasta as string | null) || null;
    const meta = Number(valores.meta);
    const cambiaFechas =
      desde !== objetivo.vigente_desde || hasta !== objetivo.vigente_hasta;
    const cambiaMeta =
      meta !== Number(objetivo.meta) ||
      (conReparto &&
        (valores.peso !== peso || !mismosDias(valores.dias as number[], dias)));

    let mensaje = "Objetivo guardado";
    if ((cambiaFechas || cambiaMeta) && conReparto) {
      // Fechas y meta en una sola operación: si algo falla, no queda nada a medias
      const [resultado] = await dataProvider.rpc<CambioObjetivo[]>(
        "objetivo_cambiar",
        {
          p_id: objetivo.id,
          p_meta: meta,
          p_peso: valores.peso,
          p_dias: valores.dias,
          p_modo: valores.modo,
          p_desde: desde,
          p_hasta: hasta,
        },
      );
      if (valores.modo === "proximo" && resultado?.rige_desde) {
        mensaje = `Cambio guardado: rige desde el ${formatFecha(resultado.rige_desde)}`;
      }
    } else if (cambiaFechas || cambiaMeta) {
      // Base sin actualizar o meta anulada: edición directa
      await dataProvider.update("objetivos", {
        id: objetivo.id,
        data: { vigente_desde: desde, vigente_hasta: hasta, meta },
        previousData: objetivo,
      });
    }
    await terminar(mensaje);
  };

  return (
    <RecordDialog
      title={`${nombreTipoObjetivo(objetivo.tipo)} · ${nombrePeriodoObjetivo(objetivo.periodo).toLowerCase()}`}
      description={
        objetivo.activo
          ? `${vendedor} · hoy la meta es ${valorObjetivo(objetivo.tipo, objetivo.meta)}`
          : `${vendedor} · anulado: no cuenta`
      }
      size="md"
      onClose={onClose}
    >
      <RecordContextProvider value={{ ...objetivo, peso, dias }}>
        <Formulario save={guardar}>
          <RecordForm defaultValues={{ modo: "proximo" }} onCancel={onClose}>
            <div className="space-y-6">
              <SeccionFormulario titulo="Meta">
                <MetaInput tipo={objetivo.tipo} />
                {conReparto && objetivo.periodo === "diario" && <DiasInput />}
                {conReparto && <PesoInput />}
                <p className="text-sm text-muted-foreground">
                  Para cambiar el vendedor, qué se mide o cada cuánto, dalo de
                  baja y cargá uno nuevo.
                </p>
              </SeccionFormulario>
              {conReparto && (
                <SeccionFormulario titulo="Cuándo rige el cambio">
                  <ModoInput periodo={objetivo.periodo} />
                </SeccionFormulario>
              )}
              <SeccionFormulario titulo="Vigencia">
                <VigenciaInputs />
              </SeccionFormulario>
              <SeccionFormulario titulo="Dejar de medir">
                <AccionesObjetivo
                  objetivo={objetivo}
                  conPuntaje={conPuntaje}
                  onHecho={terminar}
                />
              </SeccionFormulario>
            </div>
          </RecordForm>
        </Formulario>
      </RecordContextProvider>
    </RecordDialog>
  );
};

/** Alta y edición de objetivos (solo el administrador; la base lo exige). */
export const ObjetivoFormDialog = ({
  id,
  onClose,
}: {
  id?: string;
  onClose: () => void;
}) =>
  id === undefined ? (
    <AltaObjetivo onClose={onClose} />
  ) : (
    <EdicionObjetivo id={id} onClose={onClose} />
  );
