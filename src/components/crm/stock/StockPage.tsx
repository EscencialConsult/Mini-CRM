import { History, PackagePlus, Settings2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { formatFecha, formatMoneda, formatNumero } from "../domain/format";
import { Pill } from "../shared/badges";
import {
  CrmList,
  type ColumnaLista,
  type PestanaLista,
} from "../shared/CrmList";
import {
  ConfigurarDialog,
  HistorialDialog,
  MovimientoDialog,
} from "./Dialogos";
import { ESTADOS_STOCK, textoUnidades } from "./logica";
import { useResumenGeneral, type ProductoStock } from "./useStock";

type Dialogo = {
  tipo: "movimiento" | "configurar" | "historial";
  producto: ProductoStock;
} | null;

const PESTANAS: PestanaLista[] = [
  {
    id: "todos",
    etiqueta: "Todos",
    filtro: {},
    orden: { field: "nombre", order: "ASC" },
  },
  {
    id: "reponer",
    etiqueta: "Para reponer",
    // Un producto inactivo (discontinuado) no avisa para siempre
    filtro: { "estado@in": "(bajo,sin_stock)", activo: true },
    orden: { field: "stock_actual", order: "ASC" },
    vacio: "No hay productos para reponer. Todo en orden.",
  },
  {
    id: "sin_control",
    etiqueta: "Sin control",
    filtro: { estado: "sin_control" },
    orden: { field: "nombre", order: "ASC" },
    vacio: "Ya controlás el stock de todos tus productos.",
  },
];

/** Los botones de una fila (tabla y tarjeta móvil). */
const AccionesFila = ({
  producto,
  abrir,
}: {
  producto: ProductoStock;
  abrir: (dialogo: Dialogo) => void;
}) =>
  producto.controla_stock ? (
    <span className="flex items-center justify-end gap-2">
      <Button
        className="min-h-10"
        aria-label={`Registrar un movimiento de ${producto.nombre}`}
        onClick={() => abrir({ tipo: "movimiento", producto })}
      >
        <PackagePlus />
        Registrar
      </Button>
      <Button
        className="min-h-10"
        variant="outline"
        aria-label={`Ver el historial de ${producto.nombre}`}
        title="Historial"
        onClick={() => abrir({ tipo: "historial", producto })}
      >
        <History />
      </Button>
      <Button
        className="min-h-10"
        variant="ghost"
        aria-label={`Configurar el stock de ${producto.nombre}`}
        onClick={() => abrir({ tipo: "configurar", producto })}
      >
        <Settings2 />
      </Button>
    </span>
  ) : (
    <Button
      className="min-h-10"
      variant="outline"
      aria-label={`Controlar el stock de ${producto.nombre}`}
      onClick={() => abrir({ tipo: "configurar", producto })}
    >
      Controlar stock
    </Button>
  );

const crearColumnas = (
  abrir: (dialogo: Dialogo) => void,
): ColumnaLista<ProductoStock>[] => [
  {
    id: "nombre",
    encabezado: "Producto",
    orden: "nombre",
    celda: (p) => (
      <span className="block">
        {p.nombre}
        <span className="block text-xs font-normal text-muted-foreground">
          {formatMoneda(p.precio)}
          {!p.activo && " · inactivo"}
        </span>
      </span>
    ),
  },
  {
    id: "stock",
    encabezado: "Stock",
    orden: "stock_actual",
    alinear: "derecha",
    etiquetaTarjeta: "Stock",
    celda: (p) =>
      p.controla_stock ? (
        <span
          className={cn(
            "font-medium tabular-nums",
            p.estado === "sin_stock" && "text-destructive",
            p.estado === "bajo" && "text-warning-foreground",
          )}
        >
          {formatNumero(p.stock_actual ?? 0)}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "minimo",
    encabezado: "Avisar con",
    alinear: "derecha",
    etiquetaTarjeta: "Avisar con",
    celda: (p) =>
      p.controla_stock && p.stock_minimo > 0 ? (
        textoUnidades(p.stock_minimo)
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "estado",
    encabezado: "Estado",
    etiquetaTarjeta: "Estado",
    celda: (p) => {
      const e = ESTADOS_STOCK[p.estado] ?? ESTADOS_STOCK.sin_control;
      return <Pill tono={e.tono}>{e.etiqueta}</Pill>;
    },
  },
  {
    id: "valor",
    encabezado: "Valor",
    orden: "valor",
    alinear: "derecha",
    etiquetaTarjeta: "Valor",
    celda: (p) =>
      p.controla_stock ? (
        formatMoneda(Math.max(0, p.valor ?? 0))
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "ultimo",
    encabezado: "Último movimiento",
    orden: "ultimo_movimiento",
    etiquetaTarjeta: "Último movimiento",
    celda: (p) =>
      p.ultimo_movimiento ? (
        formatFecha(p.ultimo_movimiento)
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "acciones",
    encabezado: "",
    etiquetaTarjeta: "",
    alinear: "derecha",
    celda: (p) => <AccionesFila producto={p} abrir={abrir} />,
  },
];

/** Los números de arriba, o una guía si todavía no se controla nada. */
const Encabezado = () => {
  const r = useResumenGeneral();
  if (r.isPending) return null;
  if (r.total > 0 && r.controlados === 0) {
    return (
      <div className="mb-4 rounded-xl border bg-card p-5">
        <p className="font-medium">Empezá a controlar tu stock</p>
        <ol className="mt-3 grid gap-3 text-sm text-muted-foreground sm:grid-cols-3">
          <li>
            <span className="font-medium text-foreground">
              1. Elegí los productos.
            </span>{" "}
            Tocá «Controlar stock» e indicá cuántas unidades tenés hoy.
          </li>
          <li>
            <span className="font-medium text-foreground">
              2. Vendé como siempre.
            </span>{" "}
            Cuando una venta se gana o un pedido se entrega, el stock se
            descuenta solo.
          </li>
          <li>
            <span className="font-medium text-foreground">
              3. Anotá lo que entra.
            </span>{" "}
            Compras, roturas y recuentos desde «Registrar». Te avisamos cuando
            haya que reponer.
          </li>
        </ol>
      </div>
    );
  }
  if (r.controlados === 0) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
      <span>
        <span className="font-medium tabular-nums">{r.controlados}</span>{" "}
        {r.controlados === 1
          ? "producto con stock controlado"
          : "productos con stock controlado"}
      </span>
      {r.sinStock > 0 && <Pill tono="peligro">{r.sinStock} sin stock</Pill>}
      {r.bajos > 0 && <Pill tono="aviso">{r.bajos} con stock bajo</Pill>}
      {r.sinStock === 0 && r.bajos === 0 && (
        <Pill tono="exito">Nada para reponer</Pill>
      )}
      <span className="text-muted-foreground">
        Valor en stock: {formatMoneda(r.valor)}
      </span>
    </div>
  );
};

/** Stock de los productos: cuánto hay, qué reponer y todo lo que entró y salió. */
export const StockPage = () => {
  const [dialogo, setDialogo] = useState<Dialogo>(null);
  const columnas = crearColumnas(setDialogo);
  const cerrar = () => setDialogo(null);

  return (
    <>
      <CrmList<ProductoStock>
        resource="stock"
        titulo="Stock"
        sort={{ field: "nombre", order: "ASC" }}
        pestanas={PESTANAS}
        encabezado={<Encabezado />}
        buscar="Buscar producto"
        columnas={columnas}
        tituloFila={(p) => p.nombre}
        accionesTarjeta={(p) => (
          <AccionesFila producto={p} abrir={setDialogo} />
        )}
        vacio="Todavía no hay productos. Cargalos en «Productos» y volvé acá."
      />
      {dialogo?.tipo === "movimiento" && (
        <MovimientoDialog producto={dialogo.producto} onClose={cerrar} />
      )}
      {dialogo?.tipo === "configurar" && (
        <ConfigurarDialog producto={dialogo.producto} onClose={cerrar} />
      )}
      {dialogo?.tipo === "historial" && (
        <HistorialDialog producto={dialogo.producto} onClose={cerrar} />
      )}
    </>
  );
};
