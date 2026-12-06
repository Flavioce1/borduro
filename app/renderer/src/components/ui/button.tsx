import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import * as Slot from "@radix-ui/react-slot"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-[10px] text-sm font-[560] whitespace-nowrap transition-[background-color,border-color,color,box-shadow,scale,filter] duration-150 ease-out active:scale-[0.975] disabled:pointer-events-none disabled:opacity-45 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgb(255_255_255/0.16),var(--shadow-1)] hover:bg-[var(--primary-hover)]",
        destructive:
          "bg-destructive text-[var(--destructive-foreground)] shadow-[inset_0_1px_0_rgb(255_255_255/0.16),var(--shadow-1)] hover:brightness-110",
        outline:
          "border border-input bg-card text-foreground shadow-[var(--highlight)] hover:border-[var(--ink-faint)] hover:bg-accent aria-pressed:border-transparent aria-pressed:bg-secondary",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-accent",
        ghost:
          "text-foreground hover:bg-accent aria-pressed:bg-secondary",
        link: "text-foreground underline decoration-[var(--line-strong)] decoration-1 underline-offset-4 hover:decoration-current",
      },
      size: {
        default: "h-10 px-4 has-[>svg]:px-3.5",
        xs: "h-7 gap-1 rounded-[8px] px-2.5 text-xs has-[>svg]:px-2 [&_svg:not([class*='size-'])]:size-3.5",
        sm: "h-8.5 gap-1.5 rounded-[9px] px-3 text-[13px] has-[>svg]:px-2.5",
        lg: "h-12 rounded-[12px] px-6 text-[15px] has-[>svg]:px-4",
        icon: "size-10",
        "icon-xs": "size-7 rounded-[8px] [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-9",
        "icon-lg": "size-12",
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
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
