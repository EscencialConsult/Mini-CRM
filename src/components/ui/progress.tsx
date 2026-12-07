import * as React from "react"
import * as ProgressPrimitive from "@radix-ui/react-progress"

import { cn } from "@/lib/utils"

/** Marco del avance: contorno, canto abajo y un hueco alrededor de lo lleno. */
const MARCO =
  "mb-[3px] rounded-md border-2 border-border bg-card p-0.5 shadow-[0_3px_0_var(--border)]"

/** Bloque en relieve: luz arriba y sombra abajo mezcladas del mismo token (también el de cada cuenta). */
const LLENO =
  "bg-primary shadow-[inset_0_3px_0_color-mix(in_oklab,var(--primary),white_40%),inset_0_-4px_0_color-mix(in_oklab,var(--primary),black_25%)]"
const COMPLETO =
  "bg-rating shadow-[inset_0_3px_0_color-mix(in_oklab,var(--rating),white_50%),inset_0_-4px_0_color-mix(in_oklab,var(--rating),black_25%)]"

function Progress({
  className,
  value,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={cn("relative h-5 w-full overflow-hidden", MARCO, className)}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className={cn("h-full rounded-[3px] transition-[width]", LLENO)}
        style={{ width: `${value || 0}%` }}
      />
    </ProgressPrimitive.Root>
  )
}

/**
 * Avance en bloques: uno por unidad de la meta, hasta diez. Solo se llenan los bloques
 * completos, así la barra entera (en dorado) significa cumplido.
 */
function BarraBloques({
  logrado,
  total,
  etiqueta,
  className,
}: {
  logrado: number
  total: number
  etiqueta: string
  className?: string
}) {
  const bloques = Math.max(1, Math.min(Math.ceil(total), 10))
  const avance = total > 0 ? Math.min(Math.max(logrado, 0), total) : 0
  const completo = total > 0 && logrado >= total
  const llenos = total > 0 ? Math.floor((avance * bloques) / total) : 0
  return (
    <div
      data-slot="progress"
      role="progressbar"
      aria-label={etiqueta}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={total > 0 ? Math.round((avance / total) * 100) : 0}
      className={cn(
        "grid auto-cols-fr grid-flow-col gap-0.5",
        MARCO,
        className
      )}
    >
      {Array.from({ length: bloques }, (_, indice) => (
        <span
          key={indice}
          aria-hidden
          className={cn(
            "h-3 rounded-[3px]",
            indice < llenos
              ? completo
                ? COMPLETO
                : LLENO
              : "bg-muted shadow-[inset_0_3px_0_var(--border)]"
          )}
        />
      ))}
    </div>
  )
}

export { BarraBloques, Progress }
