import { cn } from "@/lib/utils";

const PISOS = 10;
const ALTO_PISO = 11;
const ALTO_META = PISOS * ALTO_PISO;
/** Centro del lote dentro del viewBox de 100 × 174. */
const CX = 50;
const CY = 142;
/** Medio ancho del lote y del edificio; la proyección es 2:1. */
const LOTE = 50;
const BASE = 28;
const CANTO = 6;

type Punto = [number, number];
type Esquina = (alto: number) => Punto;

const puntos = (...lista: Punto[]) =>
  lista.map(([x, y]) => `${x},${y}`).join(" ");

const izquierda: Esquina = (alto) => [CX - BASE, CY - alto];
const frente: Esquina = (alto) => [CX, CY + BASE / 2 - alto];
const derecha: Esquina = (alto) => [CX + BASE, CY - alto];
const fondo: Esquina = (alto) => [CX, CY - BASE / 2 - alto];

const cara = (desde: Esquina, hasta: Esquina, abajo: number, arriba: number) =>
  puntos(desde(abajo), hasta(abajo), hasta(arriba), desde(arriba));

/** Ventana de una cara: `u` es dónde empieza, de 0 a 1 a lo ancho. */
const ventana = (
  desde: Esquina,
  hasta: Esquina,
  piso: number,
  u: number,
): string => {
  const en = (t: number, alto: number): Punto => {
    const [x1, y1] = desde(piso * ALTO_PISO + alto);
    const [x2, y2] = hasta(piso * ALTO_PISO + alto);
    return [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t];
  };
  return puntos(en(u, 3), en(u + 0.22, 3), en(u + 0.22, 8), en(u, 8));
}

/* De noche (modo oscuro) los muros se apagan y las ventanas quedan tenues */
const tonosAvance = {
  frente: "fill-primary dark:fill-[color-mix(in_oklab,var(--primary)_62%,var(--card))]",
  lado: "fill-[color-mix(in_oklab,var(--primary),black_24%)] dark:fill-[color-mix(in_oklab,var(--primary)_44%,var(--card))]",
  techo: "fill-[color-mix(in_oklab,var(--primary),white_38%)] dark:fill-[color-mix(in_oklab,var(--primary)_78%,var(--card))]",
};
const tonosCompleto = {
  frente: "fill-rating dark:fill-[color-mix(in_oklab,var(--rating)_58%,var(--card))]",
  lado: "fill-[color-mix(in_oklab,var(--rating),black_24%)] dark:fill-[color-mix(in_oklab,var(--rating)_40%,var(--card))]",
  techo: "fill-[color-mix(in_oklab,var(--rating),white_45%)] dark:fill-[color-mix(in_oklab,var(--rating)_74%,var(--card))]",
};

const VENTANA =
  "fill-[color-mix(in_oklab,white_72%,transparent)] dark:fill-[color-mix(in_oklab,var(--rating)_66%,transparent)]";

/**
 * Un edificio de la maqueta, en proyección isométrica (SVG, sin librerías). Cada piso son 10 puntos
 * y solo se levantan los pisos completos, como los bloques de `BarraBloques`. El contorno punteado
 * marca la meta; con 100 se techa en dorado.
 *
 * Props:
 *  - avance: De 0 a 100; nulo si todavía no hay nada que contar.
 *  - elegido: Si está seleccionado (para resaltar el edificio activo).
 *  - alturaMaxima: Piso máximo a mostrar (default: 10, es decir 100%).
 *  - techoColor: Color CSS personalizado para el techo cuando está completo (opcional).
 *
 * Nota: Al no usar librerías externas, todos los colores son strings CSS puros definidos arriba.
 */
export const Edificio = ({
  avance,
  elegido,
  alturaMaxima = 10,
  techoColor,
}: {
  /** De 0 a 100; nulo si todavía no hay nada que contar. */
  avance: number | null;
  /** Si está seleccionado (para resaltar el edificio activo). */
  elegido: boolean;
  /** Piso máximo a mostrar (default: 10 = 100%). */
  alturaMaxima?: number;
  /** Color personalizado para el techo completo (sobreescribe el tema). */
  techoColor?: string;
}) => {
  const completo = avance !== null && avance >= 100;
  const pisos = Math.max(
    0,
    Math.min(alturaMaxima ?? 10, Math.floor((avance ?? 0) / PISOS + 1e-9)),
  );
  const alto = pisos * ALTO_PISO;

  // Seleccionar los colores según el estado: avance o completo
  const frenteColor = completo ? tonosCompleto.frente : tonosAvance.frente;
  const ladoColor = completo ? tonosCompleto.lado : tonosAvance.lado;
  const techoColorDefecto = completo ? tonosCompleto.techo : tonosAvance.techo;

  // Si se provee un color personalizado para el techo, usarlo; sino el defecto
  const techoASobreescribir = techoColor ?? techoColorDefecto;

  return (
    <svg
      viewBox="0 0 100 174"
      aria-label={
        elegido
          ? "Edificio seleccionado, muestra el avance de " + (avance ?? 0) + " puntos"
          : "Edificio de avance " + (avance ?? 0) + " de 100 puntos"
      }
      className="block h-auto w-full"
    >
      {/* Lote */}
      <polygon
        className="fill-border"
        points={puntos(
          [CX - LOTE, CY],
          [CX, CY + LOTE / 2],
          [CX + LOTE, CY],
          [CX + LOTE, CY + CANTO],
          [CX, CY + LOTE / 2 + CANTO],
          [CX - LOTE, CY + CANTO],
        )}
      />
      <polygon
        className={cn(
          "stroke-border",
          elegido
            ? "fill-[color-mix(in_oklab,var(--primary)_22%,var(--muted))] stroke-primary"
            : "fill-muted",
        )}
        points={puntos(
          [CX - LOTE, CY],
          [CX, CY - LOTE / 2],
          [CX + LOTE, CY],
          [CX, CY + LOTE / 2],
        )}
      />

      {/* Planta y, si falta, lo que queda hasta la meta */}
      {!completo && (
        <g
          className="fill-none stroke-muted-foreground opacity-45"
          strokeDasharray="3 3"
          strokeWidth="0.8"
        >
          <polygon
            points={puntos(izquierda(0), frente(0), derecha(0), fondo(0))}
          />
          {[izquierda, frente, derecha].map((esquina, i) => {
            const [x, y1] = esquina(alto);
            const [, y2] = esquina(ALTO_META);
            return <line key={i} x1={x} x2={x} y1={y1} y2={y2} />;
          })}
          <polygon
            points={puntos(
              izquierda(ALTO_META),
              frente(ALTO_META),
              derecha(ALTO_META),
              fondo(ALTO_META),
            )}
          />
        </g>
      )}

      {/* Empezó pero no llega a un piso: los cimientos lo distinguen de «Sin datos» */}
      {pisos === 0 && (avance ?? 0) > 0 && (
        <g>
          <polygon
            className={frenteColor}
            points={cara(izquierda, frente, 0, 3)}
          />
          <polygon className={ladoColor} points={cara(frente, derecha, 0, 3)} />
          <polygon className={techoColorDefecto} points={puntos(izquierda(3), frente(3), derecha(3), fondo(3))} />
        </g>
      )}

      {Array.from({ length: pisos }, (_, piso) => {
        const abajo = piso * ALTO_PISO;
        const arriba = abajo + ALTO_PISO;
        return (
          <g
            key={piso}
            className="motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-2 motion-safe:fill-mode-backwards"
            style={{ animationDelay: `${piso * 30}ms` }}
          >
            <polygon
              className={cn("stroke-card", frenteColor)}
              strokeWidth="0.6"
              points={cara(izquierda, frente, abajo, arriba)}
            />
            <polygon
              className={cn("stroke-card", ladoColor)}
              strokeWidth="0.6"
              points={cara(frente, derecha, abajo, arriba)}
            />
            {[0.18, 0.6].map((u) => (
              <g key={u} className={VENTANA}>
                <polygon points={ventana(izquierda, frente, piso, u)} />
                <polygon points={ventana(frente, derecha, piso, u)} />
              </g>
            ))}
          </g>
        );
      })}

      {pisos > 0 && !completo && (
        <polygon
          className={techoColorDefecto}
          points={puntos(
            izquierda(alto),
            frente(alto),
            derecha(alto),
            fondo(alto),
          )}
        />
      )}
      {completo && (
        <g>
          <polygon
            className={cn("fill-card", techoASobreescribir)}
            points={puntos(izquierda(alto), frente(alto), [CX, CY - alto - 22])}
          />
          <polygon
            className={cn("fill-card", ladoColor)}
            points={puntos(frente(alto), derecha(alto), [CX, CY - alto - 22])}
          />
        </g>
      )}
    </svg>
  );
};