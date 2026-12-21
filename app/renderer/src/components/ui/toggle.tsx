import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import * as TogglePrimitive from "@radix-ui/react-toggle"

const toggleVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-[8px] text-sm font-[540] whitespace-nowrap text-muted-foreground transition-[background-color,color,box-shadow] duration-200 ease-out hover:text-foreground disabled:pointer-events-none disabled:opacity-50 data-[state=on]:bg-[var(--raised)] data-[state=on]:font-[620] data-[state=on]:text-foreground data-[state=on]:shadow-[inset_0_0_0_1.5px_var(--primary),var(--shadow-1)] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        outline: "bg-transparent",
      },
      size: {
        default: "h-8.5 min-w-9 px-3",
        sm: "h-7 min-w-8 px-2.5 text-[13px]",
        lg: "h-10 min-w-10 px-4",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Toggle({
  className,
  variant,
  size,
  ...props
}: React.ComponentProps<typeof TogglePrimitive.Root> &
  VariantProps<typeof toggleVariants>) {
  return (
    <TogglePrimitive.Root
      data-slot="toggle"
      className={cn(toggleVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Toggle, toggleVariants }
