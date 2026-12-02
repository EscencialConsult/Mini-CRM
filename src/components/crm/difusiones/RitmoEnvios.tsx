import { Clock, ShieldAlert } from "lucide-react";

import { cn } from "@/lib/utils";

import { formatNumero } from "../domain/format";
import {
  MINUTOS_ENTRE_DIFUSIONES,
  TOPE_DIARIO,
  TOPE_POR_DIFUSION,
} from "./logica";
import { useNumeroConectado } from "./useDifusiones";
import { useRitmo, type Ritmo } from "./useRitmo";

/** «Próxima difusión disponible a las 14:35 (faltan 12:05)» o «Podés enviar ahora». */
export const EstadoRitmo = ({
  ritmo,
  className,
}: {
  ritmo: Ritmo;
  className?: string;
}) => {
  if (!ritmo.conocido) return null;
  return (
    <p className={cn("flex flex-wrap items-center gap-x-4 gap-y-1", className)}>
      <span className="inline-flex items-center gap-2 font-medium">
        <Clock className="size-4 shrink-0" aria-hidden />
        {ritmo.puedeEnviar ? (
          <span className="text-success">Podés enviar ahora</span>
        ) : (
          <span>
            Próxima difusión disponible a las {ritmo.hora}{" "}
            {/* Los segundos no se anuncian: el lector de pantalla repetiría la frase cada segundo */}
            <span
              aria-hidden
              className="font-normal text-muted-foreground tabular-nums"
            >
              (faltan {ritmo.faltan})
            </span>
          </span>
        )}
      </span>
      {ritmo.restantesHoy !== null && (
        <span
          className={cn(
            "text-muted-foreground",
            ritmo.restantesHoy === 0 && "text-destructive",
          )}
        >
          Hoy quedan {formatNumero(Math.max(0, ritmo.restantesHoy))} envíos de{" "}
          {formatNumero(ritmo.topeDiario)}
          <span className="sr-only"> (se cuentan las últimas 24 horas)</span>
        </span>
      )}
    </p>
  );
};

/** El recordatorio para quien envía: a quién mandarle y por qué importa. */
export const RecordatorioConsentimiento = ({
  className,
}: {
  className?: string;
}) => (
  <p
    className={cn(
      "flex items-start gap-2 text-sm text-warning-foreground",
      className,
    )}
  >
    <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
    Mandá solo a quienes aceptaron recibir mensajes; si muchos te bloquean o
    reportan, Meta puede bloquear el número.
  </p>
);

/** Arriba de la pantalla de Difusiones: si se puede enviar, lo que queda del día y las reglas. */
export const PanelRitmo = () => {
  const ritmo = useRitmo();
  const numero = useNumeroConectado();
  return (
    <section
      aria-label="Ritmo de envío"
      className="mb-4 space-y-2 rounded-lg border bg-card px-4 py-3 text-sm"
    >
      {numero.data === false ? (
        <p className="font-medium text-destructive">
          No hay número conectado: la empresa todavía no tiene un número de
          WhatsApp para enviar. Avisale al administrador.
        </p>
      ) : (
        <EstadoRitmo ritmo={ritmo} />
      )}
      <p className="text-muted-foreground">
        Para cuidar el número: entre una difusión y la siguiente pasan{" "}
        {MINUTOS_ENTRE_DIFUSIONES} minutos, cada una llega a {TOPE_POR_DIFUSION}{" "}
        personas como máximo y por día se pueden mandar{" "}
        {formatNumero(TOPE_DIARIO)} mensajes cada 24 horas.
      </p>
      <RecordatorioConsentimiento />
    </section>
  );
};
