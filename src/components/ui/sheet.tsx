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
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    size?: SheetSize;
    side?: "left" | "right";
  }
>(({ className, children, size = "sm", side = "right", ...props }, ref) => (
  <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="ui-dialog-overlay fixed inset-0 z-sheet bg-overlay backdrop-blur-overlay" />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        "fixed inset-y-0 z-sheet-content flex flex-col border-border bg-popover backdrop-blur-glass backdrop-saturate-150 text-popover-foreground shadow-lg focus:outline-none",
        side === "right"
          ? "ui-sheet-content right-0 border-l"
          : "left-0 border-r motion-safe:animate-fade-in",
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
