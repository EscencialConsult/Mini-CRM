import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"
import { Loader2 } from "lucide-react"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "relative inline-flex pointer-coarse:min-h-10 items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium [transition:translate_.11s_ease,box-shadow_.11s_ease,background-color_.2s_ease,border-color_.2s_ease,color_.2s_ease,opacity_.2s_ease] motion-reduce:transition-none disabled:pointer-events-none disabled:opacity-50 disabled:shadow-none! in-data-[slot=table-cell]:shadow-none! [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/40 focus-visible:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground hover:bg-primary/90 shadow-[0_3px_0_color-mix(in_oklab,var(--primary),black_32%)] pulsado:translate-y-[3px] pulsado:shadow-none",
        destructive:
          "bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:focus-visible:ring-destructive/40 dark:bg-destructive/60 shadow-[0_3px_0_color-mix(in_oklab,var(--destructive),black_40%)] pulsado:translate-y-[3px] pulsado:shadow-none",
        outline:
          "border bg-background hover:bg-accent hover:text-accent-foreground dark:bg-input/30 dark:border-input dark:hover:bg-input/50 shadow-[0_3px_0_color-mix(in_oklab,var(--foreground)_14%,var(--background))] dark:shadow-[0_3px_0_color-mix(in_oklab,var(--background),black_60%)] pulsado:translate-y-[3px] pulsado:shadow-none",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80 shadow-[0_3px_0_color-mix(in_oklab,var(--foreground)_14%,var(--background))] dark:shadow-[0_3px_0_color-mix(in_oklab,var(--background),black_60%)] pulsado:translate-y-[3px] pulsado:shadow-none",
        ghost:
          "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50 pulsado:translate-y-[2px]",
        link: "text-primary underline-offset-4 hover:underline pulsado:translate-y-[2px]",
        success:
          "border border-success/30 bg-success/10 text-success hover:bg-success/20 active:bg-success/25 shadow-[0_3px_0_color-mix(in_oklab,var(--success)_40%,var(--background))] pulsado:translate-y-[3px] pulsado:shadow-none",
        "success-ghost":
          "text-success hover:bg-success/10 hover:text-success active:bg-success/15 pulsado:translate-y-[2px]",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-md px-6 has-[>svg]:px-4",
        icon: "size-9 pointer-coarse:min-w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  disabled,
  children,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    /** Shows a spinner, keeps the width and blocks a second click */
    loading?: boolean
  }) {
  const Comp = asChild ? Slot : "button"

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && !asChild ? (
        <>
          <span className="invisible inline-flex items-center gap-2">
            {children}
          </span>
          <Loader2 aria-hidden className="absolute motion-safe:animate-spin" />
        </>
      ) : (
        children
      )}
    </Comp>
  )
}

export { Button, buttonVariants }
