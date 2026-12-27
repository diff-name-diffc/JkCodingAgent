import { createContext } from "react";

export interface SidebarLayoutOverride {
  collapsed: boolean;
  onToggle: () => void;
}

export const SidebarLayoutOverrideContext = createContext<SidebarLayoutOverride | null>(null);
