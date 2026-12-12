"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import {
  updatePalette,
  updateTheme,
  type PaletteId,
  type ThemeId,
} from "@/lib/api";
import {
  DEFAULT_PALETTE,
  DEFAULT_THEME,
  isValidPalette,
  isValidTheme,
} from "@/lib/themes";

const THEME_STORAGE_KEY = "split_theme";
const PALETTE_STORAGE_KEY = "split_palette";

interface ThemeContextValue {
  /** Active rendered theme (always resolves to a valid ThemeId, defaulting to 'tactical'). */
  theme: ThemeId;
  /** Persisted theme on the user's account (`null` = not yet selected). */
  savedTheme: ThemeId | null | undefined;
  /** Active rendered color palette (always resolves to a valid PaletteId, defaulting to 'phosphor-green'). */
  palette: PaletteId;
  /** True when a signed-in user has `theme === null` and hasn't dismissed the prompt this session. */
  shouldPromptTheme: boolean;
  /** Persist and apply a theme selection. */
  selectTheme: (nextTheme: ThemeId) => Promise<void>;
  /** Persist and apply a color palette selection. */
  selectPalette: (nextPalette: PaletteId) => Promise<void>;
  /** Dismiss the sign-in prompt for this session only (keeps DB theme as NULL, renders 'tactical'). */
  dismissThemePrompt: () => void;
  /** Sync theme & palette state when user session loads, changes, or logs out. */
  syncUserTheme: (
    userTheme: ThemeId | null | undefined,
    isAuthenticated: boolean,
    userPalette?: PaletteId | null | undefined,
  ) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function applyThemeToDom(theme: ThemeId, palette: PaletteId) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.palette = palette;
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<ThemeId>(DEFAULT_THEME);
  const [savedTheme, setSavedTheme] = useState<ThemeId | null | undefined>(
    undefined,
  );
  const [palette, setPalette] = useState<PaletteId>(DEFAULT_PALETTE);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [promptDismissed, setPromptDismissed] = useState(false);

  // Hydrate initial theme & palette from localStorage to minimize flash
  useEffect(() => {
    if (typeof window === "undefined") return;
    const cachedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    const cachedPalette = localStorage.getItem(PALETTE_STORAGE_KEY);
    const initialTheme = isValidTheme(cachedTheme)
      ? cachedTheme
      : DEFAULT_THEME;
    const initialPalette = isValidPalette(cachedPalette)
      ? cachedPalette
      : DEFAULT_PALETTE;
    setTheme(initialTheme);
    setPalette(initialPalette);
    applyThemeToDom(initialTheme, initialPalette);
  }, []);

  // Keep DOM attributes synced whenever theme or palette changes
  useEffect(() => {
    applyThemeToDom(theme, palette);
  }, [theme, palette]);

  const syncUserTheme = useCallback(
    (
      userTheme: ThemeId | null | undefined,
      authenticated: boolean,
      userPalette?: PaletteId | null | undefined,
    ) => {
      setIsAuthenticated(authenticated);

      if (!authenticated) {
        setSavedTheme(undefined);
        setPromptDismissed(false);
        setTheme(DEFAULT_THEME);
        setPalette(DEFAULT_PALETTE);
        if (typeof window !== "undefined") {
          localStorage.setItem(THEME_STORAGE_KEY, DEFAULT_THEME);
          localStorage.setItem(PALETTE_STORAGE_KEY, DEFAULT_PALETTE);
        }
        return;
      }

      const normalizedTheme = isValidTheme(userTheme) ? userTheme : null;
      setSavedTheme(normalizedTheme);
      const effectiveTheme = normalizedTheme ?? DEFAULT_THEME;
      setTheme(effectiveTheme);

      const effectivePalette = isValidPalette(userPalette)
        ? userPalette
        : DEFAULT_PALETTE;
      setPalette(effectivePalette);

      if (typeof window !== "undefined") {
        localStorage.setItem(THEME_STORAGE_KEY, effectiveTheme);
        localStorage.setItem(PALETTE_STORAGE_KEY, effectivePalette);
      }
    },
    [],
  );

  const selectTheme = useCallback(
    async (nextTheme: ThemeId) => {
      const previousTheme = theme;
      const previousSaved = savedTheme;

      setTheme(nextTheme);
      setSavedTheme(nextTheme);
      setPromptDismissed(true);
      if (typeof window !== "undefined") {
        localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
      }

      try {
        await updateTheme(nextTheme);
      } catch (err) {
        setTheme(previousTheme);
        setSavedTheme(previousSaved);
        if (typeof window !== "undefined") {
          localStorage.setItem(THEME_STORAGE_KEY, previousTheme);
        }
        throw err;
      }
    },
    [theme, savedTheme],
  );

  const selectPalette = useCallback(
    async (nextPalette: PaletteId) => {
      const previousPalette = palette;

      setPalette(nextPalette);
      if (typeof window !== "undefined") {
        localStorage.setItem(PALETTE_STORAGE_KEY, nextPalette);
      }

      try {
        await updatePalette(nextPalette);
      } catch (err) {
        setPalette(previousPalette);
        if (typeof window !== "undefined") {
          localStorage.setItem(PALETTE_STORAGE_KEY, previousPalette);
        }
        throw err;
      }
    },
    [palette],
  );

  const dismissThemePrompt = useCallback(() => {
    setPromptDismissed(true);
    setTheme(DEFAULT_THEME);
    if (typeof window !== "undefined") {
      localStorage.setItem(THEME_STORAGE_KEY, DEFAULT_THEME);
    }
  }, []);

  const shouldPromptTheme =
    isAuthenticated && savedTheme === null && !promptDismissed;

  return (
    <ThemeContext.Provider
      value={{
        theme,
        savedTheme,
        palette,
        shouldPromptTheme,
        selectTheme,
        selectPalette,
        dismissThemePrompt,
        syncUserTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}
