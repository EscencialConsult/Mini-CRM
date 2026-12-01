import { useGetList, useNotify } from "ra-core";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { plural } from "../domain/format";
import { useEtiquetas } from "../etiquetas/useEtiquetas";
import { useCrmDataProvider } from "../providers/dataProvider";
import { ETIQUETA_ACEPTA, etiquetasConConsentimiento } from "./logica";
import { MAXIMO_POR_ENVIO } from "./useDifusiones";

export const TODAS = "__todas__";

/** Elegir una etiqueta para acotar un grupo (opcional). */
export const FiltroEtiqueta = ({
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
        className="w-full sm:w-80"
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

/**
 * Para no etiquetar cliente por cliente: marca de una vez a un grupo como
 * «Acepta WhatsApp». Nunca toca a quien pidió la baja y deja el cambio en el
 * historial de cada ficha (auditoría).
 */
export const SumarConsentimiento = ({
  idAcepta,
  idBaja,
  alTerminar,
}: {
  idAcepta: number;
  idBaja: number | null;
  alTerminar: () => void;
}) => {
  const notify = useNotify();
  const dataProvider = useCrmDataProvider();
  const [abierto, setAbierto] = useState(false);
  const [grupo, setGrupo] = useState(TODAS);
  const [confirmado, setConfirmado] = useState(false);
  const [marcando, setMarcando] = useState(false);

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

  /**
   * Una sola operación en la base: suma la etiqueta solo a quien sigue activo, con teléfono y
   * sin la baja (aunque la baja haya llegado después de abrir este panel). Devuelve cuántos marcó.
   */
  const marcar = async () => {
    setMarcando(true);
    try {
      const hechos = await dataProvider.rpc<number>(
        "clientes_marcar_acepta_whatsapp",
        { p_ids: aMarcar.map(({ cliente }) => cliente.id) },
      );
      setConfirmado(false);
      notify(
        `${plural(hechos, "cliente marcado", "clientes marcados")} como «${ETIQUETA_ACEPTA}»`,
        { type: "success" },
      );
      await candidatos.refetch();
      alTerminar();
    } catch (causa) {
      notify(
        causa instanceof Error && causa.message
          ? causa.message
          : "No se pudo marcar a los clientes",
        { type: "error" },
      );
    } finally {
      setMarcando(false);
    }
  };

  if (!abierto) {
    return (
      <Button
        variant="link"
        className="h-auto min-h-10 justify-start p-0 text-sm"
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
            Confirmo que estas {plural(aMarcar.length, "persona", "personas")}{" "}
            aceptaron recibir mensajes por WhatsApp de mi empresa.
          </Label>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          className="min-h-10"
          onClick={marcar}
          disabled={!confirmado || !pendientes.length || marcando}
        >
          {marcando ? "Marcando…" : "Marcar como que aceptaron"}
        </Button>
        <Button
          className="min-h-10"
          variant="ghost"
          onClick={() => setAbierto(false)}
          disabled={marcando}
        >
          Cerrar
        </Button>
      </div>
    </div>
  );
};
