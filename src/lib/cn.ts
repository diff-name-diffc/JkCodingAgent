import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const customMerge = extendTailwindMerge({
  extend: {
    theme: {
      spacing: [
        "control-xs",
        "control-sm",
        "control-md",
        "control-lg",
        "control-xl",
        "control-touch",
        "icon-xs",
        "icon-sm",
        "icon-md",
        "icon-lg",
        "icon-xl",
        "rail",
        "nav-collapsed",
        "window-toolbar",
        "switch-thumb",
        "dialog-sm",
        "dialog-md",
        "dialog-lg",
        "dialog-xl",
        "dialog-settings",
        "dialog-settings-h",
        "dialog-settings-max-h",
        "dialog-preview",
        "dialog-max",
        "lightbox",
        "image-inline",
        "image-viewport",
        "sheet",
        "drawer",
        "toast",
        "chat-column",
        "menu-viewport",
        "overlay-safe",
        "command-list",
        "memo-body",
        "select-trigger-width",
        "menu-trigger-width",
        "popover-trigger-width",
      ],
      leading: ["content"],
      blur: ["overlay"],
      radius: ["inherit"],
    },
    classGroups: {
      z: [
        {
          z: [
            "modal",
            "modal-content",
            "sheet",
            "sheet-content",
            "menu",
            "popover",
            "tooltip",
            "toast",
          ],
        },
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return customMerge(clsx(inputs));
}
