import { useListContext, type SortPayload } from "ra-core";
import type { ReactNode } from "react";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

import { formatMoneda, formatNumero } from "../domain/format";
import { nivelDeStock, type EstadoStock } from "./logica";
import type { ProductoStock } from "./useStock";

/** Color del relleno de la barra según el estado (los mismos tonos que el Pill). */
const RELLENO: Record<EstadoStock, string> = {
  ok: "bg-success",
  bajo: "bg-warning",
  sin_stock: "bg-destructive",
  sin_control: "bg-muted-foreground",
};

/**
 * Cuánto hay, con su nivel respecto del mínimo: el número grande, una barra (hasta 3 veces el mínimo, con una
 * marca en el mínimo) y debajo «Avisa con N». Sin mínimo no hay barra: no hay con qué comparar.
 */
export const NivelStock = ({ producto }: { producto: ProductoStock }) => {
  if (!producto.controla_stock) {
    return <span className="text-muted-foreground">No se controla</span>;
  }
  const stock = Number(producto.stock_actual ?? 0);
  const minimo = Number(producto.stock_minimo ?? 0);
  const nivel = nivelDeStock(stock, minimo);
  return (
    <span className="inline-flex w-full max-w-40 flex-col gap-1.5 md:items-end">
      <span
        className={cn(
          "font-titulo text-base leading-none font-semibold tabular-nums",
          producto.estado === "sin_stock" && "text-destructive",
          producto.estado === "bajo" && "text-warning-foreground",
        )}
      >
        {formatNumero(stock)}
        <span className="ml-1 font-sans text-xs font-normal text-muted-foreground">
          {Math.abs(stock) === 1 ? "unidad" : "unidades"}
        </span>
      </span>
      {nivel && (
        <span
          aria-hidden
          className="relative block h-1.5 w-full max-w-32 rounded-full bg-muted"
        >
          <span
            className={cn(
              "absolute inset-y-0 left-0 rounded-full",
              RELLENO[producto.estado],
            )}
            style={{ width: `${nivel.relleno * 100}%` }}
          />
          <span
            className="absolute -inset-y-0.5 w-px bg-foreground/50"
            style={{ left: `${nivel.marca * 100}%` }}
          />
        </span>
      )}
      <span className="text-xs text-muted-foreground">
        {minimo > 0 ? `Avisa con ${formatNumero(minimo)}` : "Sin mínimo"}
      </span>
    </span>
  );
};

/** Nombre, códigos (SKU y de barras, en letra de ancho fijo para leerlos sin errores) y precio. */
export const ProductoCelda = ({ producto }: { producto: ProductoStock }) => (
  <span className="block min-w-0">
    <span className="block font-medium break-words">{producto.nombre}</span>
    <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
      {producto.codigo && (
        <span>
          SKU{" "}
          <span className="font-mono text-foreground">{producto.codigo}</span>
        </span>
      )}
      {producto.codigo_barras && (
        <span>
          Cód. barras{" "}
          <span className="font-mono tracking-wide text-foreground">
            {producto.codigo_barras}
          </span>
        </span>
      )}
      <span>{formatMoneda(producto.precio)} c/u</span>
      {!producto.activo && <span>Inactivo</span>}
    </span>
  </span>
);

interface Cifra {
  etiqueta: string;
  valor: string;
  detalle?: string;
  tono?: "peligro" | "aviso" | "exito";
}

const TONO_CIFRA = {
  peligro: "text-destructive",
  aviso: "text-warning-foreground",
  exito: "text-success",
} as const;

/**
 * La franja de arriba: una sola banda dividida (no tarjetas sueltas) con lo que importa de un vistazo. Los
 * números vienen de la base (stock_resumen_general): cuentan todos los productos, no solo la página.
 */
export const FranjaResumen = ({
  total,
  controlados,
  sinStock,
  bajos,
  sinControl,
  valor,
}: {
  total: number;
  controlados: number;
  sinStock: number;
  bajos: number;
  sinControl: number;
  valor: number;
}) => {
  const cifras: Cifra[] = [
    {
      etiqueta: "Con control de stock",
      valor: formatNumero(controlados),
      detalle:
        sinControl > 0
          ? `de ${formatNumero(total)} · ${formatNumero(sinControl)} sin controlar`
          : `de ${formatNumero(total)} productos`,
    },
    {
      etiqueta: "Sin stock",
      valor: formatNumero(sinStock),
      detalle: sinStock > 0 ? "No se pueden vender" : "Ninguno agotado",
      tono: sinStock > 0 ? "peligro" : undefined,
    },
    {
      etiqueta: "Stock bajo",
      valor: formatNumero(bajos),
      detalle: bajos > 0 ? "En el mínimo o menos" : "Nada para reponer",
      tono: bajos > 0 ? "aviso" : sinStock === 0 ? "exito" : undefined,
    },
    {
      etiqueta: "Valor del stock",
      valor: formatMoneda(valor),
      detalle: "A precio de venta",
    },
  ];
  return (
    <dl className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border lg:grid-cols-4">
      {cifras.map((cifra) => (
        <div key={cifra.etiqueta} className="min-w-0 bg-card px-4 py-3">
          <dt className="font-subtitulo text-xs tracking-wide text-muted-foreground uppercase">
            {cifra.etiqueta}
          </dt>
          <dd
            className={cn(
              "mt-1 truncate font-titulo text-xl font-semibold tabular-nums sm:text-2xl",
              cifra.tono && TONO_CIFRA[cifra.tono],
            )}
          >
            {cifra.valor}
          </dd>
          {cifra.detalle && (
            <dd className="mt-0.5 truncate text-xs text-muted-foreground">
              {cifra.detalle}
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
};

const ORDENES: { id: string; etiqueta: string; orden: SortPayload }[] = [
  {
    id: "menos",
    etiqueta: "Menos stock primero",
    orden: { field: "stock_actual", order: "ASC" },
  },
  {
    id: "mas",
    etiqueta: "Más stock primero",
    orden: { field: "stock_actual", order: "DESC" },
  },
  {
    id: "nombre",
    etiqueta: "Nombre (A-Z)",
    orden: { field: "nombre", order: "ASC" },
  },
  {
    id: "valor",
    etiqueta: "Mayor valor",
    orden: { field: "valor", order: "DESC" },
  },
  {
    id: "movimiento",
    etiqueta: "Movido hace poco",
    orden: { field: "ultimo_movimiento", order: "DESC" },
  },
];

/**
 * Orden del listado, también en el celular (donde no hay encabezados que tocar). Si el orden vino de la tabla
 * y no es uno de estos, el selector lo dice en vez de mostrar uno que no es.
 */
export const OrdenStock = (): ReactNode => {
  const { sort, setSort } = useListContext();
  const actual = ORDENES.find(
    (opcion) =>
      opcion.orden.field === sort?.field && opcion.orden.order === sort?.order,
  );
  return (
    <Select
      value={actual?.id ?? "otro"}
      onValueChange={(id) => {
        const elegido = ORDENES.find((opcion) => opcion.id === id);
        if (elegido) setSort(elegido.orden);
      }}
    >
      <SelectTrigger
        aria-label="Ordenar productos"
        className="w-full min-w-48 data-[size=default]:h-10 sm:w-auto"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {!actual && (
          <SelectItem value="otro" disabled>
            Orden: personalizado
          </SelectItem>
        )}
        {ORDENES.map((opcion) => (
          <SelectItem key={opcion.id} value={opcion.id}>
            Orden: {opcion.etiqueta}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};
