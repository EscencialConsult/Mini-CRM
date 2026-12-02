import { Download } from "lucide-react";
import {
  downloadCSV,
  useDataProvider,
  useListContext,
  useNotify,
} from "ra-core";
import { useState } from "react";

import { Button } from "@/components/ui/button";

import { aIsoFecha, formatFecha, formatMoneda, hoyIso } from "../domain/format";
import type { Oportunidad } from "../domain/types";
import { useModulos } from "../providers/authProvider";
import { CrmList, type ColumnaLista } from "../shared/CrmList";
import { celdaCsv } from "../shared/csv";
import { traerTodo } from "../shared/traerTodo";

const columnas: ColumnaLista<Oportunidad>[] = [
  {
    id: "producto",
    encabezado: "Venta",
    orden: "producto_servicio",
    celda: (venta) => (
      <span className="block">
        {venta.producto_servicio}
        {venta.pedido_id && (
          <span className="block text-xs font-normal text-muted-foreground">
            Del pedido #{venta.pedido_id}
          </span>
        )}
      </span>
    ),
  },
  {
    id: "cliente",
    encabezado: "Cliente",
    orden: "cliente_nombre",
    etiquetaTarjeta: "Cliente",
    celda: (venta) => venta.cliente_nombre,
  },
  {
    id: "cierre",
    encabezado: "Cierre",
    orden: "fecha_cierre",
    etiquetaTarjeta: "Cierre",
    celda: (venta) => formatFecha(venta.fecha_cierre),
  },
  {
    id: "canal",
    encabezado: "Canal",
    orden: "canal_nombre",
    etiquetaTarjeta: "Canal",
    celda: (venta) => venta.canal_nombre ?? "—",
  },
  {
    id: "responsables",
    encabezado: "Responsables",
    orden: "asignado_nombre",
    etiquetaTarjeta: "Responsables",
    celda: (venta) => venta.asignado_nombre ?? "Sin asignar",
  },
  {
    id: "importe",
    encabezado: "Importe",
    orden: "importe_estimado",
    alinear: "derecha",
    etiquetaTarjeta: "Importe",
    celda: (venta) => formatMoneda(venta.importe_estimado),
  },
];

// Excel en español abre bien el CSV con punto y coma y coma decimal
const SEPARADOR = ";";

const COLUMNAS_CSV: [string, (venta: Oportunidad) => unknown][] = [
  ["Fecha de cierre", (venta) => venta.fecha_cierre],
  ["Cliente", (venta) => venta.cliente_nombre],
  [
    "Productos",
    (venta) =>
      (venta.productos ?? [])
        .map(
          (linea) =>
            `${linea.cantidad} x ${linea.nombre ?? "Producto"}${
              linea.descuento ? ` (-${linea.descuento} %)` : ""
            }`,
        )
        .join(" | "),
  ],
  ["Importe", (venta) => Number(venta.importe_estimado)],
  ["Canal", (venta) => venta.canal_nombre],
  ["Responsables", (venta) => venta.asignado_nombre],
  // En la fecha de Argentina: slice(0, 10) tomaba la de UTC (una venta de las 22 h caía al día siguiente)
  [
    "Fecha de alta",
    (venta) => (venta.creado_en ? aIsoFecha(new Date(venta.creado_en)) : ""),
  ],
];

const aCsv = (ventas: Oportunidad[]): string =>
  [
    COLUMNAS_CSV.map(([titulo]) => titulo).join(SEPARADOR),
    ...ventas.map((venta) =>
      COLUMNAS_CSV.map(([, valor]) => celdaCsv(valor(venta))).join(SEPARADOR),
    ),
  ].join("\r\n");

/**
 * Descarga las ventas del listado (con filtros, búsqueda y orden) en CSV. Se piden de a 1.000 (traerTodo): un
 * solo pedido grande se cortaba en silencio en 1.000 filas.
 */
const ExportarCsv = ({ filtro }: { filtro: Record<string, unknown> }) => {
  const { filterValues, sort, total } = useListContext<Oportunidad>();
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const [exportando, setExportando] = useState(false);

  const exportar = async () => {
    setExportando(true);
    try {
      const ventas = await traerTodo<Oportunidad>(dataProvider, "ventas", {
        sort,
        filter: { ...filterValues, ...filtro },
      });
      // Con BOM: sin él, Excel en Windows lee el UTF-8 como ANSI («GÃ³mez»)
      downloadCSV(
        String.fromCharCode(0xfeff) + aCsv(ventas),
        `ventas-${hoyIso()}`,
      );
    } catch {
      notify("No se pudo exportar el listado", { type: "error" });
    } finally {
      setExportando(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      loading={exportando}
      disabled={!total}
      onClick={() => void exportar()}
    >
      <Download />
      Exportar CSV
    </Button>
  );
};

/** Ventas ganadas con los filtros de la sección; se abren en el Tablero. */
export const VentasListado = ({
  filtro,
}: {
  filtro: Record<string, unknown>;
}) => {
  const { tiene } = useModulos();

  return (
    <CrmList<Oportunidad>
      resource="ventas"
      sort={{ field: "fecha_cierre", order: "DESC" }}
      filter={filtro}
      buscar="Buscar por producto o cliente"
      acciones={<ExportarCsv filtro={filtro} />}
      columnas={columnas}
      tituloFila={(venta) => venta.producto_servicio}
      // Sin Tablero no se edita: la fila no abre nada. Una venta de pedido se
      // abre de solo lectura, con el enlace al pedido
      hrefDe={
        tiene("oportunidades")
          ? (venta) => `/oportunidades/${venta.id}`
          : undefined
      }
      vacio="No hay ventas ganadas con estos filtros."
    />
  );
};
