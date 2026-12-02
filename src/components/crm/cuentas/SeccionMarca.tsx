import { ImageUp, RotateCcw, Trash2 } from "lucide-react";
import { useNotify, useRecordContext, useRefresh } from "ra-core";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import logoDealflow from "@/assets/logo.webp";

import type { Cuenta } from "../domain/types";
import {
  avisoDeColor,
  COLORES_SUGERIDOS,
  normalizarHex,
  problemaDeLogo,
  textoSobre,
  variablesDeMarca,
  type Hex,
} from "../marca/colores";
import { borrarLogo, subirLogo, urlDeLogo } from "../marca/marca";
import { invalidarPerfil } from "../providers/authProvider";
import { useCrmDataProvider } from "../providers/dataProvider";

const mensajeDe = (error: unknown): string =>
  error instanceof Error && error.message
    ? error.message
    : "No se pudo guardar la marca";

/** Cómo se vería el menú y un botón con este color y este logo. */
const VistaPrevia = ({
  color,
  logo,
  nombre,
}: {
  color: Hex | null;
  logo: string | null;
  nombre: string;
}) => {
  const principal = color ? variablesDeMarca(color).claro["--primary"] : null;
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-lg border bg-sidebar p-4">
      <div className="flex min-w-0 items-center gap-3">
        <img
          src={logo ?? logoDealflow}
          alt=""
          className="size-10 shrink-0 rounded-md object-contain"
        />
        <span className="truncate font-titulo text-lg font-semibold">
          {logo ? nombre : "Dealflow"}
        </span>
      </div>
      <span
        className="inline-flex min-h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
        style={
          principal
            ? { background: principal, color: textoSobre(principal as Hex) }
            : undefined
        }
      >
        Botón principal
      </span>
    </div>
  );
};

/**
 * Logo y color de la empresa (solo la plataforma): el CRM de esa cuenta se ve con su identidad.
 * Lo guarda la función de base `cuenta_marca_guardar`; el logo va al bucket público «marcas».
 */
export const SeccionMarca = () => {
  const cuenta = useRecordContext<Cuenta>();
  const dataProvider = useCrmDataProvider();
  const notify = useNotify();
  const refresh = useRefresh();
  const entrada = useRef<HTMLInputElement>(null);

  const [color, setColor] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [vistaArchivo, setVistaArchivo] = useState<string | null>(null);
  const [quitarLogo, setQuitarLogo] = useState(false);
  const [problema, setProblema] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const colorGuardado = cuenta?.marca_color ?? "";
  const logoGuardado = cuenta?.marca_logo ?? null;

  // Lo guardado pasa al formulario cuando cambia la cuenta (o después de guardar)
  useEffect(() => {
    setColor(colorGuardado);
  }, [colorGuardado]);

  // La vista previa del archivo elegido se libera al cambiarlo o al salir
  useEffect(() => {
    if (!archivo) {
      setVistaArchivo(null);
      return;
    }
    const url = URL.createObjectURL(archivo);
    setVistaArchivo(url);
    return () => URL.revokeObjectURL(url);
  }, [archivo]);

  if (!cuenta) return null;

  const colorValido = color.trim() === "" ? null : normalizarHex(color);
  const colorInvalido = color.trim() !== "" && !colorValido;
  const aviso = colorValido ? avisoDeColor(colorValido) : null;
  const logoVisible = quitarLogo
    ? null
    : (vistaArchivo ?? urlDeLogo(logoGuardado));
  const hayCambios =
    (colorValido ?? "") !== (colorGuardado ?? "") ||
    archivo !== null ||
    quitarLogo;

  const elegir = (elegido: File | undefined) => {
    if (!elegido) return;
    const motivo = problemaDeLogo(elegido);
    if (motivo) {
      setProblema(motivo);
      return;
    }
    setProblema(null);
    setQuitarLogo(false);
    setArchivo(elegido);
  };

  const guardar = async () => {
    if (colorInvalido || guardando) return;
    setGuardando(true);
    setProblema(null);
    let subido: string | null = null;
    try {
      // Primero se sube el logo nuevo, después se guarda y recién ahí se borra el viejo
      if (archivo) subido = await subirLogo(cuenta.id, archivo);
      const logoFinal = subido ?? (quitarLogo ? null : logoGuardado);
      await dataProvider.rpc("cuenta_marca_guardar", {
        p_cuenta_id: cuenta.id,
        p_color: colorValido,
        p_logo: logoFinal,
      });
      if (logoGuardado && logoGuardado !== logoFinal) {
        await borrarLogo(logoGuardado);
      }
      setArchivo(null);
      setQuitarLogo(false);
      // Si es la propia cuenta de la plataforma, el menú se actualiza enseguida
      invalidarPerfil();
      refresh();
      notify(
        "Marca guardada: la empresa la ve la próxima vez que abra el CRM",
        {
          type: "success",
        },
      );
    } catch (causa) {
      // Si se subió un logo pero no se pudo guardar, no se deja el archivo suelto
      if (subido) await borrarLogo(subido);
      setProblema(mensajeDe(causa));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        Con su logo y su color, la empresa ve el CRM como propio: el logo va en
        el menú y el color en los botones, los enlaces y el ítem elegido.
      </p>

      <div className="space-y-2">
        <Label>Logo</Label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={entrada}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            aria-label="Archivo del logo"
            onChange={(e) => {
              const elegido = e.target.files?.[0];
              e.target.value = "";
              elegir(elegido);
            }}
          />
          <Button
            type="button"
            variant="outline"
            className="min-h-10"
            onClick={() => entrada.current?.click()}
            disabled={guardando}
          >
            <ImageUp />
            {logoVisible ? "Cambiar el logo" : "Subir el logo"}
          </Button>
          {logoVisible && (
            <Button
              type="button"
              variant="ghost"
              className="min-h-10"
              onClick={() => {
                setArchivo(null);
                setQuitarLogo(true);
              }}
              disabled={guardando}
            >
              <Trash2 />
              Quitar el logo
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          PNG, JPG o WEBP de hasta 512 KB. Se ve mejor cuadrado y con fondo
          transparente.
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="marca-color">Color principal</Label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="color"
            aria-label="Elegir el color"
            className="size-10 cursor-pointer rounded-md border bg-transparent p-1"
            value={colorValido ?? "#8e2440"}
            onChange={(e) => setColor(e.target.value)}
            disabled={guardando}
          />
          <Input
            id="marca-color"
            className="min-h-10 w-32 font-mono"
            placeholder="#1565c0"
            value={color}
            maxLength={7}
            onChange={(e) => setColor(e.target.value)}
            // Está dentro del formulario de la cuenta: Enter no tiene que guardar la cuenta
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
            aria-invalid={colorInvalido || undefined}
            disabled={guardando}
          />
          {color && (
            <Button
              type="button"
              variant="ghost"
              className="min-h-10"
              onClick={() => setColor("")}
              disabled={guardando}
            >
              <RotateCcw />
              Colores de Dealflow
            </Button>
          )}
        </div>
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Colores sugeridos"
        >
          {COLORES_SUGERIDOS.map((c) => (
            <button
              key={c.hex}
              type="button"
              title={c.nombre}
              aria-label={c.nombre}
              aria-pressed={colorValido === c.hex}
              onClick={() => setColor(c.hex)}
              disabled={guardando}
              className="size-10 cursor-pointer rounded-md border-2 border-transparent aria-pressed:border-foreground"
              style={{ background: c.hex }}
            />
          ))}
        </div>
        {colorInvalido && (
          <p className="text-sm text-destructive">
            Escribí el color como #RRGGBB (por ejemplo #1565c0) o elegí uno de
            arriba.
          </p>
        )}
        {aviso && <p className="text-sm text-muted-foreground">{aviso}</p>}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">Así se va a ver</p>
        <VistaPrevia
          color={colorValido}
          logo={logoVisible}
          nombre={cuenta.nombre}
        />
      </div>

      {problema && <p className="text-sm text-destructive">{problema}</p>}

      <Button
        type="button"
        className="min-h-10"
        onClick={guardar}
        disabled={!hayCambios || colorInvalido || guardando}
      >
        {guardando ? "Guardando…" : "Guardar la marca"}
      </Button>
    </div>
  );
};
