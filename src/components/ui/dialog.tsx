import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "./button";

const Dialog = DialogPrimitive.Root;
const DialogClose = DialogPrimitive.Close;
const DialogPortal = DialogPrimitive.Portal;

const DialogTrigger = DialogPrimitive.Trigger;

type DialogSize = "sm" | "md" | "lg" | "xl" | "settings" | "preview";

const DIALOG_SIZE_CLASSES: Record<DialogSize, string> = {
  sm: "w-dialog-sm",
  md: "w-dialog-md",
  lg: "w-dialog-lg",
  xl: "w-dialog-xl",
  settings: "h-dialog-settings-h max-h-dialog-settings-max-h w-dialog-settings",
  preview: "w-dialog-preview max-h-lightbox",
};

interface DialogContentProps extends React.ComponentPropsWithoutRef<
  typeof DialogPrimitive.Content
> {
  showCloseButton?: boolean;
  size?: DialogSize;
  /** false 时禁止点击遮罩或按 Escape 关闭，须通过显式按钮关闭（用于表单弹窗防误丢草稿）。 */
  dismissible?: boolean;
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(
  (
    {
      className,
      children,
      showCloseButton = false,
      size = "md",
      dismissible = true,
      onInteractOutside,
      onEscapeKeyDown,
      ...props
    },
    ref,
  ) => (
    <DialogPortal>
      <DialogPrimitive.Overlay className="ui-dialog-overlay fixed inset-0 z-modal bg-overlay backdrop-blur-overlay" />
      <DialogPrimitive.Content
        ref={ref}
        className={cn(
          "ui-dialog-content fixed left-1/2 top-1/2 z-modal-content flex max-h-dialog-max -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-border bg-popover backdrop-blur-glass backdrop-saturate-150 text-popover-foreground shadow-lg focus:outline-none",
          DIALOG_SIZE_CLASSES[size],
          className,
        )}
        onInteractOutside={(event) => {
          onInteractOutside?.(event);
          if (!dismissible) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          onEscapeKeyDown?.(event);
          if (!dismissible) event.preventDefault();
        }}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute right-3 top-3 bg-muted/80 hover:bg-surface-hover"
              aria-label="关闭对话框"
            >
              <X />
            </Button>
          </DialogClose>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  ),
);
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("flex flex-col gap-1.5 border-b border-border-subtle px-5 py-4", className)}
    {...props}
  />
);

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle px-5 py-3.5",
      className,
    )}
    {...props}
  />
);

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn("text-sm font-semibold leading-6 text-foreground", className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-xs leading-5 text-muted-foreground", className)}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
