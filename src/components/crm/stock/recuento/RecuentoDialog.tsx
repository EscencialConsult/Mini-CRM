import { useQuery } from "@tanstack/react-query";
import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { useNotify } from "ra-core";
import { useMemo, useRef, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";

import { aCsv, descargarArchivo } from "../../clientes/importacion/csv";
import { plural } from "../../domain/format";
import {
  decodificar,
  leerCsv,
  tandas,
} from "../../productos/importacion/interpretar";
import { useCrmDataProvider } from "../../providers/dataProvider";
import { traerTodo } from "../../shared/traerTodo";
import { useStockApi } from "../useStock";
import {
  analizarRecuento,
  filasNoAplicadas,
  interpretarRecuento,
  MAXIMO_FILAS,
  type InterpretacionRecuento,
  type ProductoParaRecuento,
} from "./interpretarRecuento";

const TAMANO_MAXIMO = 3 * 1024 * 1024;
const TANDA = 500;

const PLANTILLA = aCsv([
  ["Código de barras", "Artículo", "Cantidad", "Mínimo"],
  ["7793940109003", "Leche Entera 1 L", 24, 6],
  ["7791058000212", "Manteca 200 g", 12, 4],
]);

const formato = (n: number) =>
  new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 }).format(n);

const mensajeDe = (causa: unknown, porDefecto: string) =>
  causa instanceof Error && causa.message ? causa.message : porDefecto;

interface Resultado {
  procesados: number;
  sinCambios: number;
  errores: { producto_id: number | null; motivo: string }[];
  cortado: string | null;
}

/**
 * Corregir el stock con el recuento de un archivo (el que exporta el sistema de caja o una planilla):
 * la cantidad del archivo es lo que HAY, y cada diferencia queda en el historial como un ajuste.
 */
export const RecuentoDialog = ({ onClose }: { onClose: () => void }) => {
  const notify = useNotify();
  const dataProvider = useCrmDataProvider();
  const api = useStockApi();
  const entrada = useRef<HTMLInputElement>(null);

  const [archivo, setArchivo] = useState<string | null>(null);
  const [lectura, setLectura] = useState<InterpretacionRecuento | null>(null);
  const [problema, setProblema] = useState<string | null>(null);
  const [confirmado, setConfirmado] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  const [avance, setAvance] = useState(0);
  const [resultado, setResultado] = useState<Resultado | null>(null);

  // Los productos de la cuenta (con sus códigos) se leen cuando ya hay un archivo que cruzar
  const productos = useQuery({
    // Fuera de «stock»: si no, cada tanda aplicada la invalida y vuelve a leer todo el catálogo
    queryKey: ["recuento", "productos"],
    gcTime: 0,
    enabled: lectura !== null && !lectura.problema,
    staleTime: 0,
    queryFn: () =>
      traerTodo<ProductoParaRecuento & { id: number }>(dataProvider, "stock", {
        sort: { field: "id", order: "ASC" },
        meta: {
          columns: [
            "id",
            "nombre",
            "codigo_barras",
            "codigo",
            "controla_stock",
            "stock_actual",
            "stock_minimo",
          ],
        },
      }),
  });

  const analisis = useMemo(
    () =>
      lectura && productos.data
        ? analizarRecuento(lectura.filas, productos.data)
        : null,
    [lectura, productos.data],
  );

  const elegir = async (archivoElegido: File | undefined) => {
    if (!archivoElegido) return;
    setProblema(null);
    setConfirmado(false);
    setLectura(null);
    if (archivoElegido.size > TAMANO_MAXIMO) {
      setProblema("El archivo pesa más de 3 MB: partilo en partes más chicas.");
      return;
    }
    try {
      const texto = decodificar(await archivoElegido.arrayBuffer());
      const leido = interpretarRecuento(leerCsv(texto));
      setArchivo(archivoElegido.name);
      setLectura(leido);
      if (leido.problema) setProblema(leido.problema);
    } catch {
      setProblema("No se pudo leer el archivo. Probá guardarlo como CSV.");
    }
  };

  const bajarNoAplicadas = () => {
    if (!analisis || !lectura) return;
    descargarArchivo(
      "recuento-no-aplicado.csv",
      aCsv([
        ["Fila", "Datos del archivo", "Motivo"],
        ...filasNoAplicadas(analisis).map((f) => [
          f[0],
          f.slice(1, -1).join(" · "),
          f.at(-1),
        ]),
      ]),
    );
  };

  const aplicar = async () => {
    if (!analisis || !analisis.items.length) return;
    setAplicando(true);
    setAvance(0);
    const total: Resultado = {
      procesados: 0,
      sinCambios: 0,
      errores: [],
      cortado: null,
    };
    let hechos = 0;
    for (const tanda of tandas(analisis.items, TANDA)) {
      try {
        const r = await api.recontar(tanda);
        total.procesados += r.procesados;
        total.sinCambios += r.sin_cambios;
        total.errores.push(...r.errores);
      } catch (causa) {
        total.cortado = mensajeDe(causa, "Se cortó la carga");
        break;
      }
      hechos += tanda.length;
      setAvance(Math.round((hechos / analisis.items.length) * 100));
    }
    setAplicando(false);
    setResultado(total);
    if (!total.cortado) {
      notify(
        `Recuento aplicado: ${plural(total.procesados, "producto corregido", "productos corregidos")}`,
        { type: "success" },
      );
    }
  };

  // --- Resultado -------------------------------------------------------------
  if (resultado) {
    return (
      <Dialog open onOpenChange={(abierto) => !abierto && onClose()}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {resultado.cortado
                ? "El recuento se cortó a mitad de camino"
                : "Recuento aplicado"}
            </DialogTitle>
            <DialogDescription>
              {plural(
                resultado.procesados,
                "producto corregido",
                "productos corregidos",
              )}
              {resultado.sinCambios > 0 &&
                ` · ${plural(resultado.sinCambios, "ya estaba igual", "ya estaban igual")}`}
              .
            </DialogDescription>
          </DialogHeader>
          {resultado.cortado && (
            <Alert variant="destructive">
              <AlertDescription>
                {resultado.cortado}. Lo que ya se aplicó quedó guardado: volvé a
                subir el mismo archivo y se retoma sin duplicar nada (lo que ya
                coincide figura como «ya estaba igual»).
              </AlertDescription>
            </Alert>
          )}
          {resultado.errores.length > 0 && (
            <Alert variant="destructive">
              <AlertDescription>
                {plural(
                  resultado.errores.length,
                  "producto no se pudo corregir",
                  "productos no se pudieron corregir",
                )}
                : {resultado.errores[0].motivo}
              </AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button className="min-h-10" onClick={onClose}>
              Listo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const hayParaAplicar = !!analisis && analisis.items.length > 0;
  // Una muestra para ver qué se va a hacer: primero los saltos grandes, después el resto
  const muestra = analisis
    ? [
        ...analisis.saltos,
        ...analisis.filas.filter(
          (a) =>
            (a.veredicto === "cambia" || a.veredicto === "activa") &&
            !analisis.saltos.includes(a),
        ),
      ].slice(0, 8)
    : [];
  const hayNoAplicadas =
    !!analisis &&
    analisis.noEncontrados + analisis.ambiguos + analisis.invalidos > 0;

  return (
    <Dialog
      open
      onOpenChange={(abierto) => !abierto && !aplicando && onClose()}
    >
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Corregir el stock con un archivo</DialogTitle>
          <DialogDescription>
            Subí el recuento (el de tu sistema de caja o una planilla). La
            cantidad del archivo es lo que hay: cada diferencia queda anotada en
            el historial como un recuento.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            El archivo es un CSV con una columna para identificar el producto
            (código de barras, código o nombre) y otra con la cantidad.
            Opcionalmente, «Mínimo». Hasta {formato(MAXIMO_FILAS)} filas.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={entrada}
              id="recuento-archivo"
              type="file"
              accept=".csv,.txt,text/csv"
              className="sr-only"
              aria-label="Archivo del recuento"
              onChange={(e) => {
                const elegido = e.target.files?.[0];
                // Se limpia para poder volver a elegir el mismo archivo después de corregirlo
                e.target.value = "";
                void elegir(elegido);
              }}
            />
            <Button
              className="min-h-10"
              variant="outline"
              onClick={() => entrada.current?.click()}
              disabled={aplicando}
            >
              <Upload />
              {archivo ? "Elegir otro archivo" : "Elegir el archivo"}
            </Button>
            <Button
              className="min-h-10"
              variant="ghost"
              onClick={() => descargarArchivo("modelo-recuento.csv", PLANTILLA)}
            >
              <Download />
              Bajar un modelo
            </Button>
            {archivo && (
              <span className="flex items-center gap-1 text-sm text-muted-foreground">
                <FileSpreadsheet className="size-4" aria-hidden />
                {archivo}
              </span>
            )}
          </div>
        </div>

        {problema && (
          <Alert variant="destructive">
            <AlertDescription>{problema}</AlertDescription>
          </Alert>
        )}

        {lectura && !lectura.problema && productos.isPending && (
          <Skeleton className="h-24 w-full" />
        )}
        {productos.isError && (
          <Alert variant="destructive">
            <AlertDescription>
              {mensajeDe(productos.error, "No se pudieron leer los productos")}
            </AlertDescription>
          </Alert>
        )}

        {analisis && (
          <div className="space-y-3 rounded-lg border p-4 text-sm">
            <p className="text-base font-medium">
              {hayParaAplicar
                ? `Se van a corregir ${plural(analisis.items.length, "producto", "productos")}`
                : "No hay nada para corregir con este archivo"}
            </p>
            <ul className="space-y-1 text-muted-foreground">
              {analisis.cambian > 0 && (
                <li>
                  {plural(
                    analisis.cambian,
                    "producto cambia",
                    "productos cambian",
                  )}{" "}
                  de cantidad: sube {formato(analisis.sube)} unidades y baja{" "}
                  {formato(analisis.baja)} en total.
                </li>
              )}
              {analisis.activan > 0 && (
                <li>
                  {plural(
                    analisis.activan,
                    "producto empieza",
                    "productos empiezan",
                  )}{" "}
                  a controlarse con la cantidad del archivo.
                </li>
              )}
              {analisis.sinCambios > 0 && (
                <li>
                  {plural(analisis.sinCambios, "ya figura", "ya figuran")} con
                  esa cantidad.
                </li>
              )}
              {analisis.repetidos > 0 && (
                <li>
                  {plural(
                    analisis.repetidos,
                    "fila repetida",
                    "filas repetidas",
                  )}
                  : vale la última de cada producto.
                </li>
              )}
              {analisis.noEncontrados > 0 && (
                <li className="text-destructive">
                  {plural(
                    analisis.noEncontrados,
                    "fila no coincide",
                    "filas no coinciden",
                  )}{" "}
                  con ningún producto.
                </li>
              )}
              {analisis.ambiguos > 0 && (
                <li className="text-destructive">
                  {plural(
                    analisis.ambiguos,
                    "fila coincide",
                    "filas coinciden",
                  )}{" "}
                  con más de un producto (código repetido): no se tocan.
                </li>
              )}
              {analisis.invalidos > 0 && (
                <li className="text-destructive">
                  {plural(
                    analisis.invalidos,
                    "fila tiene un dato inválido",
                    "filas tienen un dato inválido",
                  )}
                  .
                </li>
              )}
            </ul>
            {muestra.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">
                    Algunos de los productos que se corrigen
                  </caption>
                  <thead className="font-subtitulo text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1 pr-3 font-medium">Producto</th>
                      <th className="py-1 pr-3 text-right font-medium">Hoy</th>
                      <th className="py-1 text-right font-medium">Queda</th>
                    </tr>
                  </thead>
                  <tbody>
                    {muestra.map((a) => (
                      <tr key={a.fila.numero} className="border-t">
                        <td className="py-1 pr-3">{a.producto?.nombre}</td>
                        <td className="py-1 pr-3 text-right tabular-nums">
                          {a.veredicto === "activa"
                            ? "—"
                            : formato(a.actual ?? 0)}
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {formato(a.fila.cantidad ?? 0)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {analisis.items.length > muestra.length && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    y{" "}
                    {plural(
                      analisis.items.length - muestra.length,
                      "producto más",
                      "productos más",
                    )}
                    .
                  </p>
                )}
              </div>
            )}
            {analisis.saltos.length > 0 && (
              <Alert>
                <AlertDescription>
                  Revisá{" "}
                  {plural(
                    analisis.saltos.length,
                    "un producto que cambia",
                    "productos que cambian",
                  )}{" "}
                  10 veces o más (por ejemplo{" "}
                  {analisis.saltos[0].producto?.nombre}: de{" "}
                  {formato(analisis.saltos[0].actual ?? 0)} a{" "}
                  {formato(analisis.saltos[0].fila.cantidad ?? 0)}). A veces es
                  un punto de miles mal puesto en el archivo: «2.500» se lee
                  como dos mil quinientos.
                </AlertDescription>
              </Alert>
            )}
            {hayNoAplicadas && (
              <Button
                className="min-h-10"
                variant="outline"
                onClick={bajarNoAplicadas}
              >
                <Download />
                Bajar las filas que no se aplican
              </Button>
            )}
            {hayParaAplicar && (
              <div className="flex items-start gap-2 border-t pt-3">
                <Checkbox
                  id="recuento-confirmar"
                  checked={confirmado}
                  onCheckedChange={(v) => setConfirmado(v === true)}
                  className="mt-0.5"
                  disabled={aplicando}
                />
                <Label
                  htmlFor="recuento-confirmar"
                  className="text-sm font-normal"
                >
                  Confirmo que estas cantidades son lo que hay hoy: el stock de
                  estos productos se va a corregir.
                </Label>
              </div>
            )}
          </div>
        )}

        {aplicando && (
          <Progress value={avance} aria-label="Avance del recuento" />
        )}

        <DialogFooter>
          <Button
            className="min-h-10"
            variant="ghost"
            onClick={onClose}
            disabled={aplicando}
          >
            Cancelar
          </Button>
          <Button
            className="min-h-10"
            onClick={aplicar}
            disabled={!hayParaAplicar || !confirmado || aplicando}
          >
            {aplicando
              ? `Aplicando… ${avance} %`
              : hayParaAplicar
                ? `Aplicar a ${plural(analisis.items.length, "producto", "productos")}`
                : "Aplicar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
