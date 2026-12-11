import { useEffect, useState } from "react";

export type Theme = "light" | "dark";

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>("light");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    setThemeState(root.classList.contains("dark") ? "dark" : "light");
    setReady(true);

    const observer = new MutationObserver(() => {
      const next: Theme = root.classList.contains("dark") ? "dark" : "light";
      setThemeState((prev) => (prev === next ? prev : next));
    });
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!ready) return;
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("pl-theme", theme);
    } catch {}
  }, [theme, ready]);

  const toggle = () => {
    setReady(true);
    setThemeState((t) => (t === "dark" ? "light" : "dark"));
  };
  return { theme, setTheme: setThemeState, toggle };
}
