import { useQueryClient } from "@tanstack/react-query";
import { Download, FileSpreadsheet, TriangleAlert, Upload } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";

import { aCsv, descargarArchivo } from "../../clientes/importacion/csv";
import { formatMoneda, formatNumero, plural } from "../../domain/format";
import { useCrmDataProvider } from "../../providers/dataProvider";
import { useModulos } from "../../providers/authProvider";
import { useRefrescarDatos } from "../../shared/useRefrescarDatos";
import {
  cargarCatalogoEtiquetas,
  cargarExistentes,
  cargarProductos,
  type Progreso,
  type ResultadoCarga,
} from "./cargarProductos";
import { ReglasCarga } from "./ReglasCarga";
import {
  agruparMotivos,
  analizar,
  decodificar,
  filasNoCargadas,
  hace,
  interpretarArchivo,
  leerCsv,
  leerNumero,
  PRECIO_BAJO,
  TAMANO_MAXIMO,
  UMBRAL_PRECIOS_BAJOS,
  type Interpretacion,
  type ProductoExistente,
} from "./interpretar";

const PLANTILLA = aCsv([
  [
    "Código",
    "Artículo",
    "Código de barras",
    "Precio",
    "Vigencia",
    "Stock",
    "Mínimo",
    "Etiquetas",
  ],
  [
    "000123",
    "Yerba mate 1 kg",
    "7790001234567",
    "4.250,00",
    "15/11/2026",
    "24",
    "6",
    "Almacén | Oferta",
  ],
  [
    "000124",
    "Azúcar 1 kg",
    "7790009876543",
    "1890",
    "02/12/2026",
    "",
    "",
    "Almacén",
  ],
]);

type Paso = "inicio" | "revision" | "cargando" | "listo";

const FASES: Record<Progreso["fase"], string> = {
  crear: "Creando productos",
  actualizar: "Actualizando precios",
  stock: "Cargando el stock",
  etiquetas: "Etiquetando productos",
};

const Cifra = ({
  valor,
  etiqueta,
  destacado,
}: {
  valor: number;
  etiqueta: string;
  destacado?: boolean;
}) => (
  <div className="rounded-lg border p-3">
    <p
      className={`font-titulo text-2xl font-semibold tabular-nums ${destacado ? "" : "text-muted-foreground"}`}
    >
      {formatNumero(valor)}
    </p>
    <p className="text-xs text-muted-foreground">{etiqueta}</p>
  </div>
);

/** Una casilla con su texto, con un área táctil de al menos 40 px. */
const Opcion = ({
  id,
  marcada,
  alCambiar,
  children,
  ayuda,
}: {
  id: string;
  marcada: boolean;
  alCambiar: (valor: boolean) => void;
  children: React.ReactNode;
  ayuda?: string;
}) => (
  <div className="flex min-h-10 items-start gap-2 py-1">
    <Checkbox
      id={id}
      checked={marcada}
      onCheckedChange={(v) => alCambiar(v === true)}
      className="mt-0.5"
    />
    <div className="space-y-0.5">
      <Label htmlFor={id} className="text-sm font-normal">
        {children}
      </Label>
      {ayuda && <p className="text-xs text-muted-foreground">{ayuda}</p>}
    </div>
  </div>
);

/**
 * Carga masiva de productos desde un CSV (en Excel: Guardar como → CSV): una lista de precios entera sin
 * tipear. Todo se lee y se revisa en el navegador; antes de guardar se muestra qué se crea, qué ya existe,
 * qué se repite y qué queda afuera, y lo no cargado se puede descargar para corregirlo.
 */
export const ImportarProductosDialog = ({
  onClose,
}: {
  onClose: () => void;
}) => {
  const notify = useNotify();
  const refrescar = useRefrescarDatos();
  const queryClient = useQueryClient();
  const dataProvider = useCrmDataProvider();
  const { tiene } = useModulos();
  const cuentaConStock = tiene("stock");
  const entrada = useRef<HTMLInputElement>(null);

  const [paso, setPaso] = useState<Paso>("inicio");
  const [leyendo, setLeyendo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [archivo, setArchivo] = useState("");
  const [lectura, setLectura] = useState<Interpretacion | null>(null);
  const [existentes, setExistentes] = useState<ProductoExistente[]>([]);

  const [actualizarPrecios, setActualizarPrecios] = useState(false);
  const [filtrarFecha, setFiltrarFecha] = useState(true);
  const [desde, setDesde] = useState(() => hace(12));
  const [minimoTexto, setMinimoTexto] = useState("");
  const [conStock, setConStock] = useState(true);
  const [catalogoEtiquetas, setCatalogoEtiquetas] = useState<
    Map<string, number>
  >(new Map());
  const [usarEtiquetas, setUsarEtiquetas] = useState(true);
  const [crearEtiquetas, setCrearEtiquetas] = useState(true);
  const [etiquetarExistentes, setEtiquetarExistentes] = useState(true);

  const [progreso, setProgreso] = useState<Progreso | null>(null);
  const [resultado, setResultado] = useState<ResultadoCarga | null>(null);

  const precioMinimo = leerNumero(minimoTexto);
  const minimoInvalido =
    minimoTexto.trim() !== "" && (precioMinimo === null || precioMinimo < 0);
  const fechaInvalida = !!lectura?.conVigencia && filtrarFecha && !desde;

  const analisis = useMemo(
    () =>
      lectura
        ? analizar(lectura.filas, existentes, {
            actualizarPrecios,
            desde: lectura.conVigencia && filtrarFecha && desde ? desde : null,
            precioMinimo: minimoInvalido ? null : precioMinimo,
            usarEtiquetas: lectura.conEtiquetas && usarEtiquetas,
            etiquetasCatalogo: catalogoEtiquetas,
            crearEtiquetas,
            etiquetarExistentes,
          })
        : null,
    [
      lectura,
      existentes,
      actualizarPrecios,
      filtrarFecha,
      desde,
      precioMinimo,
      minimoInvalido,
      usarEtiquetas,
      catalogoEtiquetas,
      crearEtiquetas,
      etiquetarExistentes,
    ],
  );

  const elegirArchivo = async (seleccion: File | undefined) => {
    if (!seleccion) return;
    setError(null);
    if (seleccion.size > TAMANO_MAXIMO) {
      setError(
        `El archivo pesa demasiado (máximo ${formatNumero(TAMANO_MAXIMO / (1024 * 1024))} MB). Partilo en varios.`,
      );
      return;
    }
    setLeyendo(true);
    try {
      const leida = interpretarArchivo(
        leerCsv(decodificar(await seleccion.arrayBuffer())),
      );
      if (leida.problema) {
        setError(leida.problema);
        return;
      }
      try {
        const [productos, etiquetas] = await Promise.all([
          cargarExistentes(),
          // Solo hace falta si el archivo trae etiquetas
          leida.conEtiquetas
            ? cargarCatalogoEtiquetas()
            : Promise.resolve(new Map<string, number>()),
        ]);
        setExistentes(productos);
        setCatalogoEtiquetas(etiquetas);
      } catch {
        // No es culpa del archivo: no se pudo leer el catálogo del CRM
        setError(
          "No se pudieron leer los productos y etiquetas del CRM. Revisá tu conexión y probá de nuevo.",
        );
        return;
      }
      setArchivo(seleccion.name);
      setLectura(leida);
      setFiltrarFecha(leida.conVigencia);
      setConStock(leida.conStock && cuentaConStock);
      setUsarEtiquetas(leida.conEtiquetas);
      setPaso("revision");
    } catch (causa) {
      setError(
        causa instanceof Error
          ? `No se pudo leer el archivo: ${causa.message}`
          : "No se pudo leer el archivo",
      );
    } finally {
      setLeyendo(false);
    }
  };

  const cargar = async () => {
    if (!analisis) return;
    setPaso("cargando");
    setProgreso({ fase: "crear", hechas: 0, total: analisis.crear.length });
    try {
      const hecho = await cargarProductos(
        analisis,
        {
          conStock: conStock && !!lectura?.conStock && cuentaConStock,
          etiquetas: !!lectura?.conEtiquetas && usarEtiquetas,
          rpc: (funcion, args) => dataProvider.rpc(funcion, args),
        },
        setProgreso,
      );
      setResultado(hecho);
      setPaso("listo");
      void refrescar();
      void queryClient.invalidateQueries({ queryKey: ["stock"] });
      void queryClient.invalidateQueries({ queryKey: ["etiquetas"] });
      const cargados = hecho.creados + hecho.actualizados;
      const etiquetados = hecho.etiquetas?.productos ?? 0;
      if (cargados > 0) {
        notify(plural(cargados, "producto cargado", "productos cargados"), {
          type: "success",
        });
      } else if (etiquetados > 0) {
        notify(
          plural(etiquetados, "producto etiquetado", "productos etiquetados"),
          { type: "success" },
        );
      }
    } catch (causa) {
      notify(
        causa instanceof Error ? causa.message : "No se pudo cargar el archivo",
        { type: "error" },
      );
      setPaso("revision");
    }
  };

  const bajarNoCargados = () => {
    if (!lectura || !analisis) return;
    const posteriores = (resultado?.fallidas ?? []).map(({ fila, motivo }) => ({
      fila,
      motivo,
    }));
    descargarArchivo(
      "productos-no-cargados.csv",
      aCsv(
        filasNoCargadas(lectura.encabezado, [
          ...analisis.noCargadas.map(({ fila, motivo }) => ({ fila, motivo })),
          ...posteriores,
        ]),
      ),
    );
  };

  const totalPorCargar = analisis
    ? analisis.crear.length +
      analisis.actualizar.length +
      analisis.soloEtiquetar.length
    : 0;
  const soloEtiquetando =
    !!analisis &&
    analisis.crear.length + analisis.actualizar.length === 0 &&
    analisis.soloEtiquetar.length > 0;
  const porcentaje = progreso
    ? (progreso.hechas / Math.max(progreso.total, 1)) * 100
    : 0;
  const stockEnArchivo =
    analisis?.crear.filter((f) => f.fila.stock !== null).length ?? 0;

  return (
    <Dialog
      open
      onOpenChange={(abierto) => !abierto && paso !== "cargando" && onClose()}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Cargar productos desde un archivo</DialogTitle>
          <DialogDescription>
            {paso === "inicio" &&
              "Paso 1 de 3 · Subí tu lista en CSV (en Excel: Guardar como → CSV). Antes de guardar nada te muestro qué se carga y qué no."}
            {paso === "revision" &&
              "Paso 2 de 3 · Revisá el resultado. No se guarda nada hasta que toques el botón de abajo."}
            {paso === "cargando" && "Paso 3 de 3 · Guardando…"}
            {paso === "listo" && "Listo · Esto es lo que pasó."}
          </DialogDescription>
        </DialogHeader>

        {paso === "inicio" && (
          <div className="space-y-4">
            <input
              ref={entrada}
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              className="sr-only"
              aria-label="Archivo CSV"
              onChange={(evento) => {
                void elegirArchivo(evento.target.files?.[0]);
                evento.target.value = "";
              }}
            />
            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
              <Button
                type="button"
                className="min-h-10"
                loading={leyendo}
                onClick={() => entrada.current?.click()}
              >
                <Upload />
                Elegir archivo CSV
              </Button>
              <Button
                type="button"
                variant="outline"
                className="min-h-10"
                onClick={() =>
                  descargarArchivo("plantilla-productos.csv", PLANTILLA)
                }
              >
                <Download />
                Descargar plantilla
              </Button>
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <div className="space-y-2 rounded-lg border bg-muted/40 p-4">
              <p className="text-sm font-medium">
                Cómo armar el archivo y qué reglas se aplican
              </p>
              <ReglasCarga conStock={cuentaConStock} />
            </div>
          </div>
        )}

        {paso === "revision" && lectura && analisis && (
          <div className="space-y-4">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <FileSpreadsheet className="size-4 shrink-0" />
              <span className="truncate">{archivo}</span>
              <Button
                type="button"
                variant="link"
                className="ml-auto min-h-10 px-0"
                onClick={() => setPaso("inicio")}
              >
                Cambiar archivo
              </Button>
            </p>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Cifra
                valor={analisis.crear.length}
                etiqueta="Se crean"
                destacado
              />
              {actualizarPrecios && (
                <Cifra
                  valor={analisis.actualizar.length}
                  etiqueta="Se les actualiza el precio"
                  destacado
                />
              )}
              {analisis.soloEtiquetar.length > 0 && (
                <Cifra
                  valor={analisis.soloEtiquetar.length}
                  etiqueta="Ya existen y reciben etiquetas"
                  destacado
                />
              )}
              <Cifra valor={analisis.existen.length} etiqueta="Ya existen" />
              <Cifra
                valor={analisis.repetidas.length}
                etiqueta="Repetidos en el archivo"
              />
              <Cifra valor={analisis.invalidas.length} etiqueta="Rechazados" />
              <Cifra
                valor={analisis.filtradas.length}
                etiqueta="Fuera de los filtros"
              />
            </div>

            {lectura.ignoradas.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Columnas que no reconocí y no se cargan:{" "}
                {lectura.ignoradas.join(", ")}.
              </p>
            )}

            <div className="space-y-1 rounded-lg border p-3">
              <p className="text-sm font-medium">Qué cargar</p>
              {lectura.conVigencia && (
                <div className="space-y-1">
                  <Opcion
                    id="prod-filtrar-fecha"
                    marcada={filtrarFecha}
                    alCambiar={setFiltrarFecha}
                    ayuda="Se saltean los que tienen un precio más viejo, o sin fecha de vigencia."
                  >
                    Solo precios actualizados desde
                  </Opcion>
                  {filtrarFecha && (
                    <div className="pl-6">
                      <Label htmlFor="prod-desde" className="sr-only">
                        Fecha desde la que se aceptan los precios
                      </Label>
                      <Input
                        id="prod-desde"
                        type="date"
                        value={desde}
                        max={hace(0)}
                        className="min-h-10 sm:w-48"
                        onChange={(e) => setDesde(e.target.value)}
                      />
                      {fechaInvalida && (
                        <p
                          role="alert"
                          className="mt-1 text-sm text-destructive"
                        >
                          Elegí una fecha.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
              <div className="grid gap-1.5 py-1 sm:grid-cols-[1fr_12rem] sm:items-center">
                <Label htmlFor="prod-minimo" className="text-sm font-normal">
                  Precio mínimo (los más baratos se saltean)
                </Label>
                <Input
                  id="prod-minimo"
                  inputMode="decimal"
                  placeholder="Sin mínimo"
                  value={minimoTexto}
                  className="min-h-10"
                  aria-invalid={minimoInvalido}
                  onChange={(e) => setMinimoTexto(e.target.value)}
                />
              </div>
              {minimoInvalido && (
                <p role="alert" className="text-sm text-destructive">
                  El precio mínimo tiene que ser un número de cero en adelante.
                </p>
              )}
              <Opcion
                id="prod-actualizar"
                marcada={actualizarPrecios}
                alCambiar={setActualizarPrecios}
                ayuda="Si no, los que ya existen quedan como están."
              >
                Actualizar el precio de los productos que ya existen
              </Opcion>
              {lectura.conStock &&
                (cuentaConStock ? (
                  <Opcion
                    id="prod-stock"
                    marcada={conStock}
                    alCambiar={setConStock}
                    ayuda={`Los productos nuevos con stock en el archivo (${formatNumero(stockEnArchivo)}) empiezan a controlar su stock con esa cantidad. No se toca el stock de los que ya existían.`}
                  >
                    Cargar también el stock
                  </Opcion>
                ) : (
                  <p className="py-1 text-xs text-muted-foreground">
                    El archivo trae stock, pero tu cuenta no tiene el módulo
                    Stock: esa columna se ignora.
                  </p>
                ))}
            </div>

            {lectura.conEtiquetas && (
              <div className="space-y-1 rounded-lg border p-3">
                <p className="text-sm font-medium">Etiquetas</p>
                <Opcion
                  id="prod-usar-etiquetas"
                  marcada={usarEtiquetas}
                  alCambiar={setUsarEtiquetas}
                  ayuda="Quien pida estos productos por una landing o WhatsApp recibe sus etiquetas en la ficha del cliente."
                >
                  Poner las etiquetas de la columna «{lectura.columnaEtiquetas}»
                </Opcion>
                {usarEtiquetas && (
                  <>
                    {analisis.etiquetas.length > 0 ? (
                      <ul className="max-h-40 divide-y overflow-y-auto rounded-lg border text-sm">
                        {analisis.etiquetas.slice(0, 30).map((etiqueta) => (
                          <li
                            key={etiqueta.clave}
                            className="flex items-baseline gap-2 px-3 py-1.5"
                          >
                            <span className="min-w-0 flex-1 truncate">
                              {etiqueta.nombre}
                            </span>
                            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                              {plural(
                                etiqueta.productos,
                                "producto",
                                "productos",
                              )}
                            </span>
                            <span
                              className={`w-28 shrink-0 text-right text-xs ${etiqueta.seAplica ? "text-muted-foreground" : "text-destructive"}`}
                            >
                              {etiqueta.existe
                                ? "Ya existe"
                                : etiqueta.seAplica
                                  ? "Se crea"
                                  : "Se ignora"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="py-1 text-xs text-muted-foreground">
                        Ninguna fila que se cargue trae etiquetas.
                      </p>
                    )}
                    {analisis.etiquetas.length > 30 && (
                      <p className="text-xs text-muted-foreground">
                        Y {formatNumero(analisis.etiquetas.length - 30)} más.
                      </p>
                    )}
                    {analisis.etiquetas.some((e) => !e.existe) && (
                      <Opcion
                        id="prod-crear-etiquetas"
                        marcada={crearEtiquetas}
                        alCambiar={setCrearEtiquetas}
                        ayuda="Si lo desmarcás, solo se usan las que ya existen y las otras se ignoran."
                      >
                        Crear las etiquetas que todavía no existen (
                        {formatNumero(
                          analisis.etiquetas.filter((e) => !e.existe).length,
                        )}
                        )
                      </Opcion>
                    )}
                    <Opcion
                      id="prod-etiquetar-existentes"
                      marcada={etiquetarExistentes}
                      alCambiar={setEtiquetarExistentes}
                      ayuda="Solo se les suman las etiquetas: no se les cambia el precio, el stock ni nada más, y no pierden las que ya tienen."
                    >
                      Sumar las etiquetas también a los productos que ya existen
                    </Opcion>
                  </>
                )}
              </div>
            )}

            {analisis.avisoPreciosViejos && (
              <Alert>
                <TriangleAlert />
                <AlertDescription>
                  Más del {Math.round(UMBRAL_PRECIOS_BAJOS * 100)} % de los
                  precios que se cargan son menores a{" "}
                  {formatMoneda(PRECIO_BAJO)} (
                  {formatNumero(analisis.preciosBajos)} de{" "}
                  {formatNumero(totalPorCargar)}): parecen precios viejos.
                  Revisá el archivo, o filtrá por fecha o por precio mínimo,
                  antes de cargar.
                </AlertDescription>
              </Alert>
            )}

            {analisis.conAvisos.length > 0 && (
              <div className="space-y-1">
                <p className="text-sm font-medium">
                  {plural(
                    analisis.conAvisos.length,
                    "producto se carga con un aviso",
                    "productos se cargan con avisos",
                  )}
                </p>
                <ul className="max-h-32 divide-y overflow-y-auto rounded-lg border text-sm">
                  {analisis.conAvisos.slice(0, 20).map(({ fila, avisos }) => (
                    <li key={fila.fila.numero} className="px-3 py-1.5">
                      <span className="text-xs text-muted-foreground tabular-nums">
                        Fila {fila.fila.numero} ·{" "}
                      </span>
                      {fila.fila.nombre}
                      {avisos.map((aviso) => (
                        <span
                          key={aviso}
                          className="block text-xs text-warning-foreground"
                        >
                          {aviso}
                        </span>
                      ))}
                    </li>
                  ))}
                </ul>
                {analisis.conAvisos.length > 20 && (
                  <p className="text-xs text-muted-foreground">
                    Y {formatNumero(analisis.conAvisos.length - 20)} más.
                  </p>
                )}
              </div>
            )}

            {analisis.crear.length > 0 && (
              <div className="space-y-1">
                <p className="text-sm font-medium">
                  Así van a quedar los primeros
                </p>
                <ul className="divide-y rounded-lg border text-sm">
                  {analisis.crear.slice(0, 5).map(({ fila }) => (
                    <li
                      key={fila.numero}
                      className="flex items-baseline gap-2 px-3 py-1.5"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{fila.nombre}</span>
                        {(fila.codigoBarras ||
                          fila.codigo ||
                          (usarEtiquetas && fila.etiquetas.length > 0)) && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {[
                              fila.codigoBarras &&
                                `Cód. barras ${fila.codigoBarras}`,
                              fila.codigo && `Cód. ${fila.codigo}`,
                              usarEtiquetas &&
                                fila.etiquetas.length > 0 &&
                                `Etiquetas: ${fila.etiquetas.join(", ")}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {formatMoneda(fila.precio)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {analisis.noCargadas.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">No se cargan</p>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-10"
                    onClick={bajarNoCargados}
                  >
                    <Download />
                    Descargar para corregir
                  </Button>
                </div>
                <ul className="divide-y rounded-lg border text-sm">
                  {agruparMotivos(analisis.noCargadas).map(
                    ({ motivo, filas }) => (
                      <li
                        key={motivo}
                        className="flex items-baseline gap-2 px-3 py-1.5"
                      >
                        <span className="min-w-0 flex-1">{motivo}</span>
                        <span className="shrink-0 font-medium tabular-nums">
                          {plural(filas, "fila", "filas")}
                        </span>
                      </li>
                    ),
                  )}
                </ul>
                <p className="pt-1 text-xs text-muted-foreground">
                  Detalle fila por fila:
                </p>
                <ul className="max-h-40 divide-y overflow-y-auto rounded-lg border text-sm">
                  {analisis.noCargadas.slice(0, 50).map(({ fila, motivo }) => (
                    <li
                      key={fila.numero}
                      className="flex items-baseline gap-2 px-3 py-1.5"
                    >
                      <span className="w-14 shrink-0 text-xs text-muted-foreground tabular-nums">
                        Fila {fila.numero}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {fila.nombre || "(sin nombre)"}
                      </span>
                      <span className="ml-auto max-w-[55%] min-w-0 text-right text-xs text-destructive">
                        {motivo}
                      </span>
                    </li>
                  ))}
                </ul>
                {analisis.noCargadas.length > 50 && (
                  <p className="text-xs text-muted-foreground">
                    Y {formatNumero(analisis.noCargadas.length - 50)} más en el
                    archivo descargable.
                  </p>
                )}
              </div>
            )}

            <details className="rounded-lg border p-3 text-sm">
              <summary className="min-h-10 cursor-pointer py-2 font-medium">
                Ver las reglas de la carga
              </summary>
              <div className="pt-2">
                <ReglasCarga conStock={cuentaConStock} />
              </div>
            </details>
          </div>
        )}

        {paso === "cargando" && progreso && (
          <div className="space-y-3 py-4" role="status" aria-live="polite">
            <Progress value={porcentaje} />
            <p className="text-center text-sm text-muted-foreground">
              {FASES[progreso.fase]}: {formatNumero(progreso.hechas)} de{" "}
              {formatNumero(progreso.total)}… No cierres esta ventana.
            </p>
            {progreso.nota && (
              <p className="text-center text-sm text-warning-foreground">
                {progreso.nota}
              </p>
            )}
          </div>
        )}

        {paso === "listo" && resultado && analisis && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Cifra valor={resultado.creados} etiqueta="Creados" destacado />
              <Cifra
                valor={resultado.actualizados}
                etiqueta="Precios actualizados"
                destacado
              />
              <Cifra
                valor={analisis.noCargadas.length + resultado.yaExistian}
                etiqueta="Saltados"
              />
              <Cifra valor={resultado.fallidas.length} etiqueta="Fallidos" />
            </div>
            {resultado.fallidas.length > 0 && (
              <p role="alert" className="text-sm text-destructive">
                {plural(
                  resultado.fallidas.length,
                  "producto no se pudo cargar",
                  "productos no se pudieron cargar",
                )}
                : {resultado.fallidas[0].motivo}
              </p>
            )}
            {resultado.stock && (
              <p className="text-sm text-muted-foreground">
                Stock cargado en{" "}
                {plural(resultado.stock.cargados, "producto", "productos")}
                {resultado.stock.fallidos > 0 && (
                  <span className="text-destructive">
                    {" "}
                    ·{" "}
                    {plural(
                      resultado.stock.fallidos,
                      "no se pudo cargar",
                      "no se pudieron cargar",
                    )}
                    {resultado.stock.error ? `: ${resultado.stock.error}` : ""}
                  </span>
                )}
                .
              </p>
            )}
            {resultado.etiquetas && (
              <p className="text-sm text-muted-foreground">
                Etiquetas:{" "}
                {plural(resultado.etiquetas.creadas, "creada", "creadas")}
                {" · "}
                {plural(
                  resultado.etiquetas.productos,
                  "producto quedó con etiquetas",
                  "productos quedaron con etiquetas",
                )}
                .
                {(resultado.etiquetas.noCreadas.length > 0 ||
                  resultado.etiquetas.error) && (
                  <span role="alert" className="block text-destructive">
                    {resultado.etiquetas.noCreadas.length > 0 &&
                      `No se pudieron crear: ${resultado.etiquetas.noCreadas.join(", ")}. `}
                    {resultado.etiquetas.error}
                  </span>
                )}
              </p>
            )}
            {resultado.yaExistian > 0 && (
              <p className="text-xs text-muted-foreground">
                {plural(
                  resultado.yaExistian,
                  "producto ya existía",
                  "productos ya existían",
                )}{" "}
                cuando se cargó (los creó otra persona o un intento anterior).
              </p>
            )}
            {(analisis.noCargadas.length > 0 ||
              resultado.fallidas.length > 0) && (
              <Button
                type="button"
                variant="outline"
                className="min-h-10"
                onClick={bajarNoCargados}
              >
                <Download />
                Descargar los no cargados
              </Button>
            )}
          </div>
        )}

        <DialogFooter>
          {paso === "revision" && (
            <>
              <Button
                type="button"
                variant="outline"
                className="min-h-10"
                onClick={onClose}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                className="min-h-10"
                disabled={
                  totalPorCargar === 0 || minimoInvalido || fechaInvalida
                }
                onClick={() => void cargar()}
              >
                {totalPorCargar === 0
                  ? "No hay nada para cargar"
                  : soloEtiquetando
                    ? `Etiquetar ${plural(totalPorCargar, "producto", "productos")}`
                    : `Cargar ${plural(totalPorCargar, "producto", "productos")}`}
              </Button>
            </>
          )}
          {paso === "listo" && (
            <Button type="button" className="min-h-10" onClick={onClose}>
              Listo
            </Button>
          )}
          {paso === "inicio" && (
            <Button
              type="button"
              variant="outline"
              className="min-h-10"
              onClick={onClose}
            >
              Cancelar
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
