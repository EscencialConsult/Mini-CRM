import { required, useInput, type Validator } from "ra-core";
import { useEffect } from "react";
import { useFormContext, useWatch } from "react-hook-form";

import { DateInput } from "@/components/admin/date-input";
import { NumberInput } from "@/components/admin/number-input";
import { SelectInput } from "@/components/admin/select-input";
import { Checkbox } from "@/components/ui/checkbox";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

import {
  DIAS_SEMANA,
  PESOS,
  errorMeta,
  esMonto,
  periodoDe,
  textoDias,
  type PeriodoObjetivo,
  type TipoObjetivo,
} from "../domain/objetivos";
import { hoyArgentina } from "../domain/ultimaCompra";
import { useUsuarios } from "../shared/useUsuarios";

const validarMeta: Validator = (valor, valores) =>
  errorMeta((valores as { tipo?: TipoObjetivo }).tipo, valor);

const validarHasta: Validator = (valor, valores) => {
  const desde = (valores as { vigente_desde?: string }).vigente_desde;
  return valor && desde && valor < desde
    ? "Tiene que ser igual o posterior a «Desde»"
    : undefined;
};

const alMenosUno =
  (mensaje: string): Validator =>
  (valor) =>
    Array.isArray(valor) && valor.length ? undefined : mensaje;

const ErrorCampo = ({ id, mensaje }: { id: string; mensaje?: string }) =>
  mensaje ? (
    <p id={id} role="alert" className="text-sm text-destructive">
      {mensaje}
    </p>
  ) : null;

/** Uno o varios vendedores activos, con «Todos». */
export const VendedoresInput = () => {
  const { opcionesActivas, isPending } = useUsuarios();
  const { field, fieldState } = useInput({
    source: "usuarios",
    defaultValue: [],
    validate: alMenosUno("Elegí al menos un vendedor"),
  });
  const elegidos = (field.value ?? []) as string[];
  const todos =
    opcionesActivas.length > 0 && elegidos.length === opcionesActivas.length;
  const fila =
    "flex min-h-10 cursor-pointer items-center gap-3 rounded px-1 text-sm hover:bg-muted/60";

  return (
    <fieldset
      aria-describedby={fieldState.error ? "error-vendedores" : undefined}
      className="space-y-1"
    >
      <legend className="text-sm font-medium">Vendedores</legend>
      {isPending ? (
        <p className="text-sm text-muted-foreground">Cargando…</p>
      ) : (
        <>
          <label className={`${fila} border-b font-medium`}>
            <Checkbox
              checked={todos ? true : elegidos.length ? "indeterminate" : false}
              onCheckedChange={() =>
                field.onChange(
                  todos ? [] : opcionesActivas.map((opcion) => opcion.id),
                )
              }
            />
            Todos
          </label>
          <div className="grid max-h-56 overflow-y-auto sm:grid-cols-2 sm:gap-x-4">
            {opcionesActivas.map((opcion) => (
              <label key={opcion.id} className={fila}>
                <Checkbox
                  checked={elegidos.includes(opcion.id)}
                  onCheckedChange={(marcado) =>
                    field.onChange(
                      marcado
                        ? [...elegidos, opcion.id]
                        : elegidos.filter((id) => id !== opcion.id),
                    )
                  }
                />
                {opcion.name}
              </label>
            ))}
          </div>
        </>
      )}
      <ErrorCampo id="error-vendedores" mensaje={fieldState.error?.message} />
    </fieldset>
  );
};

export const MetaInput = ({ tipo }: { tipo?: TipoObjetivo }) => (
  <NumberInput
    source="meta"
    label={tipo && esMonto(tipo) ? "Meta en pesos" : "Meta (cantidad)"}
    min={0}
    // Con step 1000 el navegador no dejaba guardar montos como 250.500
    step={tipo && esMonto(tipo) ? "any" : 1}
    validate={[required(), validarMeta]}
  />
);

export const PesoInput = () => (
  <SelectInput
    source="peso"
    label="Peso en el puntaje"
    choices={[...PESOS]}
    helperText="Una meta de peso 3 cuenta el triple que una de peso 1."
    validate={required()}
  />
);

/** Días de la semana en que cuenta una meta diaria. */
export const DiasInput = () => {
  const { field, fieldState } = useInput({
    source: "dias",
    validate: alMenosUno("Marcá al menos un día"),
  });
  const dias = (field.value ?? []) as number[];
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">Días que cuenta</legend>
      <ToggleGroup
        type="multiple"
        variant="outline"
        value={dias.map(String)}
        onValueChange={(valores) =>
          field.onChange(valores.map(Number).sort((a, b) => a - b))
        }
        className="w-full"
      >
        {DIAS_SEMANA.map((dia) => (
          <ToggleGroupItem
            key={dia.id}
            value={String(dia.id)}
            aria-label={dia.name}
            className="min-h-10 flex-1 px-1"
          >
            {dia.corto}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <p className="text-xs text-muted-foreground">
        {dias.length ? textoDias(dias) : "Ningún día"}
      </p>
      <ErrorCampo id="error-dias" mensaje={fieldState.error?.message} />
    </fieldset>
  );
};

/**
 * «Desde» arranca en el primer día del período elegido (una meta que empieza a mitad de semana se
 * mide contra la meta entera), mientras la persona no lo cambie a mano.
 */
export const DesdeSigueAlPeriodo = () => {
  const periodo = useWatch({ name: "periodo" }) as PeriodoObjetivo | undefined;
  const { setValue, getFieldState } = useFormContext();
  useEffect(() => {
    if (periodo && !getFieldState("vigente_desde").isDirty) {
      setValue("vigente_desde", periodoDe(periodo, hoyArgentina()).desde);
    }
  }, [periodo, setValue, getFieldState]);
  return null;
};

/** Una meta semanal o mensual que empieza a mitad de período se mide contra la meta entera. */
const AvisoDesdeAMitad = () => {
  const periodo = useWatch({ name: "periodo" }) as PeriodoObjetivo | undefined;
  const desde = useWatch({ name: "vigente_desde" }) as string | undefined;
  if (!periodo || periodo === "diario" || !desde) return null;
  if (desde <= periodoDe(periodo, desde).desde) return null;
  return (
    <p role="status" className="text-sm font-medium text-warning-foreground">
      Se mide desde ese día contra la meta completa.
    </p>
  );
};

export const VigenciaInputs = () => (
  <>
    <div className="grid gap-4 sm:grid-cols-2">
      <DateInput source="vigente_desde" label="Desde" validate={required()} />
      <DateInput
        source="vigente_hasta"
        label="Hasta (opcional)"
        validate={validarHasta}
      />
    </div>
    <AvisoDesdeAMitad />
    <p className="text-sm text-muted-foreground">
      Sin «Hasta», el objetivo sigue vigente.
    </p>
  </>
);
