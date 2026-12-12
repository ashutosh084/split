"use client";

import { useEffect } from "react";
import { useTheme } from "./ThemeProvider";
import { formatLabel } from "@/lib/themes";

interface ModalProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** Anchored content rendered below the scrollable body (e.g. submit button). */
  footer?: React.ReactNode;
  maxWidth?: string;
  maxHeight?: string;
}

/**
 * Full-screen modal window that overlays the page.
 * Locks body scroll while open and closes on Escape or backdrop click.
 */
export function Modal({
  title,
  onClose,
  children,
  footer,
  maxWidth = "max-w-lg",
  maxHeight = "max-h-[90vh] sm:max-h-[85vh]",
}: ModalProps) {
  const { theme } = useTheme();
  // Lock body scroll while the modal is open so only the window scrolls
  useEffect(() => {
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = original;
    };
  }, []);

  // Close on Escape key
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/80 backdrop-blur-sm"
        onClick={onClose}
      />

      {/* Window */}
      <div
        className={`relative w-full ${maxWidth} ${maxHeight} flex flex-col bg-tac-surface border border-tac-border shadow-2xl z-10 my-auto overflow-hidden rounded-[var(--radius-card)]`}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-2.5 sm:py-3 border-b border-tac-border shrink-0 gap-3">
          <h3 className="text-xs sm:text-sm font-bold uppercase tracking-wider text-tac-primary font-mono truncate min-w-0 pr-1">
            {formatLabel(title, theme)}
          </h3>
          <button
            onClick={onClose}
            className="btn-tactical-ghost text-[10px] sm:text-[11px] px-2.5 py-1 font-bold shrink-0"
            aria-label="Close"
          >
            {theme === "material-you" ? "Close" : "[ CLOSE ]"}
          </button>
        </div>

        {/* Scrollable content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4">
          {children}
        </div>

        {/* Anchored footer */}
        {footer && (
          <div className="px-4 sm:px-5 py-3 border-t border-tac-border shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
