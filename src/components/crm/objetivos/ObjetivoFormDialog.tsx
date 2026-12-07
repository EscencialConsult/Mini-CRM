import { Archive, ArchiveRestore } from "lucide-react";
import { required, useRecordContext, type Validator } from "ra-core";
import { useWatch } from "react-hook-form";

import { DateInput } from "@/components/admin/date-input";
import { NumberInput } from "@/components/admin/number-input";
import { SelectInput } from "@/components/admin/select-input";

import {
  PERIODOS_OBJETIVO,
  TIPOS_OBJETIVO,
  errorMeta,
  esMonto,
  nombrePeriodoObjetivo,
  nombreTipoObjetivo,
  opcionesVendedor,
  type Objetivo,
  type TipoObjetivo,
} from "../domain/objetivos";
import { hoyArgentina } from "../domain/ultimaCompra";
import { DeleteRecordButton } from "../shared/DeleteRecordButton";
import { GuardarCon } from "../shared/RecordForm";
import { RecordFormDialog } from "../shared/RecordFormDialog";
import { SeccionFormulario } from "../shared/SeccionFormulario";
import { useUsuarios } from "../shared/useUsuarios";
import { NOTA_VENTAS_COMPARTIDAS } from "./formatoObjetivos";

const validarMeta: Validator = (valor, valores) =>
  errorMeta((valores as { tipo?: TipoObjetivo }).tipo, valor);

const validarHasta: Validator = (valor, valores) => {
  const desde = (valores as { vigente_desde?: string }).vigente_desde;
  return valor && desde && valor < desde
    ? "Tiene que ser igual o posterior a «Desde»"
    : undefined;
};

/** Ayuda de cómo se mide el tipo elegido (y la aclaración de ventas compartidas). */
const AyudaTipo = () => {
  const tipo = useWatch({ name: "tipo" }) as TipoObjetivo | undefined;
  const definicion = TIPOS_OBJETIVO.find((t) => t.id === tipo);
  if (!definicion) return null;
  return (
    <p className="text-sm text-muted-foreground">
      {definicion.ayuda}
      {tipo?.startsWith("ventas_") && ` ${NOTA_VENTAS_COMPARTIDAS}`}
    </p>
  );
};

const MetaInput = () => {
  const tipo = useWatch({ name: "tipo" }) as TipoObjetivo | undefined;
  return (
    <NumberInput
      source="meta"
      label={tipo && esMonto(tipo) ? "Meta en pesos" : "Meta (cantidad)"}
      min={0}
      step={tipo && esMonto(tipo) ? 1000 : 1}
      validate={[required(), validarMeta]}
    />
  );
};

/** Vendedores activos; al editar, también el dueño del objetivo aunque esté dado de baja. */
const VendedorInput = () => {
  const objetivo = useRecordContext<Objetivo>();
  const { opcionesActivas, opcionesTodas } = useUsuarios();
  return (
    <SelectInput
      source="usuario_id"
      label="Vendedor"
      choices={opcionesVendedor(
        opcionesActivas,
        opcionesTodas,
        objetivo?.usuario_id,
      )}
      validate={required()}
    />
  );
};

/** Alta y edición de un objetivo (solo el administrador; la base lo exige). */
export const ObjetivoFormDialog = ({
  id,
  onClose,
}: {
  id?: string;
  onClose: () => void;
}) => {
  return (
    <RecordFormDialog<Objetivo>
      resource="objetivos"
      id={id}
      tituloCrear="Nuevo objetivo"
      tituloEditar={(objetivo) =>
        `${nombreTipoObjetivo(objetivo.tipo)} · ${nombrePeriodoObjetivo(objetivo.periodo).toLowerCase()}`
      }
      descripcion="Una meta para un vendedor: qué se mide, cuánto y cada cuánto."
      descripcionEditar={(objetivo) =>
        objetivo.activo
          ? "Los cambios se ven enseguida en el avance."
          : "Desactivado: no aparece en el avance."
      }
      mensajeGuardado="Objetivo guardado"
      defaultValues={{
        activo: true,
        periodo: "diario",
        vigente_desde: hoyArgentina(),
      }}
      size="md"
      onClose={onClose}
      onSaved={onClose}
      acciones={(objetivo) => (
        <DeleteRecordButton
          resource="objetivos"
          id={objetivo.id}
          previousData={objetivo}
          descripcion="este objetivo"
          onDeleted={onClose}
        />
      )}
      guardadosExtra={(objetivo) =>
        objetivo &&
        (objetivo.activo ? (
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
      {/* Un solo bloque: la grilla del formulario estira sus filas y separaría las secciones */}
      <div className="space-y-6">
        <SeccionFormulario titulo="Meta">
          <VendedorInput />
          <SelectInput
            source="tipo"
            label="Qué se mide"
            choices={[...TIPOS_OBJETIVO]}
            validate={required()}
          />
          <AyudaTipo />
          <div className="grid gap-4 sm:grid-cols-2">
            <MetaInput />
            <SelectInput
              source="periodo"
              label="Cada cuánto"
              choices={[...PERIODOS_OBJETIVO]}
              validate={required()}
            />
          </div>
        </SeccionFormulario>
        <SeccionFormulario titulo="Vigencia">
          <div className="grid gap-4 sm:grid-cols-2">
            <DateInput
              source="vigente_desde"
              label="Desde"
              validate={required()}
            />
            <DateInput
              source="vigente_hasta"
              label="Hasta (opcional)"
              validate={validarHasta}
            />
          </div>
          <p className="text-sm text-muted-foreground">
            Sin «Hasta», el objetivo sigue vigente.
          </p>
        </SeccionFormulario>
      </div>
    </RecordFormDialog>
  );
};
