"use client";

import { useEffect, useState, useCallback } from "react";
import { Modal } from "./Modal";
import type {
  BalanceCounterpart,
  ConstituentExpense,
} from "@/lib/api";
import {
  getOverviewBalances,
  getOverviewBalanceExpenses,
  getGroupBalances,
  getGroupBalanceExpenses,
  requestSettleExpense,
  approveSettlement,
} from "@/lib/api";

interface Props {
  open: boolean;
  onClose: () => void;
  title: string;
  type: string; // "i_owe" | "others_owe" | "net" | "total_spent" | "borrowed" | "lent"
  groupId?: string;
  groupName?: string;
  currentUserId: string;
  initialCounterpart?: BalanceCounterpart | null;
  onSettled?: () => void;
}

function fmt(n: number): string {
  if (!isFinite(n)) return "₹0.00";
  return `₹${Math.abs(n).toFixed(2)}`;
}

function fmtSigned(n: number): string {
  if (!isFinite(n) || Math.abs(n) < 0.005) return "₹0.00";
  return `${n > 0 ? "+" : "-"}₹${Math.abs(n).toFixed(2)}`;
}

function netColorClass(n: number): string {
  if (n > 0.005) return "text-tac-accent";
  if (n < -0.005) return "text-red-400";
  return "text-tac-primary";
}

function formatDate(timestampSec: number): string {
  const d = new Date(timestampSec * 1000);
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function BalanceDrilldownModal({
  open,
  onClose,
  title,
  type,
  groupId,
  groupName,
  currentUserId,
  initialCounterpart = null,
  onSettled,
}: Props) {
  const [loadingCounterparts, setLoadingCounterparts] = useState(false);
  const [counterparts, setCounterparts] = useState<BalanceCounterpart[]>([]);
  const [totalBalance, setTotalBalance] = useState(0);
  const [error, setError] = useState("");

  const [selectedCounterpart, setSelectedCounterpart] =
    useState<BalanceCounterpart | null>(null);
  const [loadingExpenses, setLoadingExpenses] = useState(false);
  const [expenses, setExpenses] = useState<ConstituentExpense[]>([]);
  const [expensesTotal, setExpensesTotal] = useState(0);
  const [expensesError, setExpensesError] = useState("");

  const [settlingId, setSettlingId] = useState<string | null>(null);

  // Load Tier 1 (Counterpart list)
  const loadCounterparts = useCallback(async () => {
    setLoadingCounterparts(true);
    setError("");
    try {
      const data = groupId
        ? await getGroupBalances(groupId, type)
        : await getOverviewBalances(type);
      setCounterparts(data.counterparts);
      setTotalBalance(data.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load breakdown");
    } finally {
      setLoadingCounterparts(false);
    }
  }, [groupId, type]);

  // Load Tier 2 (Constituent expenses for selected user)
  const loadExpenses = useCallback(
    async (counterpartId: string) => {
      setLoadingExpenses(true);
      setExpensesError("");
      try {
        const data = groupId
          ? await getGroupBalanceExpenses(groupId, counterpartId, type)
          : await getOverviewBalanceExpenses(counterpartId, type);
        setExpenses(data.expenses);
        setExpensesTotal(data.total);
      } catch (err) {
        setExpensesError(
          err instanceof Error ? err.message : "Failed to load expenses",
        );
      } finally {
        setLoadingExpenses(false);
      }
    },
    [groupId, type],
  );

  useEffect(() => {
    if (open) {
      setSelectedCounterpart(initialCounterpart);
      setExpenses([]);
      loadCounterparts();
    }
  }, [open, initialCounterpart, loadCounterparts]);

  useEffect(() => {
    if (selectedCounterpart) {
      loadExpenses(selectedCounterpart.userId);
    }
  }, [selectedCounterpart, loadExpenses]);

  const handleSelectCounterpart = (c: BalanceCounterpart) => {
    setSelectedCounterpart(c);
  };

  const handleBackToUsers = () => {
    setSelectedCounterpart(null);
    setExpenses([]);
    loadCounterparts();
  };

  const handleRequestSettle = async (expenseId: string) => {
    setSettlingId(expenseId);
    try {
      await requestSettleExpense(expenseId);
      setExpenses((prev) =>
        prev.map((e) =>
          e.id === expenseId ? { ...e, settlementRequested: 1 } : e,
        ),
      );
      onSettled?.();
    } catch (err) {
      console.error("Failed to request settlement:", err);
    } finally {
      setSettlingId(null);
    }
  };

  const handleApproveSettle = async (expenseId: string, splitId: string) => {
    setSettlingId(splitId);
    try {
      await approveSettlement(expenseId, splitId);
      setExpenses((prev) =>
        prev.map((e) =>
          e.id === expenseId ? { ...e, isPaid: 1, settlementRequested: 0 } : e,
        ),
      );
      onSettled?.();
    } catch (err) {
      console.error("Failed to approve settlement:", err);
    } finally {
      setSettlingId(null);
    }
  };

  if (!open) return null;

  const modalTitle = selectedCounterpart
    ? `DRILL DOWN // ${selectedCounterpart.name.toUpperCase()}`
    : `DRILL DOWN // ${title.toUpperCase()}`;

  const isDebt = type === "i_owe" || type === "borrowed";
  const isCredit = type === "others_owe" || type === "lent";
  const isNet = type === "net";
  const activeTier2Total = loadingExpenses
    ? selectedCounterpart?.totalAmount ?? 0
    : expensesTotal;

  return (
    <Modal
      title={modalTitle}
      onClose={onClose}
      maxWidth="max-w-xl sm:max-w-2xl"
      maxHeight="h-[88vh] sm:h-[82vh]"
    >
      <div className="space-y-4 font-mono">
        {/* Tier 2: Expenses for a specific user */}
        {selectedCounterpart ? (
          <div className="space-y-4">
            {/* Breadcrumb back button & Counterpart Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-tac-border pb-3">
              <button
                type="button"
                onClick={handleBackToUsers}
                className="btn-tactical-ghost text-[11px] py-1 px-2.5 font-bold self-start"
              >
                [ ← BACK TO USERS ]
              </button>
              <div className="flex items-center justify-between sm:justify-end sm:text-right gap-3">
                <span className="text-[10px] text-tac-muted uppercase font-mono">
                  {isDebt
                    ? "TOTAL YOU OWE"
                    : isCredit
                      ? "TOTAL YOU ARE OWED"
                      : isNet
                        ? "NET BALANCE"
                        : "SUBTOTAL"}
                </span>
                <span
                  className={`text-sm sm:text-base font-bold font-mono ${
                    isDebt
                      ? "text-red-400"
                      : isCredit
                        ? "text-tac-accent"
                        : isNet
                          ? netColorClass(activeTier2Total)
                          : "text-tac-primary"
                  }`}
                >
                  {isNet ? fmtSigned(activeTier2Total) : fmt(activeTier2Total)}
                </span>
              </div>
            </div>

            {loadingExpenses ? (
              <div className="flex justify-center py-10">
                <div className="spinner-tactical" />
              </div>
            ) : expensesError ? (
              <div className="card-tactical border-red-500/50 bg-red-950/20 text-red-400 p-3 text-xs">
                {expensesError}
              </div>
            ) : expenses.length === 0 ? (
              <div className="py-8 text-center text-xs text-tac-dim">
                NO CONSTITUENT EXPENSES FOUND FOR THIS SELECTION.
              </div>
            ) : (
              <div className="space-y-3">
                {expenses.map((expense) => {
                  const amPayer = expense.payerId === currentUserId;
                  const owesMe = amPayer && expense.isPaid === 0;
                  const iOwe = !amPayer && expense.isPaid === 0;

                  return (
                    <div
                      key={expense.id}
                      className="card-tactical p-3 sm:p-4 space-y-2.5 hover:border-tac-primary/40 transition-colors"
                    >
                      {/* Top row: Title, Total, Date */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <h4 className="text-xs sm:text-sm text-tac-primary font-bold break-words">
                            {expense.name}
                          </h4>
                          <p className="text-[10px] sm:text-[11px] text-tac-muted mt-0.5 font-mono">
                            {formatDate(expense.createdAt)} • PAID BY{" "}
                            {amPayer ? "YOU" : expense.payerName.toUpperCase()}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="text-[10px] text-tac-muted block font-mono">
                            TOTAL BILL
                          </span>
                          <span className="text-xs sm:text-sm text-tac-primary font-bold font-mono">
                            {fmt(expense.totalExpenseAmount)}
                          </span>
                        </div>
                      </div>

                      {/* Middle row: Clean Share breakdown callout */}
                      <div className="bg-tac-bg/80 p-2.5 border border-tac-border flex items-center justify-between text-xs font-mono">
                        <span className="text-[11px] text-tac-muted uppercase">
                          {iOwe
                            ? "YOUR UNPAID SHARE"
                            : owesMe
                              ? "THEIR UNPAID SHARE"
                              : "SHARE"}
                        </span>
                        <span
                          className={`font-bold ${
                            iOwe
                              ? "text-red-400"
                              : owesMe
                                ? "text-tac-accent"
                                : "text-tac-primary"
                          }`}
                        >
                          {fmt(expense.mySplitAmount)}
                        </span>
                      </div>

                      {/* Bottom row: Group tag, Category tags, and Settlement action */}
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-tac-border/30">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                          {/* Group badge: NO brackets, clean group name */}
                          {expense.groupName && expense.groupName !== "null" && (
                            <span className="badge-tactical-green text-[10px] truncate max-w-[200px]">
                              {expense.groupName}
                            </span>
                          )}

                          {/* Category tags: NO brackets */}
                          {expense.tags.map((t) => (
                            <span
                              key={t}
                              className="text-[10px] text-tac-muted bg-tac-surface px-1.5 py-0.5 border border-tac-border rounded font-mono"
                            >
                              #{t}
                            </span>
                          ))}
                        </div>

                        {/* Settlement Action Trigger */}
                        <div className="flex justify-end shrink-0">
                          {expense.isPaid === 1 ? (
                            <span className="text-[11px] text-tac-accent font-bold font-mono">
                              ✓ SETTLED
                            </span>
                          ) : expense.settlementRequested === 1 ? (
                            amPayer ? (
                              <button
                                type="button"
                                disabled={settlingId === expense.splitId}
                                onClick={() =>
                                  handleApproveSettle(
                                    expense.id,
                                    expense.splitId,
                                  )
                                }
                                className="btn-tactical-primary text-[10px] sm:text-[11px] py-1 px-3 w-full sm:w-auto font-bold"
                              >
                                {settlingId === expense.splitId
                                  ? "[ APPROVING... ]"
                                  : "[ APPROVE SETTLE ]"}
                              </button>
                            ) : (
                              <span className="text-[11px] text-amber-400 font-bold font-mono">
                                [ SETTLE REQUESTED ]
                              </span>
                            )
                          ) : iOwe ? (
                            <button
                              type="button"
                              disabled={settlingId === expense.id}
                              onClick={() => handleRequestSettle(expense.id)}
                              className="btn-tactical-primary text-[10px] sm:text-[11px] py-1 px-3 w-full sm:w-auto font-bold"
                            >
                              {settlingId === expense.id
                                ? "[ REQUESTING... ]"
                                : "[ REQUEST SETTLE ]"}
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* Tier 1: User / Counterpart breakdown */
          <div className="space-y-4">
            {/* Summary header */}
            <div className="flex items-center justify-between text-xs border-b border-tac-border pb-3">
              <span className="text-tac-muted">
                {counterparts.length}{" "}
                {counterparts.length === 1 ? "COUNTERPART" : "COUNTERPARTS"}{" "}
                IDENTIFIED
              </span>
              <span className="text-tac-muted font-bold">
                TOTAL:{" "}
                <span
                  className={
                    isDebt
                      ? "text-red-400"
                      : isCredit
                        ? "text-tac-accent"
                        : isNet
                          ? netColorClass(totalBalance)
                          : "text-tac-primary"
                  }
                >
                  {isNet ? fmtSigned(totalBalance) : fmt(totalBalance)}
                </span>
              </span>
            </div>

            {loadingCounterparts ? (
              <div className="flex justify-center py-10">
                <div className="spinner-tactical" />
              </div>
            ) : error ? (
              <div className="card-tactical border-red-500/50 bg-red-950/20 text-red-400 p-3 text-xs">
                {error}
              </div>
            ) : counterparts.length === 0 ? (
              <div className="py-8 text-center text-xs text-tac-dim">
                NO ACTIVE BALANCES OR COUNTERPARTS IN THIS CATEGORY.
              </div>
            ) : (
              <div className="space-y-2.5">
                {counterparts.map((counterpart) => (
                  <div
                    key={counterpart.userId}
                    onClick={() => handleSelectCounterpart(counterpart)}
                    className="card-tactical p-3 sm:p-4 cursor-pointer hover:border-tac-primary/80 transition-all group flex flex-col gap-2.5"
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        handleSelectCounterpart(counterpart);
                      }
                    }}
                  >
                    {/* Top row: Counterpart name & handle on left, Amount on right */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm sm:text-base text-tac-primary font-bold group-hover:text-tac-accent transition-colors truncate">
                            {counterpart.name}
                          </span>
                          {counterpart.username && (
                            <span className="text-[11px] text-tac-muted font-mono truncate">
                              @{counterpart.username}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-tac-muted mt-0.5 font-mono">
                          {counterpart.expenseCount}{" "}
                          {counterpart.expenseCount === 1
                            ? "EXPENSE"
                            : "EXPENSES"}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="text-[10px] text-tac-muted uppercase tracking-wider block font-mono">
                          {isDebt
                            ? "YOU OWE"
                            : isCredit
                              ? "OWES YOU"
                              : isNet
                                ? counterpart.totalAmount > 0.005
                                  ? "OWES YOU"
                                  : counterpart.totalAmount < -0.005
                                    ? "YOU OWE"
                                    : "SETTLED"
                                : "TOTAL"}
                        </span>
                        <span
                          className={`text-sm sm:text-base font-bold font-mono ${
                            isDebt
                              ? "text-red-400"
                              : isCredit
                                ? "text-tac-accent"
                                : netColorClass(counterpart.totalAmount)
                          }`}
                        >
                          {isNet
                            ? fmtSigned(counterpart.totalAmount)
                            : fmt(counterpart.totalAmount)}
                        </span>
                      </div>
                    </div>

                    {/* Bottom row: Clear tactical prompt + Action link */}
                    <div className="flex items-center justify-between pt-2 border-t border-tac-border/40">
                      <span className="text-[10px] text-tac-dim font-mono uppercase tracking-wider">
                        VIEW ITEMIZED EXPENSES
                      </span>
                      <span className="text-[11px] text-tac-primary font-bold font-mono group-hover:text-tac-accent transition-colors">
                        [ VIEW EXPENSES → ]
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
