"use client";

import { useState } from "react";
import { Check, Palette } from "lucide-react";
import type { PaletteId, ThemeId } from "@/lib/api";
import { PALETTES, THEMES } from "@/lib/themes";
import { useTheme } from "./ThemeProvider";
import { Modal } from "./Modal";

interface ThemeSelectorModalProps {
  /** True when opened automatically after sign-in because user.theme is NULL. */
  isOnboardingPrompt?: boolean;
  onClose: () => void;
  onSaved?: (theme: ThemeId, palette: PaletteId) => void;
}

export function ThemeSelectorModal({
  isOnboardingPrompt = false,
  onClose,
  onSaved,
}: ThemeSelectorModalProps) {
  const {
    theme: activeTheme,
    palette: activePalette,
    selectTheme,
    selectPalette,
    dismissThemePrompt,
  } = useTheme();
  const [selectedTheme, setSelectedTheme] = useState<ThemeId>(activeTheme);
  const [selectedPalette, setSelectedPalette] =
    useState<PaletteId>(activePalette);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const activePaletteMeta = PALETTES.find((p) => p.id === selectedPalette);

  const handlePreviewPalette = (paletteId: PaletteId) => {
    setSelectedPalette(paletteId);
    if (typeof document !== "undefined") {
      document.documentElement.dataset.palette = paletteId;
    }
  };

  const handleClose = () => {
    // Restore active palette if user cancels/skips after live-previewing
    if (typeof document !== "undefined") {
      document.documentElement.dataset.palette = activePalette;
    }
    if (isOnboardingPrompt) {
      dismissThemePrompt();
    }
    onClose();
  };

  const handleApply = async () => {
    setSaving(true);
    setError("");
    try {
      const tasks: Promise<void>[] = [];
      if (isOnboardingPrompt || selectedTheme !== activeTheme) {
        tasks.push(selectTheme(selectedTheme));
      }
      if (selectedPalette !== activePalette) {
        tasks.push(selectPalette(selectedPalette));
      }
      await Promise.all(tasks);
      onSaved?.(selectedTheme, selectedPalette);
      onClose();
    } catch (err) {
      if (typeof document !== "undefined") {
        document.documentElement.dataset.palette = activePalette;
      }
      setError(
        err instanceof Error
          ? err.message
          : "Failed to save appearance preferences",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={
        activeTheme === "material-you"
          ? "Appearance & Theme"
          : "[ SELECT INTERFACE THEME ]"
      }
      onClose={handleClose}
      maxWidth="max-w-xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleClose}
            disabled={saving}
            className="btn-tactical-ghost text-xs"
          >
            {isOnboardingPrompt
              ? activeTheme === "material-you"
                ? "Skip for now (use Tactical)"
                : "[ SKIP FOR NOW ]"
              : activeTheme === "material-you"
                ? "Cancel"
                : "[ CANCEL ]"}
          </button>
          <button
            type="button"
            onClick={handleApply}
            disabled={saving}
            className="btn-tactical-primary text-xs"
          >
            {saving
              ? activeTheme === "material-you"
                ? "Saving..."
                : "[ SAVING... ]"
              : activeTheme === "material-you"
                ? "Apply"
                : "[ APPLY ]"}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        <p className="text-xs text-tac-muted font-mono leading-relaxed">
          {isOnboardingPrompt
            ? "Select your preferred interface style and color palette. You can switch anytime from the header."
            : "Switch between available interface themes and color palettes."}
        </p>

        {error && <div className="alert-tactical-error">{error}</div>}

        {/* Theme cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {THEMES.map((t) => {
            const isSelected = selectedTheme === t.id;
            const isMaterial = t.id === "material-you";

            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSelectedTheme(t.id)}
                className={`text-left p-4 border transition-all duration-150 flex flex-col justify-between gap-3 ${
                  isMaterial ? "rounded-2xl" : "rounded-none"
                } ${
                  isSelected
                    ? "border-tac-accent bg-tac-border/40 ring-1 ring-tac-accent/40"
                    : "border-tac-border bg-tac-bg/60 hover:border-tac-border-active"
                }`}
              >
                {/* Mini Visual Preview */}
                <div className="space-y-2.5 w-full">
                  <div
                    className={`w-full p-2.5 bg-tac-surface border border-tac-border flex items-center justify-between ${
                      isMaterial ? "rounded-xl shadow-md" : "rounded-none"
                    }`}
                  >
                    <span
                      className={`text-[11px] font-bold text-tac-accent ${
                        isMaterial
                          ? "font-sans tracking-normal"
                          : "font-mono uppercase tracking-[0.15em]"
                      }`}
                    >
                      {isMaterial ? "Split" : "[ SPLIT ]"}
                    </span>
                    <span
                      className={`px-2 py-0.5 text-[10px] border ${
                        isMaterial
                          ? "rounded-full bg-tac-border text-tac-bright border-transparent font-sans font-semibold"
                          : "rounded-none bg-tac-bg text-tac-primary border-tac-border-active font-mono uppercase"
                      }`}
                    >
                      {isMaterial ? "Action" : "[ ACTION ]"}
                    </span>
                  </div>

                  {/* Title & Badge */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Palette className="w-3.5 h-3.5 text-tac-accent shrink-0" />
                      <span className="text-sm font-bold text-tac-primary font-mono">
                        {t.name}
                      </span>
                    </div>
                    {isSelected ? (
                      <span className="inline-flex items-center gap-1 text-[10px] text-tac-bright font-bold font-mono">
                        <Check className="w-3.5 h-3.5" />
                        {activeTheme === "material-you" ? "Selected" : "ACTIVE"}
                      </span>
                    ) : (
                      <span className="badge-tactical-green">{t.badge}</span>
                    )}
                  </div>

                  <p className="text-xs text-tac-muted font-mono leading-relaxed">
                    {t.description}
                  </p>
                </div>

                {/* Metadata footer */}
                <div className="flex items-center gap-2 pt-2 border-t border-tac-border/50 w-full text-[10px] text-tac-dim font-mono">
                  <span>{t.fontLabel}</span>
                  <span>•</span>
                  <span>{t.shapeLabel}</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Color Palette Dots */}
        <div className="pt-3 border-t border-tac-border space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] uppercase tracking-[0.2em] text-tac-muted font-mono">
              {activeTheme === "material-you"
                ? "Color Palette"
                : "[ COLOR PALETTE ]"}
            </span>
            <span className="text-xs text-tac-accent font-mono font-bold">
              {activePaletteMeta?.name}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {PALETTES.map((p) => {
              const isSelected = selectedPalette === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handlePreviewPalette(p.id)}
                  title={p.name}
                  aria-label={`Select ${p.name} color palette`}
                  aria-pressed={isSelected}
                  style={{
                    backgroundColor: p.swatchHex,
                    boxShadow: isSelected
                      ? `0 0 0 2px ${p.bgHex}, 0 0 0 4px ${p.swatchHex}`
                      : `inset 0 0 0 2px ${p.bgHex}55`,
                  }}
                  className="w-8 h-8 rounded-full flex items-center justify-center transition-transform duration-150 hover:scale-110 focus:outline-none"
                >
                  {isSelected && (
                    <Check
                      className="w-4 h-4 stroke-[3]"
                      style={{ color: p.bgHex }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </Modal>
  );
}
