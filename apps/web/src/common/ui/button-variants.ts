import { cva } from "class-variance-authority"

export const buttonVariants = cva(
  "control inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-sm text-label transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        secondary: "bg-secondary text-secondary-foreground hover:bg-hover",
        primary: "bg-primary text-primary-foreground hover:opacity-90",
        outline: "border border-input bg-background text-foreground hover:bg-hover",
        ghost: "text-foreground hover:bg-hover",
        destructive: "bg-destructive text-destructive-foreground hover:opacity-90",
        link: "text-foreground underline underline-offset-4 hover:text-muted-foreground",
      },
      size: {
        sm: "h-7 px-2.5 text-label-sm",
        default: "h-8 px-3",
        lg: "h-10 px-4 text-body-strong",
        icon: "size-8",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "default",
    },
  },
)
