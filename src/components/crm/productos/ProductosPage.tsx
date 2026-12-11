import { Plus, Upload } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";

import { formatMoneda, formatNumero } from "../domain/format";
import { EtiquetasCliente } from "../etiquetas/EtiquetaChip";
import { useEtiquetas } from "../etiquetas/useEtiquetas";
import type { Producto } from "../domain/types";
import { useEsAdministrador } from "../providers/authProvider";
import { Pill } from "../shared/badges";
import { CrmList, type ColumnaLista } from "../shared/CrmList";
import { ESTADOS_STOCK, type EstadoStock } from "../stock/logica";
import { useStockPorProducto } from "../stock/useStockPorProducto";
import { FilterSelect } from "../shared/ListControls";
import { useCloseRecord, useRecordRoute } from "../shared/useRecordRoute";
import { ImportarProductosDialog } from "./importacion/ImportarProductosDialog";
import { ProductoFormDialog } from "./ProductoFormDialog";

const ESTADOS_PRODUCTO = [
  { id: "true", name: "Activos" },
  { id: "false", name: "Inactivos" },
];

const columnas: ColumnaLista<Producto>[] = [
  {
    id: "nombre",
    encabezado: "Producto",
    orden: "nombre",
    celda: (producto) => (
      <span className="block">
        {producto.nombre}
        {producto.descripcion && (
          <span className="block truncate text-xs font-normal text-muted-foreground">
            {producto.descripcion}
          </span>
        )}
      </span>
    ),
  },
  {
    id: "codigo",
    encabezado: "Código",
    etiquetaTarjeta: "Código",
    // El de barras, o si no hay, el interno
    celda: (producto) =>
      producto.codigo_barras || producto.codigo ? (
        <span className="tabular-nums">
          {producto.codigo_barras || producto.codigo}
        </span>
      ) : (
        <span className="text-muted-foreground">Sin código</span>
      ),
  },
  {
    id: "precio",
    encabezado: "Precio de lista",
    orden: "precio",
    alinear: "derecha",
    etiquetaTarjeta: "Precio de lista",
    celda: (producto) => formatMoneda(producto.precio),
  },
  {
    id: "etiquetas",
    encabezado: "Etiquetas",
    etiquetaTarjeta: "Etiquetas",
    celda: (producto) =>
      producto.etiquetas?.length ? (
        <EtiquetasCliente ids={producto.etiquetas} maximo={2} />
      ) : (
        <span className="text-muted-foreground">Sin etiquetas</span>
      ),
  },
  {
    id: "activo",
    encabezado: "Estado",
    orden: "activo",
    etiquetaTarjeta: "Estado",
    celda: (producto) =>
      producto.activo ? (
        <Pill tono="exito">Activo</Pill>
      ) : (
        <Pill>Inactivo</Pill>
      ),
  },
  {
    id: "oportunidades",
    encabezado: "Oportunidades",
    orden: "oportunidades",
    alinear: "derecha",
    etiquetaTarjeta: "Oportunidades",
    celda: (producto) => formatNumero(producto.oportunidades ?? 0),
  },
  {
    id: "pedidos",
    encabezado: "Pedidos",
    orden: "pedidos",
    alinear: "derecha",
    etiquetaTarjeta: "Pedidos",
    celda: (producto) => formatNumero(producto.pedidos ?? 0),
  },
];

/** Cuánto hay del producto y cómo está, si la cuenta controla su stock (módulo Stock). */
const CeldaStock = ({ producto }: { producto: Producto }) => {
  const { porId, cargando } = useStockPorProducto();
  const fila = porId.get(producto.id);
  if (cargando) return <span className="text-muted-foreground">…</span>;
  if (!fila) return <span className="text-muted-foreground">Sin control</span>;
  const estado = ESTADOS_STOCK[fila.estado as EstadoStock] ?? ESTADOS_STOCK.ok;
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-x-2">
      <span className="font-medium tabular-nums">
        {formatNumero(fila.stock_actual ?? 0)}
      </span>
      <Pill tono={estado.tono}>{estado.etiqueta}</Pill>
    </span>
  );
};

/** Catálogo de productos (módulo Productos): precio de lista, altas y bajas. */
export const ProductosPage = () => {
  const ruta = useRecordRoute("productos");
  const cerrar = useCloseRecord("productos");
  const esAdministrador = useEsAdministrador();
  const [importando, setImportando] = useState(false);
  // Con el módulo Stock, el catálogo muestra cuánto hay de cada producto
  const { habilitado: conStock } = useStockPorProducto();
  const { etiquetas } = useEtiquetas();
  const opcionesEtiqueta = etiquetas.map((etiqueta) => ({
    id: String(etiqueta.id),
    name: etiqueta.nombre,
  }));
  const columnasVisibles: ColumnaLista<Producto>[] = conStock
    ? [
        ...columnas.slice(0, 3),
        {
          id: "stock",
          encabezado: "Stock",
          alinear: "derecha",
          etiquetaTarjeta: "Stock",
          celda: (producto) => <CeldaStock producto={producto} />,
        },
        ...columnas.slice(3),
      ]
    : columnas;

  return (
    <>
      <CrmList<Producto>
        resource="productos"
        titulo="Productos"
        sort={{ field: "nombre", order: "ASC" }}
        buscar="Buscar por nombre, descripción, código o etiqueta"
        filtros={
          <>
            <FilterSelect
              source="activo"
              etiqueta="Estado"
              opciones={ESTADOS_PRODUCTO}
              convertir={(id) => id === "true"}
            />
            {opcionesEtiqueta.length > 0 && (
              <FilterSelect
                source="etiquetas"
                etiqueta="Etiqueta"
                opciones={opcionesEtiqueta}
                todas="Todas"
                convertir={Number}
              />
            )}
          </>
        }
        acciones={
          <>
            {esAdministrador && (
              <Button
                variant="outline"
                className="min-h-10"
                onClick={() => setImportando(true)}
              >
                <Upload />
                Cargar desde un archivo
              </Button>
            )}
            <Button asChild className="min-h-10">
              <Link to="/productos/create">
                <Plus />
                Nuevo producto
              </Link>
            </Button>
          </>
        }
        columnas={columnasVisibles}
        tituloFila={(producto) => producto.nombre}
        hrefDe={(producto) => `/productos/${producto.id}`}
        vacio="Todavía no hay productos. Creá el primero con “Nuevo producto”."
      />
      {importando && esAdministrador && (
        <ImportarProductosDialog onClose={() => setImportando(false)} />
      )}
      {ruta.mode === "create" && <ProductoFormDialog onClose={cerrar} />}
      {ruta.mode === "edit" && (
        <ProductoFormDialog key={ruta.id} id={ruta.id} onClose={cerrar} />
      )}
    </>
  );
};
