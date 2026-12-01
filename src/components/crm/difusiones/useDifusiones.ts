import { useQuery } from "@tanstack/react-query";
import { useGetList } from "ra-core";
import { useMemo } from "react";

import type { RaRecord } from "ra-core";

import { useEtiquetas } from "../etiquetas/useEtiquetas";
import { useCrmDataProvider } from "../providers/dataProvider";
import {
  ETIQUETA_ACEPTA,
  ETIQUETA_BAJA,
  normalizarNombre,
  type EstadoDifusion,
  type Metricas,
  type MotivoExclusion,
  type ParametroPedido,
} from "./logica";

/** Lo más que acepta el servidor en un solo envío (KAPSO_DIFUSION_MAX). */
export const MAXIMO_POR_ENVIO = 500;

/** Plantilla aprobada que se puede usar para una difusión (la lista sale de Kapso). */
export interface PlantillaDifusion {
  id: string;
  nombre: string;
  idioma?: string;
  categoria?: string;
  /** Texto del mensaje, con las variables como {{nombre}}. */
  cuerpo?: string;
  variables: string[];
  compatible: boolean;
  motivo_incompatible?: string;
}

export interface PedidoDifusion {
  nombre: string;
  plantilla_id: string;
  cliente_ids: number[];
  parametros: ParametroPedido[];
  numero_id?: number;
}

export interface Simulacion {
  pedidos: number;
  a_enviar: number;
  excluidos: Partial<Record<MotivoExclusion, number>>;
  /** Cuántos de los elegidos tienen la etiqueta de consentimiento. */
  con_consentimiento?: number;
  /** Hasta 3 mensajes ya armados, para revisar cómo le llega a la gente. */
  muestras?: { cliente_id: number; mensaje: string }[];
}

export interface ResultadoEnvio {
  id: number;
  estado: EstadoDifusion;
  a_enviar: number;
  agregados: number;
  excluidos: Partial<Record<MotivoExclusion, number>>;
  /** Cuántos destinatarios rechazó Kapso al agregarlos. */
  rechazados_por_kapso?: number;
}

export interface Difusion extends RaRecord<number> {
  nombre: string;
  plantilla_id: string;
  plantilla_nombre?: string | null;
  estado: EstadoDifusion;
  total_pedidos: number;
  total_excluidos: number;
  total_agregados: number | null;
  excluidos: Partial<Record<MotivoExclusion, number>> | null;
  metricas: Metricas | null;
  error: string | null;
  creada_en: string;
  iniciada_en: string | null;
  terminada_en: string | null;
}

/** Llamadas a la función `kapso-difusion` (el servidor valida cuenta, número y consentimiento). */
export const useDifusionApi = () => {
  const dataProvider = useCrmDataProvider();
  return useMemo(
    () => ({
      plantillas: () =>
        dataProvider
          .difusion<{ plantillas: PlantillaDifusion[] }>({
            accion: "plantillas",
          })
          .then((r) => r.plantillas ?? []),
      simular: (pedido: PedidoDifusion) =>
        dataProvider.difusion<Simulacion>({ ...pedido, simular: true }),
      enviar: (pedido: PedidoDifusion) =>
        dataProvider.difusion<ResultadoEnvio>({ ...pedido, accion: "enviar" }),
      estado: (id: number) =>
        dataProvider.difusion<Metricas & { id: number }>({
          accion: "estado",
          id,
        }),
      detener: (id: number) =>
        dataProvider.difusion<{ id: number; estado: string }>({
          accion: "detener",
          id,
        }),
    }),
    [dataProvider],
  );
};

/** Ids de las etiquetas de consentimiento y de baja en el catálogo de la cuenta. */
export const useEtiquetasDeConsentimiento = () => {
  const { etiquetas, isPending } = useEtiquetas();
  return useMemo(() => {
    const buscar = (nombre: string) =>
      etiquetas.find(
        (e) => normalizarNombre(e.nombre) === normalizarNombre(nombre),
      )?.id ?? null;
    return {
      isPending,
      acepta: buscar(ETIQUETA_ACEPTA),
      baja: buscar(ETIQUETA_BAJA),
    };
  }, [etiquetas, isPending]);
};

/** Plantillas aprobadas del número de la cuenta. */
export const usePlantillas = (habilitado: boolean) => {
  const api = useDifusionApi();
  return useQuery({
    queryKey: ["difusion-plantillas"],
    queryFn: api.plantillas,
    enabled: habilitado,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
};

/**
 * Clientes activos con la etiqueta de consentimiento (los únicos a quienes se puede escribir),
 * y con otra etiqueta si se acota el grupo. El filtro lo aplica el servidor: así el total es
 * el real aunque haya más de los que se traen (se piden uno más que el tope para detectarlo).
 */
export const useClientesConConsentimiento = (
  idAcepta: number | null,
  idExtra: number | null,
) =>
  useGetList<{
    id: number;
    nombre_completo: string;
    etiquetas: number[];
  }>(
    "clientes",
    {
      pagination: { page: 1, perPage: MAXIMO_POR_ENVIO + 1 },
      sort: { field: "nombre_completo", order: "ASC" },
      filter: {
        estado: "activo",
        "etiquetas@cs": `{${[idAcepta, idExtra].filter((id) => id !== null).join(",")}}`,
      },
      meta: { columns: ["id", "nombre_completo", "etiquetas"] },
    },
    { enabled: idAcepta !== null },
  );

/** Historial de difusiones de la cuenta (más nuevas primero). */
export const useHistorial = () =>
  useGetList<Difusion>("difusiones", {
    pagination: { page: 1, perPage: 50 },
    sort: { field: "creada_en", order: "DESC" },
  });
