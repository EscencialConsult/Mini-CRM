import { Archive, ArchiveRestore } from "lucide-react";
import { maxLength, minValue, required } from "ra-core";

import { DateInput } from "@/components/admin/date-input";
import { NumberInput } from "@/components/admin/number-input";
import { TextInput } from "@/components/admin/text-input";

import { plural } from "../domain/format";
import { EtiquetasInput } from "../etiquetas/EtiquetasInput";
import type { Producto } from "../domain/types";
import { DeleteRecordButton } from "../shared/DeleteRecordButton";
import { GuardarCon } from "../shared/RecordForm";
import { RecordFormDialog } from "../shared/RecordFormDialog";
import { useRefrescarProductos } from "./useProductos";

// Mientras se escribe, solo el vacío pasa a null: recortar en cada tecla se comería el espacio que se está por
// escribir entre dos palabras (y el salto de línea). El recorte se hace una vez, al guardar (`recortarTextos`).
const textoONulo = (valor: string): string | null =>
  valor.trim() ? valor : null;
const recortarTextos = (datos: Record<string, unknown>) => ({
  ...datos,
  descripcion:
    typeof datos.descripcion === "string"
      ? datos.descripcion.trim() || null
      : datos.descripcion,
});

// Los códigos se recortan en la base (trigger: espacios afuera, vacío = null). Acá solo el vacío pasa a null:
// recortar en cada tecla se comería el espacio que se está por escribir en medio de un código.
const codigoONulo = (valor: string): string | null =>
  valor.trim() ? valor : null;
const LARGO_CODIGO = 40;
const validarCodigo = (valor: unknown) =>
  typeof valor === "string" && valor.trim().length > LARGO_CODIGO
    ? `Hasta ${LARGO_CODIGO} caracteres`
    : undefined;

const enUso = (producto: Producto) =>
  !!producto.oportunidades || !!producto.pedidos;

const usoDe = (producto: Producto) => {
  const lugares = [
    producto.oportunidades
      ? plural(producto.oportunidades, "oportunidad", "oportunidades")
      : null,
    producto.pedidos ? plural(producto.pedidos, "pedido", "pedidos") : null,
  ].filter(Boolean);
  const uso = lugares.length
    ? `Está en ${lugares.join(" y ")}: no se puede borrar, se desactiva.`
    : "Ninguna oportunidad ni pedido lo tiene todavía.";
  return producto.activo
    ? uso
    : `Inactivo: no se puede agregar a oportunidades ni pedidos. ${uso}`;
};

/**
 * Alta y edición de un producto del catálogo. Uno en uso no se borra: se
 * desactiva y deja de ofrecerse (las oportunidades que lo tienen lo conservan).
 */
export const ProductoFormDialog = ({
  id,
  onClose,
}: {
  id?: string;
  onClose: () => void;
}) => {
  const refrescarProductos = useRefrescarProductos();
  const alTerminar = () => {
    void refrescarProductos();
    onClose();
  };

  return (
    <RecordFormDialog<Producto>
      resource="productos"
      id={id}
      tituloCrear="Nuevo producto"
      tituloEditar={(producto) => producto.nombre}
      descripcion="Nombre y precio de lista; el precio se puede ajustar en cada oportunidad."
      descripcionEditar={usoDe}
      mensajeGuardado="Producto guardado"
      defaultValues={{ precio: 0, activo: true, etiquetas: [] }}
      size="md"
      transform={recortarTextos}
      onClose={onClose}
      onSaved={alTerminar}
      acciones={(producto) =>
        enUso(producto) ? null : (
          <DeleteRecordButton
            resource="productos"
            id={producto.id}
            previousData={producto}
            descripcion={`el producto «${producto.nombre}»`}
            onDeleted={alTerminar}
          />
        )
      }
      guardadosExtra={(producto) =>
        producto &&
        (producto.activo ? (
          <GuardarCon
            etiqueta="Desactivar"
            icono={<Archive />}
            valores={{ activo: false }}
          />
        ) : (
          <GuardarCon
            etiqueta="Activar"
            icono={<ArchiveRestore />}
            valores={{ activo: true }}
          />
        ))
      }
    >
      <TextInput
        source="nombre"
        label="Nombre"
        helperText="Hasta 80 caracteres. No puede haber dos productos con el mismo nombre (mayúsculas y espacios de más no cuentan)."
        validate={[required(), maxLength(80)]}
      />
      <NumberInput
        source="precio"
        label="Precio de lista (ARS)"
        helperText="En pesos. Es el precio que se cobra en la landing y en los pedidos."
        min={0}
        step={0.01}
        validate={[required(), minValue(0, "El precio no puede ser negativo")]}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextInput
          source="codigo_barras"
          label="Código de barras"
          helperText="Hasta 40 caracteres. Para el lector de códigos y el recuento."
          parse={codigoONulo}
          validate={validarCodigo}
          autoComplete="off"
        />
        <TextInput
          source="codigo"
          label="Código interno"
          helperText="Hasta 40 caracteres (SKU o código de tu sistema)."
          parse={codigoONulo}
          validate={validarCodigo}
          autoComplete="off"
        />
      </div>
      <DateInput
        source="vence_en"
        label="Vence (opcional)"
        helperText="Fecha de vencimiento de la mercadería. En Stock aparece en «Por vencer» desde 7 días antes."
        parse={(valor: string) => valor || null}
      />
      <EtiquetasInput
        label="Etiquetas del producto"
        helperText="Quien pida este producto por una landing o por WhatsApp recibe estas etiquetas en su ficha de cliente (hasta 10). Después las filtrás desde Clientes. Cambiarlas acá no re-etiqueta pedidos anteriores."
      />
      <TextInput
        source="descripcion"
        label="Descripción"
        multiline
        rows={3}
        parse={textoONulo}
      />
    </RecordFormDialog>
  );
};
