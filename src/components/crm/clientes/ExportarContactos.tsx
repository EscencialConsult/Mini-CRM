import { Download } from "lucide-react";
import {
  downloadCSV,
  useDataProvider,
  useListContext,
  useNotify,
} from "ra-core";
import { useState } from "react";

import { Button } from "@/components/ui/button";

import { enlaceWhatsApp, formatFecha } from "../domain/format";
import type { Cliente } from "../domain/types";
import {
  diasSinComprar,
  hoyArgentina,
  textoUltimaCompra,
} from "../domain/ultimaCompra";
import { useEtiquetas } from "../etiquetas/useEtiquetas";
import { celdaCsv, telefonoCsv } from "../shared/csv";
import { traerTodo } from "../shared/traerTodo";

// Excel en español abre bien el CSV con punto y coma
const SEPARADOR = ";";

/**
 * Descarga la lista con los filtros, la búsqueda y el orden de la pantalla, pensada para
 * contactar a cada cliente a mano: teléfono, enlace de WhatsApp, zona (etiquetas),
 * vendedor y cuándo compró por última vez. Se piden de a 1.000 (traerTodo).
 */
export const ExportarContactos = () => {
  const { filterValues, sort, total } = useListContext<Cliente>();
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const { porId } = useEtiquetas();
  const [exportando, setExportando] = useState(false);

  const exportar = async () => {
    setExportando(true);
    try {
      const clientes = await traerTodo<Cliente>(dataProvider, "clientes", {
        sort,
        filter: filterValues,
      });
      const hoy = hoyArgentina();
      const columnas: [string, (cliente: Cliente) => unknown][] = [
        ["Cliente", (cliente) => cliente.nombre_completo],
        ["Teléfono", (cliente) => telefonoCsv(cliente.telefono)],
        ["WhatsApp", (cliente) => enlaceWhatsApp(cliente.telefono)],
        ["Email", (cliente) => cliente.email],
        [
          "Zona y etiquetas",
          (cliente) =>
            (cliente.etiquetas ?? [])
              .map((id) => porId.get(id)?.nombre)
              .filter(Boolean)
              .join(", "),
        ],
        ["Vendedor", (cliente) => cliente.asignado_nombre],
        [
          "Última compra",
          (cliente) => textoUltimaCompra(cliente.ultima_compra, hoy),
        ],
        [
          "Fecha de última compra",
          (cliente) => formatFecha(cliente.ultima_compra),
        ],
        [
          "Días sin comprar",
          (cliente) => diasSinComprar(cliente.ultima_compra, hoy),
        ],
      ];
      const csv = [
        columnas.map(([titulo]) => titulo).join(SEPARADOR),
        ...clientes.map((cliente) =>
          columnas.map(([, valor]) => celdaCsv(valor(cliente))).join(SEPARADOR),
        ),
      ].join("\r\n");
      // Con BOM: sin él, Excel en Windows lee el UTF-8 como ANSI («GÃ³mez»)
      downloadCSV(String.fromCharCode(0xfeff) + csv, `clientes-${hoy}`);
    } catch {
      notify("No se pudo exportar la lista", { type: "error" });
    } finally {
      setExportando(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      className="min-h-10"
      loading={exportando}
      disabled={!total}
      onClick={() => void exportar()}
    >
      <Download />
      Exportar lista
    </Button>
  );
};
