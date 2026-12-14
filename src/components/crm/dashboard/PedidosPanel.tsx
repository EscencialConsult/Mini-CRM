import type { CSSProperties } from "react";
import { Link } from "react-router";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { formatNumero, plural } from "../domain/format";
import type { PanelPedidos, PersonaPedidos } from "../domain/types";
import { Cargando } from "../shared/Cargando";
import { formatDuracion } from "../pedidos/tiempos";
import { ChartCard } from "./ChartCard";
import type { RangoFechas } from "./periodos";
import { usePedidosPanel } from "./usePanel";

const alto = (porcentaje: number): CSSProperties =>
  ({ "--alto": `${porcentaje}%` }) as CSSProperties;

const horaTexto = (hora: number) => `${String(hora).padStart(2, "0")}:00`;

const tiempo = (segundos: number | null) =>
  segundos === null ? "—" : formatDuracion(segundos * 1000);

/** El listado de pedidos con ese filtro puesto (lo mismo que elegirlo a mano). */
const rutaPedidos = (filtro: Record<string, string>) =>
  `/pedidos?filter=${encodeURIComponent(JSON.stringify(filtro))}`;

/** Un contador que lleva a los pedidos que cuenta. */
const Cifra = ({
  etiqueta,
  valor,
  ruta,
}: {
  etiqueta: string;
  valor: string;
  ruta: string;
}) => (
  <Link
    to={ruta}
    className="block min-h-10 min-w-0 rounded-md p-2 hover:bg-muted/60"
  >
    <dt className="text-xs text-muted-foreground">{etiqueta}</dt>
    <dd className="font-titulo text-2xl font-semibold tabular-nums">{valor}</dd>
  </Link>
);

const GraficoPorHora = ({ datos }: { datos: PanelPedidos["por_hora"] }) => {
  const maximo = Math.max(0, ...datos.map((dato) => dato.pedidos));
  const pico = datos.find((dato) => dato.pedidos === maximo);
  if (maximo === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        No hubo pedidos en este período.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        Hora pico:{" "}
        <span className="font-medium text-foreground">
          {horaTexto(pico?.hora ?? 0)} a{" "}
          {horaTexto(((pico?.hora ?? 0) + 1) % 24)}
        </span>{" "}
        ({plural(maximo, "pedido", "pedidos")})
      </p>
      <ol
        className="flex h-40 items-end gap-0.5 sm:gap-1"
        aria-label="Pedidos por hora del día"
      >
        {datos.map((dato) => (
          <li
            key={dato.hora}
            className="flex h-full min-w-0 flex-1 flex-col justify-end"
            title={`${horaTexto(dato.hora)}: ${plural(dato.pedidos, "pedido", "pedidos")}`}
          >
            <div
              className={`h-(--alto) w-full rounded-t-[3px] ${dato.pedidos === maximo ? "bg-primary" : "bg-primary/40"}`}
              style={alto((dato.pedidos / maximo) * 100)}
            />
          </li>
        ))}
      </ol>
      <div
        aria-hidden
        className="flex justify-between text-xs text-muted-foreground tabular-nums"
      >
        {[0, 6, 12, 18, 23].map((hora) => (
          <span key={hora}>{hora}h</span>
        ))}
      </div>
    </div>
  );
};

const TablaPorHora = ({ datos }: { datos: PanelPedidos["por_hora"] }) => (
  <Table>
    <TableHeader>
      <TableRow>
        <TableHead>Hora</TableHead>
        <TableHead className="text-right">Pedidos</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      {datos
        .filter((dato) => dato.pedidos > 0)
        .map((dato) => (
          <TableRow key={dato.hora}>
            <TableCell>{horaTexto(dato.hora)}</TableCell>
            <TableCell className="text-right tabular-nums">
              {formatNumero(dato.pedidos)}
            </TableCell>
          </TableRow>
        ))}
    </TableBody>
  </Table>
);

const TablaPersonas = ({
  titulo,
  columnaTiempo,
  personas,
}: {
  titulo: string;
  columnaTiempo: string;
  personas: PersonaPedidos[];
}) => (
  <div className="space-y-2">
    <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
      {titulo}
    </h3>
    {personas.length === 0 ? (
      <p className="text-sm text-muted-foreground">
        Todavía sin datos: se completa cuando alguien pasa un pedido de estado o
        se lo asigna.
      </p>
    ) : (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Persona</TableHead>
            <TableHead className="text-right">Pedidos</TableHead>
            <TableHead className="text-right">{columnaTiempo}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {personas.map((persona) => (
            <TableRow key={persona.usuario_id}>
              <TableCell>{persona.nombre}</TableCell>
              <TableCell className="text-right tabular-nums">
                {formatNumero(persona.pedidos)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {tiempo(persona.segundos_promedio)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    )}
  </div>
);

/**
 * Pedidos: lo que está en curso ahora, a qué hora entran (para ver el pico),
 * cuánto tarda cada paso y cuánto hace cada persona del equipo.
 */
export const PedidosPanel = ({ rango }: { rango: RangoFechas }) => {
  const { data, isPending, error } = usePedidosPanel(rango);

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Pedidos en curso</CardTitle>
          <p className="text-sm text-muted-foreground">
            Lo que hay ahora mismo, sin importar el período. Tocá un número para
            ver esos pedidos.
          </p>
        </CardHeader>
        <CardContent>
          {isPending ? (
            <Cargando compacto etiqueta="Cargando pedidos" className="h-16" />
          ) : error || !data ? (
            <p role="alert" className="text-sm text-destructive">
              No se pudieron cargar los pedidos.
            </p>
          ) : (
            <dl className="grid grid-cols-3 gap-2">
              <Cifra
                etiqueta="Nuevos"
                valor={formatNumero(data.en_curso.nuevo)}
                ruta={rutaPedidos({ estado: "nuevo" })}
              />
              <Cifra
                etiqueta="En preparación"
                valor={formatNumero(data.en_curso.en_preparacion)}
                ruta={rutaPedidos({ estado: "en_preparacion" })}
              />
              <Cifra
                etiqueta="En camino o listos"
                valor={formatNumero(data.en_curso.salida)}
                ruta={rutaPedidos({
                  "estado@in": "(en_camino,listo_para_retirar)",
                })}
              />
            </dl>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard
          titulo="Pedidos por hora"
          descripcion="A qué hora entran los pedidos en el período elegido."
          isPending={isPending}
          error={error}
          grafico={data && <GraficoPorHora datos={data.por_hora} />}
          tabla={data && <TablaPorHora datos={data.por_hora} />}
        />
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Equipo</CardTitle>
            <p className="text-sm text-muted-foreground">
              Cuánto tardan los pedidos del período elegido y quién los armó o
              repartió.
            </p>
            {data && (
              <dl className="flex flex-wrap gap-x-5 gap-y-1 pt-1 text-sm">
                {[
                  ["Hasta empezar a armarlo", data.promedios.espera],
                  ["Armado", data.promedios.armado],
                  ["Total hasta entregarlo", data.promedios.total],
                ].map(([etiqueta, segundos]) => (
                  <div key={etiqueta as string}>
                    <dt className="inline text-muted-foreground">
                      {etiqueta as string}:{" "}
                    </dt>
                    <dd className="inline font-medium tabular-nums">
                      {tiempo(segundos as number | null)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </CardHeader>
          <CardContent className="space-y-5">
            {isPending ? (
              <Cargando compacto etiqueta="Cargando equipo" className="h-24" />
            ) : data ? (
              <>
                <TablaPersonas
                  titulo="Armado"
                  columnaTiempo="Tiempo de armado"
                  personas={data.armado}
                />
                <TablaPersonas
                  titulo="Reparto"
                  columnaTiempo="Tiempo de entrega"
                  personas={data.reparto}
                />
              </>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};
