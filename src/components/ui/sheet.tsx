import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cn } from "../../lib/cn";

const Sheet = DialogPrimitive.Root;

type SheetSize = "sm" | "md" | "lg";

const SHEET_SIZE_CLASSES: Record<SheetSize, string> = {
  sm: "w-sheet",
  md: "w-dialog-md",
  lg: "w-dialog-lg",
};

const SheetContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { size?: SheetSize }
>(({ className, children, size = "sm", ...props }, ref) => (
  <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="ui-dialog-overlay fixed inset-0 z-sheet bg-overlay" />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        "ui-sheet-content fixed inset-y-0 right-0 z-sheet-content flex flex-col border-l border-border bg-card text-card-foreground shadow-lg focus:outline-none",
        SHEET_SIZE_CLASSES[size],
        className,
      )}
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
