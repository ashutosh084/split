"use client";

import type { Group, GroupBalanceSummary } from "@/lib/api";
import { useInfiniteScroll } from "@/hooks/useInfiniteScroll";
import { useTheme } from "./ThemeProvider";
import { formatLabel } from "@/lib/themes";

interface Props {
  groups: Group[];
  loading: boolean;
  balances: Record<string, GroupBalanceSummary>;
  loadingBalanceIds: Set<string>;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onSelectGroup: (groupId: string) => void;
}

function fmt(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "₹0.00";
  return `₹${n.toFixed(2)}`;
}

export function GroupsList({
  groups,
  loading,
  balances,
  loadingBalanceIds,
  hasMore,
  loadingMore,
  onLoadMore,
  onSelectGroup,
}: Props) {
  const { theme } = useTheme();
  const sentinelRef = useInfiniteScroll({
    hasMore,
    isLoading: loading || loadingMore,
    onLoadMore,
  });

  if (loading && groups.length === 0) {
    return (
      <div className="flex justify-center py-16">
        <div className="spinner-tactical" />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <h3 className="text-[11px] uppercase tracking-[0.25em] text-tac-muted font-mono">
        {formatLabel("[ Your Groups ]", theme)}
      </h3>

      {groups.length === 0 ? (
        <div className="card-tactical text-center text-tac-dim py-12 font-mono text-xs uppercase tracking-wider">
          No groups yet. Create one to organize expenses for an activity.
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            {groups.map((group) => {
              const balance = balances[group.id];
              const isBalanceLoading =
                loadingBalanceIds.has(group.id) || balance === undefined;
              const netBalance = balance?.netBalance ?? 0;

              return (
                <button
                  key={group.id}
                  onClick={() => onSelectGroup(group.id)}
                  className="card-tactical hover:border-tac-border-active transition-colors text-left"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-mono text-sm text-tac-primary">
                      {group.name}
                    </h4>
                    <span className="badge-tactical-green">
                      {group.memberCount}{" "}
                      {group.memberCount === 1 ? "MEMBER" : "MEMBERS"}
                    </span>
                  </div>
                  {group.description && (
                    <p className="text-xs text-tac-dim mt-1.5 font-mono line-clamp-2">
                      {group.description}
                    </p>
                  )}
                  {isBalanceLoading ? (
                    <div
                      className="h-4 w-32 mt-2 bg-tac-border/60 animate-pulse"
                      style={{ borderRadius: "var(--radius-badge)" }}
                      aria-label="Loading balance"
                    />
                  ) : (
                    <p
                      className={`text-xs mt-2 font-mono ${
                        netBalance > 0
                          ? "text-tac-accent"
                          : netBalance < 0
                            ? "text-red-400"
                            : "text-tac-dim"
                      }`}
                    >
                      {netBalance > 0
                        ? `YOU LENT ${fmt(netBalance)}`
                        : netBalance < 0
                          ? `YOU OWE ${fmt(Math.abs(netBalance))}`
                          : "SETTLED UP"}
                    </p>
                  )}
                  <p className="text-[10px] text-tac-dim mt-2 font-mono uppercase tracking-wider">
                    {formatLabel("[ OPEN GROUP ]", theme)}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Infinite scroll sentinel */}
          <div ref={sentinelRef} className="h-1" aria-hidden="true" />

          {loadingMore && (
            <div className="flex items-center justify-center gap-2 py-4 text-xs font-mono text-tac-muted uppercase tracking-wider">
              <div className="spinner-tactical-sm" />
              <span>
                {theme === "material-you"
                  ? "Loading more groups..."
                  : "[ LOADING MORE GROUPS... ]"}
              </span>
            </div>
          )}

          {hasMore && !loadingMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={onLoadMore}
                className="btn-tactical-ghost text-xs px-5 py-2"
              >
                {formatLabel("[ LOAD MORE ]", theme)}
              </button>
            </div>
          )}

          {!hasMore && groups.length > 0 && (
            <p className="text-center text-[10px] text-tac-dim font-mono uppercase tracking-[0.2em] pt-2">
              {formatLabel("[ END OF GROUPS ]", theme)}
            </p>
          )}
        </>
      )}
    </div>
  );
}
