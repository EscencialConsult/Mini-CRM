import { Check, Info, TriangleAlert, X } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";

import { formatNumero } from "../../domain/format";
import {
  CODIGO_MAXIMO,
  COLUMNAS_ARCHIVO,
  ETIQUETAS_POR_PRODUCTO,
  ETIQUETA_MAXIMO,
  MAXIMO_FILAS,
  NOMBRE_MAXIMO,
  TAMANO_MAXIMO,
} from "./interpretar";

const Regla = ({
  tipo,
  children,
}: {
  tipo: "si" | "no" | "aviso" | "dato";
  children: ReactNode;
}) => {
  const Icono = { si: Check, no: X, aviso: TriangleAlert, dato: Info }[tipo];
  const color = {
    si: "text-success",
    no: "text-destructive",
    aviso: "text-warning-foreground",
    dato: "text-muted-foreground",
  }[tipo];
  return (
    <li className="flex items-start gap-2">
      <Icono aria-hidden className={`mt-0.5 size-4 shrink-0 ${color}`} />
      <span>{children}</span>
    </li>
  );
};

const Grupo = ({
  titulo,
  children,
}: {
  titulo: string;
  children: ReactNode;
}) => (
  <section className="space-y-1.5">
    <h3 className="text-sm font-medium">{titulo}</h3>
    <ul className="space-y-1.5 text-sm text-muted-foreground">{children}</ul>
  </section>
);

/**
 * Las reglas de la carga masiva, en palabras: qué columnas se leen, cuándo una fila se carga, cuándo se saltea y
 * cuándo se carga con aviso. Los números salen de las mismas constantes que validan el archivo (`interpretar.ts`),
 * así lo que se le dice a la persona no se desfasa de lo que el sistema hace.
 */
export const ReglasCarga = ({
  conStock,
}: {
  /** La cuenta tiene el módulo Stock (si no, se aclara que esa columna se ignora). */
  conStock: boolean;
}) => (
  <div className="space-y-4">
    <section className="space-y-1.5">
      <h3 className="text-sm font-medium">Columnas del archivo</h3>
      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-left text-xs">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-1.5 font-medium">
                Columna
              </th>
              <th scope="col" className="px-3 py-1.5 font-medium">
                También se acepta como
              </th>
              <th scope="col" className="px-3 py-1.5 font-medium">
                Qué tiene que traer
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {COLUMNAS_ARCHIVO.map((columna) => (
              <tr key={columna.campo} className="align-top">
                <th scope="row" className="px-3 py-1.5 font-medium">
                  <span className="block">{columna.titulo}</span>
                  <Badge
                    variant={columna.obligatoria ? "default" : "outline"}
                    className="mt-0.5 text-[10px]"
                  >
                    {columna.obligatoria ? "Obligatoria" : "Opcional"}
                  </Badge>
                </th>
                <td className="px-3 py-1.5 text-muted-foreground">
                  {columna.nombres.slice(1).join(", ") || "—"}
                </td>
                <td className="px-3 py-1.5 text-muted-foreground">
                  {columna.ayuda}
                  {columna.campo === "stock" && !conStock && (
                    <span className="block text-warning-foreground">
                      Tu cuenta no tiene el módulo Stock: esta columna se
                      ignora.
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        Las demás columnas se ignoran. No importa el orden ni las mayúsculas ni
        las tildes.
      </p>
    </section>

    <Grupo titulo="Una fila se carga si…">
      <Regla tipo="si">
        Tiene <strong>nombre</strong> (hasta {NOMBRE_MAXIMO} caracteres) y{" "}
        <strong>precio</strong> mayor a 0 (el máximo es 999.999.999.999,99).
      </Regla>
      <Regla tipo="si">
        Los códigos tienen hasta {CODIGO_MAXIMO} caracteres y no están en
        notación científica (7,79E+12): así los estropea Excel si la columna no
        es de texto.
      </Regla>
      <Regla tipo="si">
        Cada producto lleva hasta {ETIQUETAS_POR_PRODUCTO} etiquetas, de hasta{" "}
        {ETIQUETA_MAXIMO} caracteres, separadas con <code>|</code>.
      </Regla>
      <Regla tipo="si">
        Si el nombre está dos veces en el archivo, se queda la fila con la
        vigencia más nueva (sin fechas, la última).
      </Regla>
    </Grupo>

    <Grupo titulo="Se saltea (no se carga) si…">
      <Regla tipo="no">
        Le falta el nombre o el precio, el precio no es un número o es 0 o
        negativo, o se pasa de alguno de los límites de arriba.
      </Regla>
      <Regla tipo="no">
        El producto ya existe (mismo código de barras, mismo código o mismo
        nombre) y no pediste actualizarle el precio.
      </Regla>
      <Regla tipo="no">
        Elegiste «Solo precios actualizados desde» y su vigencia es anterior, no
        tiene fecha o no se entiende.
      </Regla>
      <Regla tipo="no">Su precio es menor al mínimo que elegiste.</Regla>
    </Grupo>

    <Grupo titulo="Se carga igual, pero con aviso">
      <Regla tipo="aviso">
        El stock o el mínimo no sirven (negativo o no es un número): se carga el
        producto sin ese dato.
      </Regla>
      <Regla tipo="aviso">
        La vigencia no se entiende, o el mismo código de barras está en dos
        productos nuevos.
      </Regla>
    </Grupo>

    <Grupo titulo="Límites y formato">
      <Regla tipo="dato">
        Hasta {formatNumero(MAXIMO_FILAS)} filas y{" "}
        {formatNumero(TAMANO_MAXIMO / (1024 * 1024))} MB por archivo. Si tenés
        más, partilo.
      </Regla>
      <Regla tipo="dato">
        CSV con separador <code>;</code>, <code>,</code> o tabulación. Los
        decimales, con coma o con punto (4.250,50 o 4250.50). Las fechas, día /
        mes / año.
      </Regla>
      <Regla tipo="dato">
        Antes de guardar nada ves el resultado de aplicar estas reglas: lo que
        se carga, lo que no y por qué. No se guarda hasta que lo confirmes.
      </Regla>
    </Grupo>
  </div>
);
