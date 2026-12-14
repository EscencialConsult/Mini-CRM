import {
  FileUp,
  History,
  PackagePlus,
  ScanBarcode,
  Settings2,
} from "lucide-react";
import { useNotify } from "ra-core";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { formatFecha, formatMoneda, hoyIso } from "../domain/format";
import { useCrmDataProvider } from "../providers/dataProvider";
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
import { ESTADOS_STOCK } from "./logica";
import {
  estadoVencimiento,
  limitePorVencer,
  textoVencimiento,
} from "./vencimiento";
import {
  FranjaResumen,
  NivelStock,
  OrdenStock,
  ProductoCelda,
} from "./PartesListado";
import { RecuentoDialog } from "./recuento/RecuentoDialog";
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
    etiqueta: "Reponer",
    // Un producto inactivo (discontinuado) no avisa para siempre
    filtro: { "estado@in": "(bajo,sin_stock)", activo: true },
    orden: { field: "stock_actual", order: "ASC" },
    vacio: "No hay productos para reponer. Todo en orden.",
  },
  {
    id: "por_vencer",
    etiqueta: "Por vencer",
    // Vencidos y los que vencen en los próximos días; uno inactivo no avisa
    filtro: { "vence_en@lte": limitePorVencer(), activo: true },
    orden: { field: "vence_en", order: "ASC" },
    vacio:
      "No hay mercadería vencida ni por vencer. La fecha de vencimiento se carga en cada producto (Productos → «Vence»).",
  },
  {
    id: "sin_stock",
    etiqueta: "Agotados",
    filtro: { estado: "sin_stock" },
    orden: { field: "nombre", order: "ASC" },
    vacio: "No hay productos agotados.",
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
  compacta = false,
}: {
  producto: ProductoStock;
  abrir: (dialogo: Dialogo) => void;
  /** En la tarjeta del celular, «Registrar» va solo con su ícono para dejarle lugar al nombre. */
  compacta?: boolean;
}) =>
  producto.controla_stock ? (
    <span className="flex shrink-0 items-center justify-end gap-1.5">
      <Button
        className={cn("min-h-10", compacta && "min-w-10 px-0")}
        aria-label={`Registrar un movimiento de ${producto.nombre}`}
        title="Registrar entrada, salida o recuento"
        onClick={() => abrir({ tipo: "movimiento", producto })}
      >
        <PackagePlus />
        {!compacta && "Registrar"}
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
      className="min-h-10 shrink-0"
      variant="outline"
      aria-label={`Controlar el stock de ${producto.nombre}`}
      onClick={() => abrir({ tipo: "configurar", producto })}
    >
      {compacta ? "Controlar" : "Controlar stock"}
    </Button>
  );

const crearColumnas = (
  abrir: (dialogo: Dialogo) => void,
): ColumnaLista<ProductoStock>[] => [
  {
    id: "nombre",
    encabezado: "Producto",
    orden: "nombre",
    celda: (p) => <ProductoCelda producto={p} />,
  },
  {
    id: "stock",
    encabezado: "Stock",
    orden: "stock_actual",
    alinear: "derecha",
    etiquetaTarjeta: "Stock",
    celda: (p) => <NivelStock producto={p} />,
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
        <span className="tabular-nums">
          {formatMoneda(Math.max(0, p.valor ?? 0))}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "vence",
    encabezado: "Vence",
    orden: "vence_en",
    etiquetaTarjeta: "Vence",
    celda: (p) => {
      if (!p.vence_en) return <span className="text-muted-foreground">—</span>;
      const hoy = hoyIso();
      const estado = estadoVencimiento(p.vence_en, hoy);
      return (
        <span className="block">
          {formatFecha(p.vence_en)}
          <Pill
            tono={
              estado === "vencido"
                ? "peligro"
                : estado === "por_vencer"
                  ? "aviso"
                  : "neutro"
            }
            className="mt-0.5"
          >
            {textoVencimiento(p.vence_en, hoy)}
          </Pill>
        </span>
      );
    },
  },
  {
    id: "ultimo",
    encabezado: "Último movimiento",
    orden: "ultimo_movimiento",
    // Sin etiqueta de tarjeta: en el celular la fila queda compacta (está en el historial)
    celda: (p) =>
      p.ultimo_movimiento ? (
        formatFecha(p.ultimo_movimiento)
      ) : (
        <span className="text-muted-foreground">Nunca</span>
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

/**
 * Para el lector de códigos de barras (escribe el código y aprieta Enter) o para tipearlo: abre el
 * producto para anotar un movimiento, o para empezar a controlarlo si todavía no lo hace.
 */
const BuscarCodigo = ({ abrir }: { abrir: (dialogo: Dialogo) => void }) => {
  const dataProvider = useCrmDataProvider();
  const notify = useNotify();
  const [codigo, setCodigo] = useState("");
  const [buscando, setBuscando] = useState(false);

  const buscar = async () => {
    const limpio = codigo.trim();
    if (!limpio || buscando) return;
    setBuscando(true);
    try {
      let hallados: ProductoStock[] = [];
      for (const campo of ["codigo_barras", "codigo"] as const) {
        const { data } = await dataProvider.getList<ProductoStock>("stock", {
          pagination: { page: 1, perPage: 6 },
          sort: { field: "nombre", order: "ASC" },
          filter: { [campo]: limpio },
        });
        if (data.length) {
          hallados = data;
          break;
        }
      }
      if (hallados.length === 0) {
        notify(`No encontré ningún producto con el código ${limpio}`, {
          type: "warning",
        });
      } else if (hallados.length > 1) {
        notify(
          `Hay ${hallados.length} productos con ese código: buscalo por nombre`,
          { type: "warning" },
        );
      } else {
        const producto = hallados[0];
        abrir({
          tipo: producto.controla_stock ? "movimiento" : "configurar",
          producto,
        });
        setCodigo("");
      }
    } catch (causa) {
      notify(
        causa instanceof Error && causa.message
          ? causa.message
          : "No se pudo buscar el producto",
        { type: "error" },
      );
    } finally {
      setBuscando(false);
    }
  };

  return (
    <form
      className="mb-4 flex max-w-lg items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void buscar();
      }}
    >
      <ScanBarcode
        className="size-5 shrink-0 text-muted-foreground"
        aria-hidden
      />
      <Input
        value={codigo}
        placeholder="Escaneá o escribí un código de barras"
        enterKeyHint="search"
        aria-label="Buscar un producto por su código de barras"
        onChange={(e) => setCodigo(e.target.value)}
        readOnly={buscando}
      />
    </form>
  );
};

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
    <FranjaResumen
      total={r.total}
      controlados={r.controlados}
      sinStock={r.sinStock}
      bajos={r.bajos}
      sinControl={r.sinControl}
      valor={r.valor}
    />
  );
};

/** Stock de los productos: cuánto hay, qué reponer y todo lo que entró y salió. */
export const StockPage = () => {
  const [dialogo, setDialogo] = useState<Dialogo>(null);
  const [recontando, setRecontando] = useState(false);
  const columnas = crearColumnas(setDialogo);
  const cerrar = () => setDialogo(null);

  return (
    <>
      <CrmList<ProductoStock>
        resource="stock"
        titulo="Stock"
        sort={{ field: "nombre", order: "ASC" }}
        pestanas={PESTANAS}
        encabezado={
          <>
            <Encabezado />
            <BuscarCodigo abrir={setDialogo} />
          </>
        }
        acciones={
          <Button
            className="min-h-10"
            variant="outline"
            onClick={() => setRecontando(true)}
          >
            <FileUp />
            Corregir con un archivo
          </Button>
        }
        buscar="Buscar por nombre o código"
        filtros={<OrdenStock />}
        columnas={columnas}
        tituloFila={(p) => <ProductoCelda producto={p} />}
        accionesTarjeta={(p) => (
          <AccionesFila producto={p} abrir={setDialogo} compacta />
        )}
        vacio="Todavía no hay productos. Cargalos en «Productos» y volvé acá."
      />
      {recontando && <RecuentoDialog onClose={() => setRecontando(false)} />}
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
