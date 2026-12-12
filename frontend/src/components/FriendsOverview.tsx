"use client";

import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type {
  BalanceCounterpart,
  ConstituentExpense,
  Friend,
} from "@/lib/api";
import {
  getOverviewBalances,
  getOverviewBalanceExpenses,
  requestSettleExpense,
  approveSettlement,
} from "@/lib/api";
import { BalanceDrilldownModal } from "./BalanceDrilldownModal";
import { useTheme } from "./ThemeProvider";
import { formatLabel } from "@/lib/themes";

interface Props {
  currentUserId: string;
  friends: Friend[];
  refreshKey?: number;
  onSettled?: () => void;
}

type StatusFilter = "unsettled" | "all";
type SortMode = "amount" | "owes_you" | "you_owe";

function fmtSigned(n: number): string {
  if (!isFinite(n) || Math.abs(n) < 0.005) return "₹0.00";
  return `${n > 0 ? "+" : "-"}₹${Math.abs(n).toFixed(2)}`;
}

function fmtAbs(n: number): string {
  if (!isFinite(n)) return "₹0.00";
  return `₹${Math.abs(n).toFixed(2)}`;
}

function formatDate(timestampSec: number): string {
  return new Date(timestampSec * 1000).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * Groups balances and constituent unpaid expenses by friend/counterpart,
 * sorted by monetary amount, placed above TagOverview on the Overview tab.
 */
export function FriendsOverview({
  currentUserId,
  friends,
  refreshKey = 0,
  onSettled,
}: Props) {
  const { theme } = useTheme();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("unsettled");
  const [sortMode, setSortMode] = useState<SortMode>("amount");
  const [counterparts, setCounterparts] = useState<BalanceCounterpart[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [filterInput, setFilterInput] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [expensesByUser, setExpensesByUser] = useState<
    Record<string, ConstituentExpense[]>
  >({});
  const [loadingExpensesFor, setLoadingExpensesFor] = useState<Set<string>>(
    new Set(),
  );
  const [expensesErrorByUser, setExpensesErrorByUser] = useState<
    Record<string, string>
  >({});
  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [ledgerTarget, setLedgerTarget] = useState<BalanceCounterpart | null>(
    null,
  );

  const loadBalances = useCallback(async () => {
    setError("");
    try {
      const res = await getOverviewBalances("net", {
        includeSettled: statusFilter === "all",
      });
      setCounterparts(res.counterparts);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load friend balances.",
      );
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    loadBalances();
    setExpensesByUser({});
  }, [loadBalances, refreshKey]);

  const loadUserExpenses = useCallback(async (counterpartId: string) => {
    setLoadingExpensesFor((prev) => new Set(prev).add(counterpartId));
    setExpensesErrorByUser((prev) => {
      const next = { ...prev };
      delete next[counterpartId];
      return next;
    });
    try {
      const res = await getOverviewBalanceExpenses(counterpartId, "net");
      setExpensesByUser((prev) => ({ ...prev, [counterpartId]: res.expenses }));
    } catch (err) {
      setExpensesErrorByUser((prev) => ({
        ...prev,
        [counterpartId]:
          err instanceof Error ? err.message : "Failed to load expenses.",
      }));
    } finally {
      setLoadingExpensesFor((prev) => {
        const next = new Set(prev);
        next.delete(counterpartId);
        return next;
      });
    }
  }, []);

  // Refresh already-expanded drawers when parent refreshKey changes
  useEffect(() => {
    if (refreshKey === 0) return;
    expandedIds.forEach((uid) => {
      loadUserExpenses(uid);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  // Close autocomplete dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node) &&
        inputRef.current &&
        !inputRef.current.contains(e.target as Node)
      ) {
        setShowDropdown(false);
        setHighlightIndex(-1);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const sortedCounterparts = useMemo(() => {
    const list = [...counterparts];
    list.sort((a, b) => {
      if (sortMode === "owes_you") {
        const diff = b.totalAmount - a.totalAmount;
        if (Math.abs(diff) > 0.001) return diff;
      } else if (sortMode === "you_owe") {
        const diff = a.totalAmount - b.totalAmount;
        if (Math.abs(diff) > 0.001) return diff;
      } else {
        const magDiff = Math.abs(b.totalAmount) - Math.abs(a.totalAmount);
        if (Math.abs(magDiff) > 0.001) return magDiff;
        const volA = (a.lentAmount ?? 0) + (a.borrowedAmount ?? 0);
        const volB = (b.lentAmount ?? 0) + (b.borrowedAmount ?? 0);
        if (Math.abs(volB - volA) > 0.001) return volB - volA;
      }
      return a.name.localeCompare(b.name);
    });
    return list;
  }, [counterparts, sortMode]);

  const filteredSuggestions = useMemo(() => {
    const q = filterInput.trim().toLowerCase();
    if (!q) return sortedCounterparts;
    return sortedCounterparts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.username && c.username.toLowerCase().includes(q)) ||
        c.email.toLowerCase().includes(q),
    );
  }, [sortedCounterparts, filterInput]);

  const displayedCounterparts = filteredSuggestions;

  const selectSuggestion = (c: BalanceCounterpart) => {
    setFilterInput(c.name);
    setShowDropdown(false);
    setHighlightIndex(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (highlightIndex >= 0 && highlightIndex < filteredSuggestions.length) {
        selectSuggestion(filteredSuggestions[highlightIndex]);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIndex((prev) =>
        prev < filteredSuggestions.length - 1 ? prev + 1 : 0,
      );
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIndex((prev) =>
        prev > 0 ? prev - 1 : filteredSuggestions.length - 1,
      );
      return;
    }
    if (e.key === "Escape") {
      setShowDropdown(false);
      setHighlightIndex(-1);
    }
  };

  const toggleExpand = (counterpartId: string) => {
    const isCurrentlyExpanded = expandedIds.has(counterpartId);
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (isCurrentlyExpanded) next.delete(counterpartId);
      else next.add(counterpartId);
      return next;
    });
    if (!isCurrentlyExpanded && !expensesByUser[counterpartId]) {
      loadUserExpenses(counterpartId);
    }
  };

  const handleRequestSettle = async (
    counterpartId: string,
    expenseId: string,
  ) => {
    setSettlingId(expenseId);
    try {
      await requestSettleExpense(expenseId);
      await loadUserExpenses(counterpartId);
      await loadBalances();
      onSettled?.();
    } catch (err) {
      console.error("Failed to request settlement:", err);
    } finally {
      setSettlingId(null);
    }
  };

  const handleApproveSettle = async (
    counterpartId: string,
    expenseId: string,
    splitId: string,
  ) => {
    setSettlingId(splitId);
    try {
      await approveSettlement(expenseId, splitId);
      await loadUserExpenses(counterpartId);
      await loadBalances();
      onSettled?.();
    } catch (err) {
      console.error("Failed to approve settlement:", err);
    } finally {
      setSettlingId(null);
    }
  };

  if (!loading && counterparts.length === 0 && friends.length === 0) {
    return null;
  }

  return (
    <div className="card-tactical">
      {/* Header + Status pills */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3 border-b border-tac-border pb-2">
        <h3 className="text-[11px] uppercase tracking-[0.25em] text-tac-muted font-mono">
          {formatLabel("[ Friends by Amount ]", theme)}
        </h3>
        <div className="flex items-center gap-1.5">
          {(
            [
              ["unsettled", "[ UNSETTLED ]"],
              ["all", "[ ALL ]"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`px-2 py-0.5 text-[10px] font-mono border transition-colors ${
                statusFilter === key
                  ? "border-tac-accent text-tac-accent bg-tac-accent/10 font-bold"
                  : "border-tac-border text-tac-dim hover:text-tac-primary"
              }`}
            >
              {formatLabel(label, theme)}
            </button>
          ))}
        </div>
      </div>

      {/* Sort pills */}
      <div className="flex flex-wrap items-center gap-1.5 mb-3">
        {(
          [
            ["amount", "[ BY AMOUNT ]"],
            ["owes_you", "[ OWES YOU ]"],
            ["you_owe", "[ YOU OWE ]"],
          ] as const
        ).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            onClick={() => setSortMode(mode)}
            className={`px-2 py-0.5 text-[10px] font-mono border transition-colors ${
              sortMode === mode
                ? "border-tac-primary text-tac-primary bg-tac-primary/10 font-bold"
                : "border-tac-border/70 text-tac-dim hover:text-tac-muted"
            }`}
          >
            {formatLabel(label, theme)}
          </button>
        ))}
      </div>

      {/* Autocomplete Search Filter */}
      <div className="relative mb-4">
        <input
          ref={inputRef}
          type="text"
          value={filterInput}
          onChange={(e) => {
            setFilterInput(e.target.value);
            setShowDropdown(true);
            setHighlightIndex(-1);
          }}
          onFocus={() => setShowDropdown(true)}
          onKeyDown={handleKeyDown}
          placeholder="Filter by friend..."
          className="input-tactical text-xs"
        />
        {filterInput && (
          <button
            type="button"
            onClick={() => setFilterInput("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-tac-muted hover:text-tac-bright text-xs"
            aria-label="Clear friend filter"
          >
            ✕
          </button>
        )}

        {showDropdown && filteredSuggestions.length > 0 && (
          <div
            ref={dropdownRef}
            className="absolute z-50 left-0 right-0 mt-1 max-h-40 overflow-y-auto border border-tac-border rounded bg-tac-surface shadow-lg"
          >
            {filteredSuggestions.map((c, i) => (
              <button
                key={c.userId}
                type="button"
                onClick={() => selectSuggestion(c)}
                className={`w-full text-left px-3 py-1.5 text-xs font-mono flex items-center justify-between gap-2 transition-colors ${
                  i === highlightIndex
                    ? "bg-tac-accent/20 text-tac-accent"
                    : "text-tac-bright hover:bg-tac-accent/10"
                }`}
              >
                <span className="truncate">
                  {c.name}
                  {c.username && (
                    <span className="text-tac-dim ml-1.5">@{c.username}</span>
                  )}
                </span>
                <span
                  className={`shrink-0 font-bold tabular-nums ${
                    c.totalAmount > 0.005
                      ? "text-tac-accent"
                      : c.totalAmount < -0.005
                        ? "text-red-400"
                        : "text-tac-dim"
                  }`}
                >
                  {fmtSigned(c.totalAmount)}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Body */}
      {loading ? (
        <div className="flex justify-center py-6">
          <div className="spinner-tactical-sm" />
        </div>
      ) : error ? (
        <div className="alert-tactical-error text-xs">{error}</div>
      ) : displayedCounterparts.length === 0 ? (
        <p className="text-xs text-tac-dim font-mono text-center py-4">
          {filterInput.trim()
            ? `No friends matching "${filterInput}"`
            : statusFilter === "unsettled"
              ? "All settled up with your friends! Switch to All to view settled friends."
              : "No friends yet."}
        </p>
      ) : (
        <div className="space-y-2.5">
          {displayedCounterparts.map((c) => {
            const isExpanded = expandedIds.has(c.userId);
            const isLoadingRow = loadingExpensesFor.has(c.userId);
            const rowError = expensesErrorByUser[c.userId];
            const userExpenses = expensesByUser[c.userId] || [];
            const lent = c.lentAmount ?? 0;
            const borrowed = c.borrowedAmount ?? 0;
            const hasMutualOffset = lent > 0.005 && borrowed > 0.005;
            const statusLabel =
              c.totalAmount > 0.005
                ? "OWES YOU"
                : c.totalAmount < -0.005
                  ? "YOU OWE"
                  : "SETTLED";
            const amountColor =
              c.totalAmount > 0.005
                ? "text-tac-accent"
                : c.totalAmount < -0.005
                  ? "text-red-400"
                  : "text-tac-dim";

            return (
              <div
                key={c.userId}
                className="border border-tac-border/70 bg-tac-bg/40 transition-colors"
              >
                {/* Friend Group Header */}
                <button
                  type="button"
                  onClick={() => toggleExpand(c.userId)}
                  className="w-full text-left px-3 py-2.5 flex items-center justify-between gap-3 hover:bg-tac-accent/5 transition-colors"
                  aria-expanded={isExpanded}
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <span className="text-tac-muted mt-0.5 shrink-0">
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs sm:text-sm font-mono font-bold text-tac-primary truncate">
                          {c.name}
                        </span>
                        {c.username && (
                          <span className="text-[10px] text-tac-dim font-mono truncate">
                            @{c.username}
                          </span>
                        )}
                        {c.isFriend === false && (
                          <span className="text-[9px] px-1.5 py-0.5 border border-tac-border text-tac-dim font-mono uppercase">
                            GROUP MEMBER
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 flex-wrap mt-0.5 text-[10px] font-mono text-tac-dim">
                        <span>
                          {c.expenseCount === 0
                            ? "SETTLED"
                            : `${c.expenseCount} expense${c.expenseCount !== 1 ? "s" : ""}`}
                        </span>
                        {hasMutualOffset && (
                          <span className="text-[10px]">
                            •{" "}
                            <span className="text-tac-accent/80">
                              LENT {fmtAbs(lent)}
                            </span>{" "}
                            ·{" "}
                            <span className="text-red-400/80">
                              OWE {fmtAbs(borrowed)}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0 font-mono">
                    <span className="block text-[9px] uppercase tracking-wider text-tac-muted">
                      {statusLabel}
                    </span>
                    <span className={`text-xs sm:text-sm font-bold tabular-nums ${amountColor}`}>
                      {fmtSigned(c.totalAmount)}
                    </span>
                  </div>
                </button>

                {/* Inline Expanded Constituent Expenses */}
                {isExpanded && (
                  <div className="border-t border-tac-border/50 px-3 py-2.5 space-y-2 bg-tac-bg/70">
                    {isLoadingRow ? (
                      <div className="flex justify-center py-3">
                        <div className="spinner-tactical-sm" />
                      </div>
                    ) : rowError ? (
                      <p className="text-[11px] text-red-400 font-mono">
                        {rowError}
                      </p>
                    ) : userExpenses.length === 0 ? (
                      <p className="text-[11px] text-tac-dim font-mono py-1">
                        No active unsettled expenses with {c.name}.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {userExpenses.map((exp) => {
                          const amPayer = exp.payerId === currentUserId;
                          const iOwe = !amPayer && exp.isPaid === 0;
                          return (
                            <div
                              key={exp.splitId || exp.id}
                              className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 py-1.5 px-2.5 border border-tac-border/40 bg-tac-surface/50 text-xs font-mono"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-tac-primary truncate">
                                    {exp.name}
                                  </span>
                                  {exp.groupName && exp.groupName !== "null" && (
                                    <span className="badge-tactical-green text-[9px] py-0 px-1.5">
                                      {exp.groupName}
                                    </span>
                                  )}
                                  {exp.tags.map((t) => (
                                    <span
                                      key={t}
                                      className="text-[9px] text-tac-muted border border-tac-border px-1 rounded"
                                    >
                                      #{t}
                                    </span>
                                  ))}
                                </div>
                                <p className="text-[10px] text-tac-dim mt-0.5">
                                  {formatDate(exp.createdAt)} • Bill{" "}
                                  {fmtAbs(exp.totalExpenseAmount)}
                                </p>
                              </div>

                              <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                                <span
                                  className={`font-bold tabular-nums ${
                                    amPayer ? "text-tac-accent" : "text-red-400"
                                  }`}
                                >
                                  {amPayer ? "+" : "-"}
                                  {fmtAbs(exp.mySplitAmount)}
                                </span>

                                {exp.isPaid === 1 ? (
                                  <span className="text-[10px] text-tac-accent font-bold">
                                    ✓ SETTLED
                                  </span>
                                ) : exp.settlementRequested === 1 ? (
                                  amPayer ? (
                                    <button
                                      type="button"
                                      disabled={settlingId === exp.splitId}
                                      onClick={() =>
                                        handleApproveSettle(
                                          c.userId,
                                          exp.id,
                                          exp.splitId,
                                        )
                                      }
                                      className="btn-tactical-primary text-[9px] py-0.5 px-2"
                                    >
                                      {settlingId === exp.splitId
                                        ? formatLabel("[ APPROVING... ]", theme)
                                        : formatLabel("[ APPROVE SETTLE ]", theme)}
                                    </button>
                                  ) : (
                                    <span className="text-[10px] text-amber-400 font-bold">
                                      SETTLE REQUESTED
                                    </span>
                                  )
                                ) : iOwe ? (
                                  <button
                                    type="button"
                                    disabled={settlingId === exp.id}
                                    onClick={() =>
                                      handleRequestSettle(c.userId, exp.id)
                                    }
                                    className="btn-tactical-primary text-[9px] py-0.5 px-2"
                                  >
                                    {settlingId === exp.id
                                      ? formatLabel("[ REQUESTING... ]", theme)
                                      : formatLabel("[ REQUEST SETTLE ]", theme)}
                                  </button>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => setLedgerTarget(c)}
                        className="text-[10px] font-mono font-bold text-tac-primary hover:text-tac-accent transition-colors"
                      >
                        {formatLabel("[ OPEN FULL LEDGER → ]", theme)}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {ledgerTarget && (
        <BalanceDrilldownModal
          open={Boolean(ledgerTarget)}
          onClose={() => setLedgerTarget(null)}
          title={`${ledgerTarget.name} Ledger`}
          type="total_spent"
          currentUserId={currentUserId}
          initialCounterpart={ledgerTarget}
          onSettled={() => {
            loadBalances();
            onSettled?.();
          }}
        />
      )}
    </div>
  );
}
