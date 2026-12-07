import { useLayoutEffect } from "react";
import { useStore } from "ra-core";

import { ThemeProviderContext, type Theme } from "./theme-context";

type ThemeProviderProps = {
  children: React.ReactNode;
  defaultTheme?: Theme;
  storageKey?: string;
};

/**
 * Theme provider that enables light, dark, and system theme modes.
 *
 * @internal
 */
export function ThemeProvider({
  children,
  defaultTheme = "system",
  storageKey = "theme",
  ...props
}: ThemeProviderProps) {
  const [theme, setTheme] = useStore<Theme>(storageKey, defaultTheme);

  useLayoutEffect(() => {
    const root = window.document.documentElement;
    const nuevo =
      theme !== "system"
        ? theme
        : window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
    if (root.classList.contains(nuevo)) return;

    // Sin transiciones mientras cambia: lo que tiene color animado llegaba tarde
    root.classList.add("cambiando-tema");
    root.classList.remove("light", "dark");
    root.classList.add(nuevo);
    window.setTimeout(() => root.classList.remove("cambiando-tema"), 80);
  }, [theme]);

  const value = {
    theme,
    setTheme,
  };

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}
