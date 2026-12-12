"use client";

import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useTheme } from "./ThemeProvider";
import { formatLabel } from "@/lib/themes";

interface Props {
  onRefresh: () => Promise<void>;
  enabled?: boolean;
  children: React.ReactNode;
}

const DEADZONE_PX = 10;
const PREVENT_DEFAULT_PX = 8;
const TRIGGER_PULL_PX = 56;
const MAX_PULL_PX = 84;

function hasModalOrScrolledAncestor(target: EventTarget | null): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== document.body) {
    if (
      node.getAttribute("role") === "dialog" ||
      node.getAttribute("aria-modal") === "true" ||
      (node.classList.contains("fixed") && node.classList.contains("inset-0"))
    ) {
      return true;
    }
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      node.scrollTop > 0
    ) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * Custom touch-driven pull-to-refresh wrapper that suppresses Chrome's native
 * full-page reload via `overscroll-behavior-y: contain` + conditional touch
 * guard, showing a Chrome-style floating overlay from the top viewport border
 * ONLY while actively pulling or syncing.
 */
export function PullToRefresh({
  onRefresh,
  enabled = true,
  children,
}: Props) {
  const { theme } = useTheme();
  const [pullPx, setPullPx] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const pullPxRef = useRef(0);
  const isRefreshingRef = useRef(false);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  const gestureRef = useRef<{
    armed: boolean;
    active: boolean;
    rejected: boolean;
    startX: number;
    startY: number;
  }>({
    armed: false,
    active: false,
    rejected: false,
    startX: 0,
    startY: 0,
  });

  useEffect(() => {
    if (!enabled) {
      pullPxRef.current = 0;
      setPullPx(0);
      return;
    }

    const onTouchStart = (e: TouchEvent) => {
      if (isRefreshingRef.current || e.touches.length !== 1) {
        gestureRef.current.armed = false;
        return;
      }
      const scrollTop =
        window.scrollY || document.documentElement.scrollTop || 0;
      if (scrollTop > 0 || hasModalOrScrolledAncestor(e.target)) {
        gestureRef.current.armed = false;
        return;
      }
      gestureRef.current = {
        armed: true,
        active: false,
        rejected: false,
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const g = gestureRef.current;
      if (!g.armed || g.rejected || isRefreshingRef.current || e.touches.length !== 1) {
        return;
      }

      const dx = e.touches[0].clientX - g.startX;
      const dy = e.touches[0].clientY - g.startY;

      if (!g.active) {
        if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > PREVENT_DEFAULT_PX) {
          g.rejected = true;
          return;
        }
        if (dy < 0) {
          g.rejected = true;
          return;
        }
        const scrollTop =
          window.scrollY || document.documentElement.scrollTop || 0;
        if (scrollTop > 0) {
          g.rejected = true;
          return;
        }
        if (dy > PREVENT_DEFAULT_PX) {
          g.active = true;
        }
      }

      if (g.active && dy > PREVENT_DEFAULT_PX) {
        if (e.cancelable) e.preventDefault();
        const nextPull =
          dy <= DEADZONE_PX
            ? 0
            : Math.min(MAX_PULL_PX, (dy - DEADZONE_PX) * 0.45);
        pullPxRef.current = nextPull;
        setPullPx(nextPull);
      }
    };

    const onTouchEnd = async () => {
      const g = gestureRef.current;
      g.armed = false;
      g.active = false;
      g.rejected = false;

      const finalPull = pullPxRef.current;
      if (finalPull >= TRIGGER_PULL_PX && !isRefreshingRef.current) {
        isRefreshingRef.current = true;
        setIsRefreshing(true);
        pullPxRef.current = 0;
        setPullPx(0);
        const startedAt = Date.now();
        try {
          await onRefreshRef.current();
        } finally {
          const elapsed = Date.now() - startedAt;
          if (elapsed < 300) {
            await new Promise((r) => setTimeout(r, 300 - elapsed));
          }
          isRefreshingRef.current = false;
          setIsRefreshing(false);
        }
      } else if (finalPull > 0) {
        pullPxRef.current = 0;
        setPullPx(0);
      }
    };

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchEnd, { passive: true });

    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [enabled]);

  const isVisible = isRefreshing || pullPx > 0;
  const isReady = pullPx >= TRIGGER_PULL_PX;
  const progress = Math.min(1, pullPx / TRIGGER_PULL_PX);
  const rotationDeg = Math.round(progress * 270);

  const transformStyle = isRefreshing
    ? "translate(-50%, 16px)"
    : pullPx > 0
      ? `translate(-50%, calc(-100% + ${pullPx}px))`
      : "translate(-50%, -100%)";

  const label = isRefreshing
    ? formatLabel("[ SYNCING DATA... ]", theme)
    : isReady
      ? formatLabel("[ RELEASE TO RELOAD ]", theme)
      : formatLabel("[ PULL TO RELOAD ]", theme);

  return (
    <>
      <div
        aria-live="polite"
        style={{
          transform: transformStyle,
          opacity: isRefreshing ? 1 : isVisible ? Math.min(1, pullPx / 28) : 0,
        }}
        className={`fixed top-0 left-1/2 z-40 pointer-events-none select-none flex items-center gap-2 px-3.5 py-2 border shadow-lg font-mono text-[11px] uppercase tracking-wider bg-tac-surface/95 backdrop-blur-sm ${
          pullPx > 0 && !isRefreshing ? "" : "transition-all duration-200"
        } ${
          theme === "material-you" ? "rounded-full" : ""
        } ${
          isReady || isRefreshing
            ? "border-tac-accent text-tac-accent"
            : "border-tac-border text-tac-primary"
        }`}
      >
        {isRefreshing ? (
          <span className="spinner-tactical-sm w-3.5 h-3.5" />
        ) : (
          <RefreshCw
            className="w-3.5 h-3.5 shrink-0"
            style={{ transform: `rotate(${rotationDeg}deg)` }}
          />
        )}
        <span>{label}</span>
      </div>
      {children}
    </>
  );
}
