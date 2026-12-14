import { useGetList, useNotify, useUpdate } from "ra-core";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import type {
  Pedido,
  PedidoHistorial as RegistroHistorial,
} from "../domain/types";
import { useUsuarios } from "../shared/useUsuarios";
import { formatDuracion, tiemposDelPedido } from "./tiempos";

const NADIE = "__nadie";

const ElegirPersona = ({
  etiqueta,
  valor,
  guardando,
  alElegir,
}: {
  etiqueta: string;
  valor: string | null | undefined;
  guardando: boolean;
  alElegir: (id: string | null) => void;
}) => {
  const { opcionesActivas, opcionesTodas } = useUsuarios();
  // Quien ya estaba y se desactivó se sigue viendo; para elegir, solo los activos
  const actual = opcionesTodas.find((opcion) => opcion.id === valor);
  const opciones =
    actual && !opcionesActivas.some((opcion) => opcion.id === actual.id)
      ? [actual, ...opcionesActivas]
      : opcionesActivas;

  return (
    <div className="min-w-0 space-y-1">
      <span className="text-xs text-muted-foreground">{etiqueta}</span>
      <Select
        value={valor ?? NADIE}
        disabled={guardando}
        onValueChange={(nuevo) => alElegir(nuevo === NADIE ? null : nuevo)}
      >
        <SelectTrigger aria-label={etiqueta} className="min-h-10 w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NADIE}>Sin asignar</SelectItem>
          {opciones.map((opcion) => (
            <SelectItem key={opcion.id} value={opcion.id}>
              {opcion.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};

/**
 * Quién arma y quién reparte el pedido (se completan solos al pasarlo a «En
 * preparación» y «En camino», y se pueden cambiar) y cuánto tardó cada paso.
 */
export const EquipoPedido = ({
  pedido,
  alCambiar,
}: {
  pedido: Pedido;
  alCambiar: () => void;
}) => {
  const notify = useNotify();
  const [actualizar, { isPending }] = useUpdate();
  // Mismos parámetros que PedidoHistorial: comparten la consulta
  const { data: historial } = useGetList<RegistroHistorial>(
    "pedido_historial",
    {
      pagination: { page: 1, perPage: 100 },
      sort: { field: "fecha", order: "DESC" },
      filter: { pedido_id: pedido.id },
    },
  );

  const guardar = (campo: "armado_por" | "repartidor_id", id: string | null) =>
    actualizar(
      "pedidos",
      { id: pedido.id, data: { [campo]: id }, previousData: pedido },
      {
        mutationMode: "pessimistic",
        onSuccess: alCambiar,
        onError: (error) =>
          notify(
            error instanceof Error && error.message
              ? error.message
              : "No se pudo guardar",
            { type: "error" },
          ),
      },
    );

  const tiempos = tiemposDelPedido(
    historial ?? [],
    pedido.creado_en,
    pedido.entregado_en,
  );
  const lineas: [string, number | null][] = [
    ["Espera hasta armarlo", tiempos.espera],
    ["Armado", tiempos.armado],
    ["Entrega", tiempos.entrega],
    ["Total", tiempos.total],
  ];
  const conTiempos = lineas.filter(([, valor]) => valor !== null);

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <ElegirPersona
          etiqueta="Armado por"
          valor={pedido.armado_por}
          guardando={isPending}
          alElegir={(id) => guardar("armado_por", id)}
        />
        <ElegirPersona
          etiqueta="Repartidor"
          valor={pedido.repartidor_id}
          guardando={isPending}
          alElegir={(id) => guardar("repartidor_id", id)}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Se completan solos: quien pasa el pedido a «En preparación» queda como
        armador y quien lo pasa a «En camino», como repartidor. Podés cambiarlos
        acá.
      </p>
      {conTiempos.length > 0 && (
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
          {conTiempos.map(([etiqueta, valor]) => (
            <div key={etiqueta}>
              <dt className="inline text-muted-foreground">{etiqueta}: </dt>
              <dd className="inline font-medium tabular-nums">
                {formatDuracion(valor as number)}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
};
