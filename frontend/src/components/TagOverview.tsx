"use client";

import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { ArrowLeftRight, ChevronDown, ChevronUp } from "lucide-react";
import type { Expense, TagSummaryItem } from "@/lib/api";
import { getExpenses, getTagSummary, isTransferExpense } from "@/lib/api";
import { useTheme } from "./ThemeProvider";
import { formatLabel } from "@/lib/themes";

interface Props {
  currentUserId: string;
  refreshKey?: number;
}

interface ExpandedTagState {
  expenses: Expense[];
  nextCursor: string | null;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
}

/**
 * Deferred server-aggregated tag breakdown covering the user's entire expense history.
 * Loads tag summary asynchronously so Overview paints immediately, and fetches
 * constituent expenses lazily only when a tag group is expanded.
 */
export function TagOverview({ currentUserId, refreshKey = 0 }: Props) {
  const { theme } = useTheme();
  const [tags, setTags] = useState<TagSummaryItem[]>([]);
  const [untaggedCount, setUntaggedCount] = useState(0);
  const [untaggedTotal, setUntaggedTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filterInput, setFilterInput] = useState("");
  const [showDropdown, setShowDropdown] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(-1);
  const [expanded, setExpanded] = useState<Record<string, ExpandedTagState>>({});
  const [openTags, setOpenTags] = useState<Set<string>>(new Set());
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const loadSummary = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await getTagSummary();
      setTags(res.tags);
      setUntaggedCount(res.untaggedCount);
      setUntaggedTotal(res.untaggedTotal);
      // Reset cached expansions on refresh so stale totals don't linger
      setExpanded({});
      setOpenTags(new Set());
    } catch (err) {
      console.error("Failed to load tag summary:", err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary(refreshKey > 0);
  }, [refreshKey, loadSummary]);

  const allTagNames = useMemo(() => tags.map((t) => t.name), [tags]);

  const filteredSuggestions = useMemo(() => {
    if (!filterInput.trim()) return allTagNames;
    const q = filterInput.toLowerCase();
    return allTagNames.filter((name) => name.toLowerCase().includes(q));
  }, [allTagNames, filterInput]);

  const displayedTags = useMemo(() => {
    if (!filterInput.trim()) return tags;
    const q = filterInput.toLowerCase();
    return tags.filter((t) => t.name.toLowerCase().includes(q));
  }, [tags, filterInput]);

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

  const fetchTagExpenses = useCallback(
    async (tagKey: string, cursor?: string | null) => {
      setExpanded((prev) => {
        const existing = prev[tagKey];
        return {
          ...prev,
          [tagKey]: {
            expenses: existing?.expenses || [],
            nextCursor: existing?.nextCursor || null,
            hasMore: existing?.hasMore || false,
            loading: !cursor,
            loadingMore: Boolean(cursor),
          },
        };
      });

      try {
        const res = await getExpenses({ tag: tagKey, limit: 20, cursor });
        setExpanded((prev) => {
          const existing = cursor ? prev[tagKey]?.expenses || [] : [];
          const seen = new Set(existing.map((e) => e.id));
          const merged = [
            ...existing,
            ...res.expenses.filter((e) => !seen.has(e.id)),
          ];
          return {
            ...prev,
            [tagKey]: {
              expenses: merged,
              nextCursor: res.nextCursor,
              hasMore: res.hasMore,
              loading: false,
              loadingMore: false,
            },
          };
        });
      } catch (err) {
        console.error("Failed to load tag expenses:", err);
        setExpanded((prev) => ({
          ...prev,
          [tagKey]: {
            expenses: prev[tagKey]?.expenses || [],
            nextCursor: prev[tagKey]?.nextCursor || null,
            hasMore: false,
            loading: false,
            loadingMore: false,
          },
        }));
      }
    },
    [],
  );

  const toggleTag = (tagKey: string) => {
    setOpenTags((prev) => {
      const next = new Set(prev);
      if (next.has(tagKey)) {
        next.delete(tagKey);
      } else {
        next.add(tagKey);
        if (!expanded[tagKey]) {
          void fetchTagExpenses(tagKey);
        }
      }
      return next;
    });
  };

  const selectSuggestion = (name: string) => {
    setFilterInput(name);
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

  const renderExpenseList = (tagKey: string, isUntagged = false) => {
    const state = expanded[tagKey];
    if (!state || state.loading) {
      return (
        <div className="flex items-center gap-2 py-3 px-2 text-xs font-mono text-tac-muted">
          <div className="spinner-tactical-sm" />
          <span>
            {theme === "material-you" ? "Loading expenses..." : "[ LOADING... ]"}
          </span>
        </div>
      );
    }

    return (
      <div className="space-y-1.5 mt-2">
        {state.expenses.map((expense) => {
          const isPayer = expense.payer_id === currentUserId;
          const isTransfer = isTransferExpense(expense);
          return (
            <div
              key={expense.id}
              className="flex items-center justify-between py-1.5 px-3 border border-tac-border/40 bg-tac-bg/50 text-xs font-mono"
              style={{ borderRadius: "var(--radius-row)" }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`${isUntagged ? "text-tac-dim" : "text-tac-primary"} truncate`}
                >
                  {expense.name}
                </span>
                {isTransfer && (
                  <span className="badge-tactical-green text-[9px] py-0 px-1 inline-flex items-center gap-0.5 flex-shrink-0">
                    <ArrowLeftRight className="w-2.5 h-2.5" />
                    TRANSFER
                  </span>
                )}
                {isPayer && (
                  <span className="text-[9px] text-tac-accent/60 uppercase tracking-wider flex-shrink-0">
                    (PAID)
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                <span className="text-tac-dim text-[10px]">
                  {expense.payer_name}
                </span>
                <span className="text-tac-accent font-bold tabular-nums">
                  ₹{expense.amount.toFixed(2)}
                </span>
              </div>
            </div>
          );
        })}

        {state.loadingMore && (
          <div className="flex items-center justify-center gap-2 py-2 text-[11px] font-mono text-tac-muted">
            <div className="spinner-tactical-sm" />
            <span>
              {theme === "material-you" ? "Loading more..." : "[ LOADING MORE... ]"}
            </span>
          </div>
        )}

        {state.hasMore && !state.loadingMore && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={() => void fetchTagExpenses(tagKey, state.nextCursor)}
              className="btn-tactical-ghost text-[10px] px-4 py-1"
            >
              {formatLabel("[ LOAD MORE ]", theme)}
            </button>
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="card-tactical">
        <h3 className="text-[11px] uppercase tracking-[0.25em] text-tac-muted font-mono mb-3 border-b border-tac-border pb-2">
          {formatLabel("[ Expenses by Tag ]", theme)}
        </h3>
        <div className="space-y-2.5 py-2" aria-label="Loading tags">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-9 w-full bg-tac-border/40 animate-pulse"
              style={{ borderRadius: "var(--radius-row)" }}
            />
          ))}
        </div>
      </div>
    );
  }

  if (tags.length === 0 && untaggedCount === 0) {
    return null;
  }

  return (
    <div className="card-tactical">
      <h3 className="text-[11px] uppercase tracking-[0.25em] text-tac-muted font-mono mb-3 border-b border-tac-border pb-2">
        {formatLabel("[ Expenses by Tag ]", theme)}
      </h3>

      {/* Filter input with dropdown */}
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
          placeholder="Filter by tag..."
          className="input-tactical text-xs"
        />
        {filterInput && (
          <button
            type="button"
            onClick={() => setFilterInput("")}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-tac-muted hover:text-tac-bright text-xs"
          >
            ✕
          </button>
        )}

        {showDropdown && filteredSuggestions.length > 0 && (
          <div
            ref={dropdownRef}
            className="absolute z-50 left-0 right-0 mt-1 max-h-36 overflow-y-auto border border-tac-border bg-tac-surface shadow-lg"
            style={{ borderRadius: "var(--radius-input)" }}
          >
            {filteredSuggestions.map((name, i) => (
              <button
                key={name}
                type="button"
                onClick={() => selectSuggestion(name)}
                className={`w-full text-left px-3 py-1.5 text-sm font-mono transition-colors ${
                  i === highlightIndex
                    ? "bg-tac-accent/20 text-tac-accent"
                    : "text-tac-bright hover:bg-tac-accent/10"
                }`}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Tag groups (expand to lazy-load expenses) */}
      {displayedTags.length === 0 && filterInput.trim() ? (
        <p className="text-xs text-tac-dim font-mono text-center py-4">
          No tags matching &quot;{filterInput}&quot;
        </p>
      ) : (
        <div className="space-y-2.5">
          {displayedTags.map((tag) => {
            const isOpen = openTags.has(tag.name);
            return (
              <div
                key={tag.id}
                className="border border-tac-border/50 bg-tac-surface-alt/40 p-2.5"
                style={{ borderRadius: "var(--radius-row)" }}
              >
                <button
                  type="button"
                  onClick={() => toggleTag(tag.name)}
                  className="w-full flex items-center justify-between gap-2 text-left"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="badge-tactical-green text-[11px]">
                      {tag.name}
                    </span>
                    <span className="text-[10px] text-tac-dim font-mono">
                      {tag.expenseCount} expense
                      {tag.expenseCount !== 1 ? "s" : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-xs text-tac-accent font-mono font-bold tabular-nums">
                      ₹{tag.totalAmount.toFixed(2)}
                    </span>
                    {isOpen ? (
                      <ChevronUp className="w-3.5 h-3.5 text-tac-muted" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-tac-muted" />
                    )}
                  </div>
                </button>
                {isOpen && renderExpenseList(tag.name, false)}
              </div>
            );
          })}
        </div>
      )}

      {/* Untagged expenses */}
      {untaggedCount > 0 && !filterInput.trim() && (
        <div className="mt-4 pt-4 border-t border-tac-border">
          <div
            className="border border-tac-border/50 bg-tac-surface-alt/40 p-2.5"
            style={{ borderRadius: "var(--radius-row)" }}
          >
            <button
              type="button"
              onClick={() => toggleTag("__untagged__")}
              className="w-full flex items-center justify-between gap-2 text-left"
            >
              <div className="flex items-center gap-2">
                <span className="badge-tactical text-[11px] bg-tac-bg border-tac-dim text-tac-dim">
                  UNTAGGED
                </span>
                <span className="text-[10px] text-tac-dim font-mono">
                  {untaggedCount} expense{untaggedCount !== 1 ? "s" : ""}
                </span>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className="text-xs text-tac-accent font-mono font-bold tabular-nums">
                  ₹{untaggedTotal.toFixed(2)}
                </span>
                {openTags.has("__untagged__") ? (
                  <ChevronUp className="w-3.5 h-3.5 text-tac-muted" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-tac-muted" />
                )}
              </div>
            </button>
            {openTags.has("__untagged__") &&
              renderExpenseList("__untagged__", true)}
          </div>
        </div>
      )}
    </div>
  );
}
