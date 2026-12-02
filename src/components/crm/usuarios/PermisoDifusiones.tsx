import { Megaphone } from "lucide-react";
import { useId } from "react";

import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

import {
  MINUTOS_ENTRE_DIFUSIONES,
  TOPE_POR_DIFUSION,
} from "../difusiones/logica";
import { useNumeroConectado } from "../difusiones/useDifusiones";

const QUE_IMPLICA = `Puede mandar difusiones a los clientes: una cada ${MINUTOS_ENTRE_DIFUSIONES} minutos para toda la empresa, hasta ${TOPE_POR_DIFUSION} personas por envío.`;

/**
 * El permiso de difusiones, aparte de los demás módulos para que se vea: un interruptor para los vendedores y
 * una explicación para el administrador (que ya lo tiene). Se guarda como siempre, en `usuarios.modulos`.
 */
export const PermisoDifusiones = ({
  esAdministrador,
  cuentaLoTiene,
  habilitado,
  alCambiar,
}: {
  esAdministrador: boolean;
  /** La cuenta contrató Difusiones. */
  cuentaLoTiene: boolean;
  habilitado: boolean;
  alCambiar: (habilitado: boolean) => void;
}) => {
  const id = useId();
  const numero = useNumeroConectado();
  const sinNumero = numero.data === false;

  // Por qué no se puede habilitar (null = se puede)
  const motivo = !cuentaLoTiene
    ? "La empresa no tiene contratadas las difusiones."
    : sinNumero
      ? "La empresa todavía no tiene un número de WhatsApp conectado."
      : null;

  return (
    <section
      aria-labelledby={`${id}-titulo`}
      className={cn(
        "space-y-2 rounded-md border p-3",
        habilitado && !esAdministrador && "border-primary bg-primary/5",
      )}
    >
      <div className="grid gap-0.5">
        <span
          id={`${id}-titulo`}
          className="flex items-center gap-2 text-sm font-medium"
        >
          <Megaphone className="size-4 shrink-0" aria-hidden />
          Envíos masivos por WhatsApp
        </span>
        <span id={`${id}-detalle`} className="text-xs text-muted-foreground">
          {QUE_IMPLICA}
        </span>
      </div>
      {!esAdministrador && (
        <label
          htmlFor={`${id}-switch`}
          className="flex min-h-10 w-fit cursor-pointer items-center gap-3 text-sm font-medium has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-70"
        >
          <Switch
            id={`${id}-switch`}
            checked={habilitado}
            // Con un motivo no se puede habilitar, pero sí quitar lo que ya tenía
            disabled={!!motivo && !habilitado}
            onCheckedChange={alCambiar}
            aria-labelledby={`${id}-titulo`}
            aria-describedby={`${id}-detalle${motivo ? ` ${id}-motivo` : ""}`}
          />
          {habilitado ? "Habilitado" : "No habilitado"}
        </label>
      )}
      {esAdministrador ? (
        <p className="text-xs text-muted-foreground">
          {motivo
            ? motivo
            : "Los administradores ya pueden enviar difusiones: no hace falta habilitarlo."}
        </p>
      ) : (
        motivo && (
          <p id={`${id}-motivo`} className="text-xs text-warning-foreground">
            {motivo}
            {habilitado
              ? " Lo tiene habilitado, pero no va a poder enviar."
              : ""}
          </p>
        )
      )}
    </section>
  );
};
