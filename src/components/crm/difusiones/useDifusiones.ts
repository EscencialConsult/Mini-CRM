import { useQuery } from "@tanstack/react-query";
import { useGetList } from "ra-core";
import { useMemo } from "react";

import type { RaRecord } from "ra-core";

import { useEtiquetas } from "../etiquetas/useEtiquetas";
import { useCrmDataProvider } from "../providers/dataProvider";
import { getSupabaseClient } from "../providers/supabase";
import {
  ETIQUETA_ACEPTA,
  ETIQUETA_BAJA,
  normalizarNombre,
  type EstadoDifusion,
  type Metricas,
  type MotivoExclusion,
  type ParametroPedido,
  MINUTOS_ENTRE_DIFUSIONES,
  TOPE_DIARIO,
  TOPE_POR_DIFUSION,
} from "./logica";

/**
 * De a cuántos clientes se marca el consentimiento de una vez (Destinatarios). No es el tope de una difusión:
 * ese es TOPE_POR_DIFUSION (logica.ts).
 */
export const MAXIMO_POR_ENVIO = 500;

/**
 * El ritmo de envío de la cuenta (acción «estado_envios» de kapso-difusion; también llega como `envio` en una
 * simulación). El servidor es el que manda: si falta un dato, la pantalla usa los topes conocidos.
 */
export interface EstadoEnvios {
  intervalo_min: number;
  /** Desde cuándo se puede enviar la próxima (ISO, redondeado al minuto); null = ya se puede. */
  proxima_disponible_en: string | null;
  /** Texto listo del servidor mientras hay que esperar. */
  mensaje_espera: string | null;
  tope_por_envio: number;
  /** Mensajes por cuenta cada 24 horas (ventana móvil, no el día calendario). */
  tope_diario: number;
  usados_24h: number | null;
  restantes_24h: number | null;
}

/** Por qué fallaría ahora el envío real (lo dice la simulación). */
export type BloqueoEnvio =
  | { code: "too_soon"; message: string; disponible_en?: string }
  | { code: "daily_limit"; message: string };

export const leerEstadoEnvios = (crudo: unknown): EstadoEnvios => {
  const r = (crudo ?? {}) as Record<string, unknown>;
  const numero = (valor: unknown) =>
    typeof valor === "number" && Number.isFinite(valor) ? valor : null;
  const texto = (valor: unknown) =>
    typeof valor === "string" && valor.trim() ? valor : null;
  return {
    intervalo_min: numero(r.intervalo_min) ?? MINUTOS_ENTRE_DIFUSIONES,
    proxima_disponible_en: texto(r.proxima_disponible_en),
    mensaje_espera: texto(r.mensaje_espera),
    tope_por_envio: numero(r.tope_por_envio) ?? TOPE_POR_DIFUSION,
    tope_diario: numero(r.tope_diario) ?? TOPE_DIARIO,
    usados_24h: numero(r.usados_24h),
    restantes_24h: numero(r.restantes_24h),
  };
};

/** Va dentro de «difusiones»: se refresca solo al enviar o al actualizar el historial. */
export const CLAVE_ESTADO_ENVIOS = ["difusiones", "estado-envios"];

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
  /** El ritmo de envío al momento de revisar (null si el servidor no lo pudo leer). */
  envio?: unknown;
  /** Si el envío real fallaría ahora, contando a quiénes llega esta difusión. */
  bloqueo?: BloqueoEnvio | null;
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
      estadoEnvios: () =>
        dataProvider
          .difusion<unknown>({ accion: "estado_envios" })
          .then(leerEstadoEnvios),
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

/**
 * El ritmo de envío de la cuenta: si ya se puede mandar otra difusión y cuántos envíos quedan hoy. Si la
 * función todavía no informa el estado (o falla), `conocido` es false y la pantalla solo explica las reglas.
 */
export const useEstadoEnvios = () => {
  const api = useDifusionApi();
  return useQuery({
    queryKey: CLAVE_ESTADO_ENVIOS,
    queryFn: api.estadoEnvios,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });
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
      // Uno más que el tope de una difusión: alcanza para saber que se pasa (el total lo da el servidor)
      pagination: { page: 1, perPage: TOPE_POR_DIFUSION + 1 },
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

/**
 * Si la empresa tiene un número de WhatsApp conectado (activo). Lo lee cualquier usuario activo de la cuenta
 * (RLS de whatsapp_numeros); `undefined` mientras carga o si no se pudo leer.
 */
export const useNumeroConectado = () =>
  useQuery({
    queryKey: ["whatsapp-numeros", "conectado"],
    staleTime: 5 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      const { count, error } = await getSupabaseClient()
        .from("whatsapp_numeros")
        .select("id", { count: "exact", head: true })
        .eq("activo", true);
      if (error) throw error;
      return (count ?? 0) > 0;
    },
  });
