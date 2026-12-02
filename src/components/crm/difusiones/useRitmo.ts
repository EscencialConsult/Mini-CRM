import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { formatHora } from "../domain/format";
import {
  cuentaRegresiva,
  msParaPoderEnviar,
  TOPE_DIARIO,
  TOPE_POR_DIFUSION,
} from "./logica";
import {
  CLAVE_ESTADO_ENVIOS,
  leerEstadoEnvios,
  useEstadoEnvios,
  type EstadoEnvios,
} from "./useDifusiones";

/** La hora actual, que avanza de a un segundo solo mientras `activo` (la cuenta regresiva). */
const useAhora = (activo: boolean) => {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    if (!activo) return;
    setAhora(Date.now());
    const reloj = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(reloj);
  }, [activo]);
  return ahora;
};

export interface Ritmo {
  /** El servidor informó el estado (si no, solo se explican las reglas). */
  conocido: boolean;
  /** Ya se puede enviar otra difusión (si no se sabe, true: el servidor decide al enviar). */
  puedeEnviar: boolean;
  disponibleEn: string | null;
  /** «14:35» y «12:05» mientras hay que esperar. */
  hora: string;
  faltan: string;
  restantesHoy: number | null;
  topeDiario: number;
  topePorEnvio: number;
  /** Lo que trajo una simulación (`envio`): queda como el estado actual. */
  actualizar: (crudo: unknown) => void;
  /** Lo que respondió el servidor al rechazar por apuro (429 too_soon): se espera hasta esa hora. */
  esperarHasta: (iso: string | null | undefined) => void;
  refrescar: () => void;
}

/** El ritmo de envío con la cuenta regresiva andando. */
export const useRitmo = (): Ritmo => {
  const queryClient = useQueryClient();
  const estado = useEstadoEnvios();
  const datos = estado.data;
  const disponibleEn = datos?.proxima_disponible_en ?? null;
  const [esperando, setEsperando] = useState(
    () => msParaPoderEnviar(disponibleEn, Date.now()) > 0,
  );
  const ahora = useAhora(esperando);
  const ms = msParaPoderEnviar(disponibleEn, ahora);
  const { refetch } = estado;

  useEffect(() => {
    setEsperando(msParaPoderEnviar(disponibleEn, Date.now()) > 0);
  }, [disponibleEn]);

  // Al llegar a cero se vuelve a preguntar: puede que alguien haya enviado mientras tanto
  const estabaEsperando = useRef(false);
  useEffect(() => {
    if (ms > 0) {
      estabaEsperando.current = true;
      return;
    }
    if (estabaEsperando.current) {
      estabaEsperando.current = false;
      setEsperando(false);
      void refetch();
    }
  }, [ms, refetch]);

  const esperarHasta = useCallback(
    (iso: string | null | undefined) => {
      if (iso && Number.isFinite(Date.parse(iso))) {
        queryClient.setQueryData<EstadoEnvios>(
          CLAVE_ESTADO_ENVIOS,
          (previo) => ({
            ...leerEstadoEnvios(previo),
            proxima_disponible_en: iso,
          }),
        );
      }
      void refetch();
    },
    [queryClient, refetch],
  );

  const actualizar = useCallback(
    (crudo: unknown) => {
      if (crudo && typeof crudo === "object") {
        queryClient.setQueryData(CLAVE_ESTADO_ENVIOS, leerEstadoEnvios(crudo));
      }
    },
    [queryClient],
  );

  return {
    conocido: !!datos,
    puedeEnviar: ms === 0,
    disponibleEn,
    hora: formatHora(disponibleEn),
    faltan: cuentaRegresiva(ms),
    restantesHoy: datos?.restantes_24h ?? null,
    topeDiario: datos?.tope_diario ?? TOPE_DIARIO,
    topePorEnvio: datos?.tope_por_envio ?? TOPE_POR_DIFUSION,
    actualizar,
    esperarHasta,
    refrescar: () => void refetch(),
  };
};
