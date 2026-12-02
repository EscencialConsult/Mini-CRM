import { useGetOne, useNotify } from "ra-core";
import { useMemo, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import { formatFechaHora } from "../domain/format";
import {
  leerCantidad,
  NOMBRE_TIPO,
  stockResultante,
  textoUnidades,
  TIPOS_MOVIMIENTO,
  validarMovimiento,
  type TipoMovimiento,
} from "./logica";
import { useMovimientos, useStockApi, type ProductoStock } from "./useStock";

const mensajeDe = (causa: unknown, porDefecto: string) =>
  causa instanceof Error && causa.message ? causa.message : porDefecto;

// ---------------------------------------------------------------------------
// Registrar un movimiento
// ---------------------------------------------------------------------------

export const MovimientoDialog = ({
  producto,
  onClose,
}: {
  producto: ProductoStock;
  onClose: () => void;
}) => {
  const api = useStockApi();
  const notify = useNotify();
  // El stock se lee de nuevo al abrir: pudo cambiar (entró una venta) desde que se cargó la lista
  const { data: fresco } = useGetOne<ProductoStock>(
    "stock",
    { id: producto.id },
    { staleTime: 0, gcTime: 0 },
  );
  const actual = fresco?.stock_actual ?? producto.stock_actual ?? 0;
  const [tipo, setTipo] = useState<TipoMovimiento>("entrada");
  const [cantidad, setCantidad] = useState("");
  const [motivo, setMotivo] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [problema, setProblema] = useState<string | null>(null);

  const definicion = TIPOS_MOVIMIENTO.find((t) => t.valor === tipo)!;
  const numero = leerCantidad(cantidad);
  const error = validarMovimiento(tipo, cantidad, motivo, actual);
  const quedaria =
    numero === null ? null : stockResultante(actual, tipo, numero);

  const guardar = async () => {
    if (error || numero === null) return;
    setGuardando(true);
    setProblema(null);
    try {
      const queda = await api.registrar(producto.id, tipo, numero, motivo);
      notify(
        `Listo: ${producto.nombre} queda con ${textoUnidades(Number(queda))}`,
        { type: "success" },
      );
      onClose();
    } catch (causa) {
      setProblema(mensajeDe(causa, "No se pudo anotar el movimiento"));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(abierto) => !abierto && !guardando && onClose()}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{producto.nombre}</DialogTitle>
          <DialogDescription>
            Ahora hay {textoUnidades(actual)}. ¿Qué pasó?
          </DialogDescription>
        </DialogHeader>

        <RadioGroup
          value={tipo}
          onValueChange={(valor) => setTipo(valor as TipoMovimiento)}
          aria-label="Qué pasó con el stock"
          className="grid gap-2 sm:grid-cols-3"
        >
          {TIPOS_MOVIMIENTO.map((t) => (
            <Label
              key={t.valor}
              htmlFor={`stock-tipo-${t.valor}`}
              className={cn(
                "flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-normal transition-colors",
                tipo === t.valor
                  ? "border-foreground bg-muted font-medium"
                  : "hover:bg-muted/50",
              )}
            >
              <RadioGroupItem id={`stock-tipo-${t.valor}`} value={t.valor} />
              {t.etiqueta}
            </Label>
          ))}
        </RadioGroup>
        <p className="text-sm text-muted-foreground">{definicion.ayuda}</p>

        <div className="space-y-2">
          <Label htmlFor="stock-cantidad">{definicion.cantidad}</Label>
          <Input
            id="stock-cantidad"
            inputMode="decimal"
            autoFocus
            value={cantidad}
            placeholder="0"
            onChange={(e) => setCantidad(e.target.value)}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="stock-motivo">
            Motivo{tipo === "entrada" ? " (opcional)" : ""}
          </Label>
          <Textarea
            id="stock-motivo"
            rows={2}
            maxLength={200}
            value={motivo}
            placeholder={
              tipo === "entrada"
                ? "Ej.: compra a proveedor, remito 0012"
                : tipo === "salida"
                  ? "Ej.: se rompió en el depósito"
                  : "Ej.: recuento de fin de mes"
            }
            onChange={(e) => setMotivo(e.target.value)}
          />
        </div>

        {quedaria !== null && (
          <p
            className={cn(
              "rounded-md bg-muted/40 p-3 text-sm",
              quedaria < 0 && "text-destructive",
            )}
          >
            Después de esto va a haber{" "}
            <span className="font-medium">{textoUnidades(quedaria)}</span>
            {quedaria < 0 && ": te estaría faltando mercadería"}.
          </p>
        )}
        {problema && (
          <Alert variant="destructive">
            <AlertDescription>{problema}</AlertDescription>
          </Alert>
        )}
        {/* También con lo que no se puede leer («1.000», «1.250,5»): si no, Guardar queda gris sin explicación */}
        {cantidad.trim() !== "" && error && (
          <p className="text-sm text-destructive">{error}</p>
        )}

        <DialogFooter>
          <Button
            className="min-h-10"
            variant="ghost"
            onClick={onClose}
            disabled={guardando}
          >
            Cancelar
          </Button>
          <Button
            className="min-h-10"
            onClick={guardar}
            disabled={!!error || guardando}
          >
            {guardando ? "Guardando…" : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// ---------------------------------------------------------------------------
// Empezar a controlar el stock / cambiar el mínimo
// ---------------------------------------------------------------------------

export const ConfigurarDialog = ({
  producto,
  onClose,
}: {
  producto: ProductoStock;
  onClose: () => void;
}) => {
  const api = useStockApi();
  const notify = useNotify();
  const [controla, setControla] = useState(true);
  const [inicial, setInicial] = useState("");
  const [minimo, setMinimo] = useState(String(producto.stock_minimo ?? 0));
  const [guardando, setGuardando] = useState(false);
  const [problema, setProblema] = useState<string | null>(null);

  const yaControlado = producto.controla_stock;
  const min = leerCantidad(minimo);
  const ini = inicial.trim() === "" ? null : leerCantidad(inicial);
  const error =
    min === null || min < 0
      ? "El mínimo tiene que ser un número de cero en adelante"
      : controla && !yaControlado && (ini === null || ini < 0)
        ? "Contanos cuántas unidades tenés hoy (puede ser 0)"
        : null;

  const guardar = async () => {
    if (error || min === null) return;
    setGuardando(true);
    setProblema(null);
    try {
      await api.configurar(
        producto.id,
        controla,
        min,
        controla && !yaControlado ? ini : null,
      );
      notify(
        controla
          ? yaControlado
            ? "Mínimo actualizado"
            : `Ahora se controla el stock de ${producto.nombre}`
          : `Se dejó de controlar el stock de ${producto.nombre}`,
        { type: "success" },
      );
      onClose();
    } catch (causa) {
      setProblema(mensajeDe(causa, "No se pudo guardar"));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(abierto) => !abierto && !guardando && onClose()}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {yaControlado ? "Configurar stock" : "Controlar stock"}
          </DialogTitle>
          <DialogDescription>{producto.nombre}</DialogDescription>
        </DialogHeader>

        {yaControlado && (
          <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <Label htmlFor="stock-controla" className="text-sm">
              Controlar el stock de este producto
            </Label>
            <Switch
              id="stock-controla"
              checked={controla}
              onCheckedChange={setControla}
            />
          </div>
        )}
        {yaControlado && !controla && (
          <Alert>
            <AlertDescription>
              Dejás de descontar las ventas y de avisar. El historial queda
              guardado. Al volver a activarlo vas a tener que contar cuántas
              unidades hay.
            </AlertDescription>
          </Alert>
        )}

        {controla && !yaControlado && (
          <div className="space-y-2">
            <Label htmlFor="stock-inicial">¿Cuántas unidades tenés hoy?</Label>
            <Input
              id="stock-inicial"
              inputMode="decimal"
              autoFocus
              value={inicial}
              placeholder="0"
              onChange={(e) => setInicial(e.target.value)}
            />
            <p className="text-sm text-muted-foreground">
              Desde acá se descuentan las ventas. Lo que vendiste antes no se
              resta.
            </p>
          </div>
        )}

        {controla && (
          <div className="space-y-2">
            <Label htmlFor="stock-minimo">
              Avisarme cuando queden este número o menos
            </Label>
            <Input
              id="stock-minimo"
              inputMode="decimal"
              value={minimo}
              onChange={(e) => setMinimo(e.target.value)}
            />
            <p className="text-sm text-muted-foreground">
              Con 0 solo se avisa cuando no queda nada.
            </p>
          </div>
        )}

        {problema && (
          <Alert variant="destructive">
            <AlertDescription>{problema}</AlertDescription>
          </Alert>
        )}
        {/* El aviso aparece cuando ya se escribió algo: no se reta antes de empezar */}
        {error &&
          (inicial.trim() !== "" ||
            minimo !== String(producto.stock_minimo ?? 0)) && (
            <p className="text-sm text-destructive">{error}</p>
          )}

        <DialogFooter>
          <Button
            className="min-h-10"
            variant="ghost"
            onClick={onClose}
            disabled={guardando}
          >
            Cancelar
          </Button>
          <Button
            className="min-h-10"
            onClick={guardar}
            disabled={!!error || guardando}
          >
            {guardando ? "Guardando…" : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// ---------------------------------------------------------------------------
// Historial de un producto
// ---------------------------------------------------------------------------

export const HistorialDialog = ({
  producto,
  onClose,
}: {
  producto: ProductoStock;
  onClose: () => void;
}) => {
  const { data, isPending, error } = useMovimientos(producto.id);
  const filas = useMemo(() => data ?? [], [data]);

  return (
    <Dialog open onOpenChange={(abierto) => !abierto && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Historial de {producto.nombre}</DialogTitle>
          <DialogDescription>
            Todo lo que entró y salió, con quién lo anotó. Las ventas se
            descuentan solas.
          </DialogDescription>
        </DialogHeader>
        {isPending ? (
          <Skeleton className="h-32 w-full" />
        ) : error ? (
          <Alert variant="destructive">
            <AlertDescription>
              {mensajeDe(error, "No se pudo leer el historial")}
            </AlertDescription>
          </Alert>
        ) : !filas.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Todavía no hay movimientos.
          </p>
        ) : (
          <ul className="divide-y">
            {filas.map((m) => (
              <li
                key={m.id}
                className="flex items-start justify-between gap-3 py-3"
              >
                <div className="min-w-0 text-sm">
                  <p className="font-medium">
                    {NOMBRE_TIPO[m.tipo] ?? m.tipo}
                    {m.oportunidad_id ? ` · venta #${m.oportunidad_id}` : ""}
                  </p>
                  {m.motivo && (
                    <p className="text-muted-foreground">{m.motivo}</p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {formatFechaHora(m.creado_en)}
                    {m.usuario_nombre ? ` · ${m.usuario_nombre}` : ""}
                  </p>
                </div>
                <span
                  className={cn(
                    "shrink-0 font-medium tabular-nums",
                    m.cantidad < 0 ? "text-destructive" : "text-success",
                  )}
                >
                  {m.cantidad > 0 ? "+" : ""}
                  {new Intl.NumberFormat("es-AR", {
                    maximumFractionDigits: 2,
                  }).format(m.cantidad)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {filas.length >= 100 && (
          <p className="text-xs text-muted-foreground">
            Se muestran los últimos 100 movimientos.
          </p>
        )}
        <DialogFooter>
          <Button className="min-h-10" onClick={onClose}>
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
