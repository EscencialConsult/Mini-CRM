import { ImageUp, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import logoDealflow from "@/assets/logo.webp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import {
  avisoDeColor,
  COLORES_SUGERIDOS,
  esLogoAncho,
  normalizarHex,
  problemaDeLogo,
  textoSobre,
  variablesDeMarca,
  type Hex,
} from "./colores";
import { coloresDeArchivo } from "./coloresDeLogo";
import { type BorradorMarca } from "./guardarMarca";

/** El logo como se ve en el menú: cuadrado con el nombre al lado, o ancho solo. */
export const LogoConNombre = ({
  src,
  nombre,
  className = "",
}: {
  src: string;
  nombre: string;
  className?: string;
}) => {
  const [ancho, setAncho] = useState(false);
  return (
    <span className={`flex min-w-0 items-center gap-3 ${className}`}>
      <img
        src={src}
        alt={ancho ? nombre : ""}
        onLoad={(e) =>
          setAncho(
            esLogoAncho(
              e.currentTarget.naturalWidth,
              e.currentTarget.naturalHeight,
            ),
          )
        }
        className={
          ancho
            ? "h-10 w-auto max-w-[180px] shrink-0 object-contain"
            : "size-10 shrink-0 rounded-md object-contain"
        }
      />
      {!ancho && (
        <span className="truncate font-titulo text-lg font-semibold">
          {nombre}
        </span>
      )}
    </span>
  );
};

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
      {logo ? (
        <LogoConNombre src={logo} nombre={nombre || "Tu empresa"} />
      ) : (
        <span className="flex min-w-0 items-center gap-3">
          <img src={logoDealflow} alt="" className="size-10 shrink-0" />
          <span className="truncate font-titulo text-lg font-semibold">
            Dealflow
          </span>
        </span>
      )}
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

const Muestra = ({
  hex,
  nombre,
  elegido,
  onElegir,
  deshabilitado,
}: {
  hex: Hex;
  nombre: string;
  elegido: boolean;
  onElegir: () => void;
  deshabilitado?: boolean;
}) => (
  <button
    type="button"
    title={nombre}
    aria-label={nombre}
    aria-pressed={elegido}
    onClick={onElegir}
    disabled={deshabilitado}
    className="size-10 cursor-pointer rounded-md border-2 border-transparent ring-1 ring-border aria-pressed:border-foreground"
    style={{ background: hex }}
  />
);

/**
 * Logo y color de una empresa, sin guardar: lo usan la ficha de la cuenta y el alta. Al elegir un
 * logo se sugieren sus colores (y, si todavía no hay color elegido, se toma el principal).
 */
export const EditorMarca = ({
  valor,
  onChange,
  nombre,
  logoGuardado,
  deshabilitado,
}: {
  valor: BorradorMarca;
  onChange: (valor: BorradorMarca) => void;
  /** Nombre de la empresa (para la vista previa). */
  nombre: string;
  /** URL del logo ya guardado, si hay. */
  logoGuardado: string | null;
  deshabilitado?: boolean;
}) => {
  const entrada = useRef<HTMLInputElement>(null);
  const [vistaArchivo, setVistaArchivo] = useState<string | null>(null);
  const [problema, setProblema] = useState<string | null>(null);
  const [sugeridos, setSugeridos] = useState<Hex[]>([]);
  // El último valor, para no pisar cambios hechos mientras se leían los colores del logo
  const ultimo = useRef(valor);
  ultimo.current = valor;

  // La vista previa del archivo elegido se libera al cambiarlo o al salir
  useEffect(() => {
    if (!valor.archivo) {
      setVistaArchivo(null);
      return;
    }
    const url = URL.createObjectURL(valor.archivo);
    setVistaArchivo(url);
    return () => URL.revokeObjectURL(url);
  }, [valor.archivo]);

  const colorValido =
    valor.color.trim() === "" ? null : normalizarHex(valor.color);
  const colorInvalido = valor.color.trim() !== "" && !colorValido;
  const aviso = colorValido ? avisoDeColor(colorValido) : null;
  const logoVisible = valor.quitarLogo ? null : (vistaArchivo ?? logoGuardado);

  const poner = (cambios: Partial<BorradorMarca>) =>
    onChange({ ...ultimo.current, ...cambios });

  const elegir = async (elegido: File | undefined) => {
    if (!elegido) return;
    const motivo = problemaDeLogo(elegido);
    if (motivo) {
      setProblema(motivo);
      return;
    }
    setProblema(null);
    poner({ archivo: elegido, quitarLogo: false });
    const colores = await coloresDeArchivo(elegido);
    // Si mientras se leía eligieron otro logo (o lo quitaron), estos colores ya no corresponden
    if (ultimo.current.archivo !== elegido) return;
    setSugeridos(colores);
    // Sin color elegido todavía, se toma el principal del logo
    if (colores.length && ultimo.current.color.trim() === "") {
      poner({ color: colores[0] });
    }
  };

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label>Logo</Label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={entrada}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            aria-label="Archivo del logo"
            tabIndex={-1}
            onChange={(e) => {
              const elegido = e.target.files?.[0];
              e.target.value = "";
              void elegir(elegido);
            }}
          />
          <Button
            type="button"
            variant="outline"
            className="min-h-10"
            onClick={() => entrada.current?.click()}
            disabled={deshabilitado}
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
                setSugeridos([]);
                poner({ archivo: null, quitarLogo: true });
              }}
              disabled={deshabilitado}
            >
              <Trash2 />
              Quitar el logo
            </Button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          PNG, JPG o WEBP de hasta 512 KB, mejor con fondo transparente. Puede
          ser cuadrado (el nombre va al lado) o ancho con el nombre escrito.
        </p>
        {problema && <p className="text-sm text-destructive">{problema}</p>}
      </div>

      <div className="space-y-2">
        <Label htmlFor="marca-color">Color principal</Label>
        {sugeridos.length > 0 && (
          <div className="space-y-1">
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <Sparkles className="size-3.5" aria-hidden />
              Colores de su logo
            </p>
            <div
              className="flex flex-wrap gap-2"
              role="group"
              aria-label="Colores del logo"
            >
              {sugeridos.map((hex) => (
                <Muestra
                  key={hex}
                  hex={hex}
                  nombre={`Color del logo ${hex}`}
                  elegido={colorValido === hex}
                  onElegir={() => poner({ color: hex })}
                  deshabilitado={deshabilitado}
                />
              ))}
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="color"
            aria-label="Elegir el color"
            className="size-10 cursor-pointer rounded-md border bg-transparent p-1"
            value={colorValido ?? "#8e2440"}
            onChange={(e) => poner({ color: e.target.value })}
            disabled={deshabilitado}
          />
          <Input
            id="marca-color"
            className="min-h-10 w-32 font-mono"
            placeholder="#1565c0"
            value={valor.color}
            maxLength={7}
            onChange={(e) => poner({ color: e.target.value })}
            // Está dentro del formulario de la cuenta: Enter no tiene que guardar la cuenta
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
            aria-invalid={colorInvalido || undefined}
            disabled={deshabilitado}
          />
          {valor.color && (
            <Button
              type="button"
              variant="ghost"
              className="min-h-10"
              onClick={() => poner({ color: "" })}
              disabled={deshabilitado}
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
            <Muestra
              key={c.hex}
              hex={c.hex}
              nombre={c.nombre}
              elegido={colorValido === c.hex}
              onElegir={() => poner({ color: c.hex })}
              deshabilitado={deshabilitado}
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
        <VistaPrevia color={colorValido} logo={logoVisible} nombre={nombre} />
      </div>
    </div>
  );
};
