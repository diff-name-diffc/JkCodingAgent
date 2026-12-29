import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/cn";

const buttonVariants = cva(
  "inline-flex shrink-0 pointer-coarse:min-h-control-touch pointer-coarse:min-w-control-touch cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-icon-md [&_svg]:shrink-0 [&_svg]:stroke-2",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-xs hover:bg-primary-hover",
        destructive: "bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/90",
        outline:
          "border border-control-border bg-card backdrop-blur-glass text-foreground shadow-xs hover:bg-surface-hover",
        secondary:
          "border border-border-subtle bg-secondary text-secondary-foreground hover:bg-surface-hover",
        ghost: "text-foreground-secondary hover:bg-surface-hover hover:text-foreground",
        link: "text-link underline-offset-4 hover:text-link-hover hover:underline",
      },
      size: {
        xs: "h-control-xs rounded-md px-2 text-xs",
        default: "h-control-md px-3",
        sm: "h-control-sm rounded-md px-2.5 text-xs",
        lg: "h-control-lg rounded-lg px-4 text-md",
        icon: "size-control-md",
        "icon-sm": "size-control-sm rounded-md [&_svg]:size-icon-sm",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, type, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        type={asChild ? undefined : (type ?? "button")}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { Button };
