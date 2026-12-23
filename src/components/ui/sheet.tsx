import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cn } from "../../lib/cn";

const Sheet = DialogPrimitive.Root;

const SheetContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { width?: string }
>(({ className, children, width, style, ...props }, ref) => (
  <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="ui-dialog-overlay fixed inset-0 z-[110] bg-[var(--overlay)]" />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        "ui-sheet-content fixed inset-y-0 right-0 z-[111] flex w-[min(420px,calc(100vw-2rem))] flex-col border-l border-border bg-card text-card-foreground shadow-lg focus:outline-none",
        className,
      )}
      style={width ? { ...style, width } : style}
      {...props}
    >
      {children}
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>
));
SheetContent.displayName = "SheetContent";

const SheetTitle = DialogPrimitive.Title;
const SheetDescription = DialogPrimitive.Description;

export { Sheet, SheetContent, SheetTitle, SheetDescription };
