import { useStore } from "ra-core";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import {
  armarHistorial,
  faltaMigracion,
  type FilaHistorial,
} from "../domain/objetivos";
import { AvisoPuntaje, PillPuntaje } from "./Puntaje";
import { columnaPeriodo } from "./periodos";
import { useHistorial } from "./usePuntaje";
import { Cargando } from "../shared/Cargando";

type VistaHistorial = "semanal" | "mensual";

const VISTAS: readonly { id: VistaHistorial; name: string }[] = [
  { id: "semanal", name: "Semanas" },
  { id: "mensual", name: "Meses" },
];

/** Número y estado escrito (no solo color). Sin metas ese período: raya. */
const Celda = ({ celda }: { celda: FilaHistorial | undefined }) => {
  if (!celda || celda.metas === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <span aria-hidden>—</span>
        <span className="block text-xs">Sin metas</span>
      </p>
    );
  }
  return (
    <p>
      <span className="font-titulo block text-xl leading-tight font-semibold tabular-nums">
        {celda.puntaje ?? "—"}
      </span>
      <PillPuntaje puntaje={celda.puntaje} />
    </p>
  );
};

/** Quién cumplió y quién no: las últimas 8 semanas o 6 meses, del más viejo al más nuevo. */
export const HistorialPuntaje = () => {
  const [vista, setVista] = useStore<VistaHistorial>(
    "objetivos.historial",
    "semanal",
  );
  const { data, isPending, error, refetch } = useHistorial(vista);

  if (error && faltaMigracion(error)) {
    return (
      <AvisoPuntaje texto="El historial va a estar disponible cuando se actualice la base." />
    );
  }

  const { periodos, vendedores } = armarHistorial(data ?? []);
  const sinDatos = vendedores.every((vendedor) =>
    vendedor.celdas.every((celda) => !celda || celda.metas === 0),
  );
  const titulo = (desde: string) =>
    `${vista === "semanal" ? "Sem. " : ""}${columnaPeriodo(vista, desde)}`;

  return (
    <div className="space-y-3">
      <ToggleGroup
        type="single"
        variant="outline"
        value={vista}
        onValueChange={(valor) => valor && setVista(valor as VistaHistorial)}
        aria-label="Agrupar el historial"
      >
        {VISTAS.map((opcion) => (
          <ToggleGroupItem
            key={opcion.id}
            value={opcion.id}
            className="min-h-10 px-4"
          >
            {opcion.name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      {isPending ? (
        <Cargando />
      ) : error ? (
        <AvisoPuntaje
          texto="No se pudo cargar el historial."
          onRetry={() => void refetch()}
        />
      ) : sinDatos ? (
        <AvisoPuntaje texto="Todavía no hay resultados para mostrar." />
      ) : (
        <>
          <div className="hidden rounded-lg border xl:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Vendedor</TableHead>
                  {periodos.map((periodo) => (
                    <TableHead key={periodo.desde} scope="col">
                      {titulo(periodo.desde)}
                      {periodo.provisional && (
                        <span className="block text-xs font-normal normal-case">
                          en curso
                        </span>
                      )}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {vendedores.map((vendedor) => (
                  <TableRow key={vendedor.usuario_id}>
                    <TableHead scope="row" className="font-medium">
                      {vendedor.vendedor}
                    </TableHead>
                    {vendedor.celdas.map((celda, indice) => (
                      <TableCell key={periodos[indice].desde}>
                        <Celda celda={celda} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* En pantallas angostas no entran las columnas: una grilla por vendedor */}
          <ul className="divide-y rounded-lg border xl:hidden">
            {vendedores.map((vendedor) => (
              <li key={vendedor.usuario_id} className="space-y-2 p-3">
                <h3 className="font-medium">{vendedor.vendedor}</h3>
                <ul
                  className={
                    vista === "semanal"
                      ? "grid grid-cols-3 gap-x-2 gap-y-3 sm:grid-cols-4"
                      : "grid grid-cols-3 gap-x-2 gap-y-3 md:grid-cols-6"
                  }
                >
                  {vendedor.celdas.map((celda, indice) => (
                    <li key={periodos[indice].desde}>
                      <p className="font-subtitulo text-xs text-muted-foreground">
                        {periodos[indice].provisional
                          ? "En curso"
                          : titulo(periodos[indice].desde)}
                      </p>
                      <Celda celda={celda} />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
};
