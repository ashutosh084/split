"use client";

import type { Expense, GroupPickerItem } from "@/lib/api";
import {
  requestSettleExpense,
  approveSettlement,
  getExpense,
  assignExpenseToGroup,
  deleteExpense,
  isTransferExpense,
} from "@/lib/api";
import { useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { useInfiniteScroll } from "@/hooks/useInfiniteScroll";
import { useTheme } from "./ThemeProvider";
import { formatLabel } from "@/lib/themes";

interface Props {
  expenses: Expense[];
  groups?: GroupPickerItem[];
  currentUserId: string;
  onSettled: () => void;
  isAdmin?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}

export function ExpenseList({
  expenses,
  groups,
  currentUserId,
  onSettled,
  isAdmin,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}: Props) {
  const { theme } = useTheme();
  const sentinelRef = useInfiniteScroll({
    hasMore: Boolean(hasMore && onLoadMore),
    isLoading: loadingMore,
    onLoadMore: () => onLoadMore?.(),
  });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Expense | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [settling, setSettling] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<{
    id: string;
    message: string;
  } | null>(null);
  const [assignGroupId, setAssignGroupId] = useState<string>("");
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [assignError, setAssignError] = useState<{
    id: string;
    message: string;
  } | null>(null);

  const handleExpand = async (id: string) => {
    setConfirmDeleteId(null);
    setDeleteError(null);
    setAssignGroupId("");
    setAssignError(null);
    if (expandedId === id) {
      setExpandedId(null);
      setDetail(null);
      return;
    }
    setExpandedId(id);
    setLoadingDetail(true);
    try {
      const data = await getExpense(id);
      setDetail(data);
    } catch {
      setDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleRequestSettle = async (expenseId: string) => {
    setSettling(expenseId);
    try {
      await requestSettleExpense(expenseId);
      // Re-fetch detail so the UI updates to AWAITING immediately
      const updated = await getExpense(expenseId);
      setDetail(updated);
      onSettled();
    } catch (err) {
      console.error("Failed to request settlement:", err);
    } finally {
      setSettling(null);
    }
  };

  const handleApprove = async (expenseId: string, splitId: string) => {
    setSettling(splitId);
    try {
      await approveSettlement(expenseId, splitId);
      // Re-fetch detail so the UI updates to ✓ SETTLED immediately
      const updated = await getExpense(expenseId);
      setDetail(updated);
      onSettled();
    } catch (err) {
      console.error("Failed to approve settlement:", err);
    } finally {
      setSettling(null);
    }
  };

  const handleAssignGroup = async (expenseId: string, targetGroupId: string) => {
    if (!targetGroupId) return;
    setAssigningId(expenseId);
    setAssignError(null);
    try {
      await assignExpenseToGroup(expenseId, targetGroupId);
      const updated = await getExpense(expenseId);
      setDetail(updated);
      setAssignGroupId("");
      onSettled();
    } catch (err) {
      setAssignError({
        id: expenseId,
        message:
          err instanceof Error
            ? err.message
            : "Failed to assign expense to group",
      });
    } finally {
      setAssigningId(null);
    }
  };

  const handleDeleteExpense = async (expenseId: string) => {
    setDeletingId(expenseId);
    setDeleteError(null);
    try {
      await deleteExpense(expenseId);
      setConfirmDeleteId(null);
      setExpandedId(null);
      setDetail(null);
      onSettled();
    } catch (err) {
      setDeleteError({
        id: expenseId,
        message: err instanceof Error ? err.message : "Failed to delete expense",
      });
    } finally {
      setDeletingId(null);
    }
  };

  if (expenses.length === 0) {
    return (
      <div className="card-tactical text-center text-tac-dim py-8 font-mono text-xs uppercase tracking-wider">
        No expenses yet. Create your first expense above!
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <h3 className="text-[11px] uppercase tracking-[0.25em] text-tac-muted font-mono">
        [ Recent Activity ]
      </h3>
      {expenses.map((expense) => {
        const isPayer = expense.payer_id === currentUserId;
        const isTransfer = isTransferExpense(expense);
        return (
          <div
            key={expense.id}
            className="card-tactical hover:border-tac-border-active transition-colors group"
          >
            <div
              className="flex items-center justify-between cursor-pointer"
              onClick={() => handleExpand(expense.id)}
            >
              <div className="flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="font-mono text-sm text-tac-primary">
                    {expense.name}
                  </h4>
                  {isTransfer && (
                    <span className="badge-tactical-green inline-flex items-center gap-1">
                      <ArrowLeftRight className="w-2.5 h-2.5" />
                      TRANSFER
                    </span>
                  )}
                  {isPayer && (
                    <span className="badge-tactical-green">PAID</span>
                  )}
                  {expense.group_name && (
                    <span className="badge-tactical-green">
                      GROUP: {expense.group_name}
                    </span>
                  )}
                </div>
                <p className="text-xs text-tac-muted mt-0.5 font-mono">
                  Paid by {expense.payer_name} •{" "}
                  {new Date(expense.created_at * 1000).toLocaleString([], {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </p>
              </div>
              <div className="text-right">
                <p className="font-mono font-bold text-tac-accent">
                  ₹{expense.amount.toFixed(2)}
                </p>
                <p className="text-[11px] text-tac-primary font-bold font-mono group-hover:text-tac-accent transition-colors">
                  {expandedId === expense.id && loadingDetail
                    ? "[ LOADING... ]"
                    : expandedId === expense.id
                      ? "[ COLLAPSE ]"
                      : "[ DETAILS ]"}
                </p>
              </div>
            </div>

            {/* Expanded detail */}
            {expandedId === expense.id && loadingDetail && (
              <div className="mt-4 pt-4 border-t border-tac-border flex items-center justify-center py-6">
                <div className="spinner-tactical" />
              </div>
            )}
            {expandedId === expense.id && !loadingDetail && detail && (
              <div className="mt-4 pt-4 border-t border-tac-border">
                {detail.description && (
                  <p className="text-xs text-tac-muted mb-3 font-mono">
                    {detail.description}
                  </p>
                )}
                {detail.tags && detail.tags.length > 0 && (
                  <div className="flex gap-1.5 mb-3 flex-wrap">
                    {detail.tags.map((tag) => (
                      <span key={tag.id} className="badge-tactical-green">
                        {tag.name}
                      </span>
                    ))}
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="table-tactical">
                    <thead>
                      <tr>
                        <th>Person</th>
                        <th className="text-right">Amount</th>
                        <th className="text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.splits?.map((split) => (
                        <tr key={split.id}>
                          <td>
                            {split.user_name}
                            {split.user_id === detail.payer_id && (
                              <span className="text-tac-accent text-[10px] ml-1">
                                (PAYER)
                              </span>
                            )}
                          </td>
                          <td className="text-right font-mono">
                            ₹{split.amount_owed.toFixed(2)}
                          </td>
                          <td className="text-right">
                            {split.is_paid ? (
                              <span className="text-tac-accent text-[10px] uppercase tracking-wider">
                                ✓ SETTLED
                              </span>
                            ) : split.settlement_requested &&
                              currentUserId === detail.payer_id ? (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleApprove(expense.id, split.id);
                                }}
                                disabled={settling === split.id}
                                className="btn-tactical-primary text-[10px] py-1 px-2"
                              >
                                {settling === split.id
                                  ? "[ ... ]"
                                  : "[ APPROVE ]"}
                              </button>
                            ) : split.settlement_requested &&
                              split.user_id === currentUserId ? (
                              <span className="text-amber-400 text-[10px] uppercase tracking-wider">
                                AWAITING
                              </span>
                            ) : split.user_id === currentUserId ? (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRequestSettle(expense.id);
                                }}
                                disabled={settling === expense.id}
                                className="btn-tactical-primary text-[10px] py-1 px-2"
                              >
                                {settling === expense.id
                                  ? "[ ... ]"
                                  : "[ SETTLE UP ]"}
                              </button>
                            ) : (
                              <span className="text-amber-400 text-[10px] uppercase tracking-wider">
                                PENDING
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Creator / Admin Actions */}
                {((detail.created_by ?? detail.payer_id) === currentUserId ||
                  isAdmin) && (
                  <div className="mt-4 pt-3 border-t border-tac-border">
                    {assignError && assignError.id === expense.id && (
                      <div className="alert-tactical-error text-[11px] font-mono py-1 px-2 mb-2">
                        {assignError.message}
                      </div>
                    )}
                    {!detail.group_id && groups && (() => {
                      const participantIds = Array.from(
                        new Set([
                          detail.payer_id,
                          ...(detail.splits || []).map((s) => s.user_id),
                        ]),
                      );
                      const eligibleGroups = groups.filter((g) =>
                        participantIds.every((uid) =>
                          g.memberIds?.includes(uid),
                        ),
                      );
                      return (
                        <div
                          className="mb-3 pb-3 border-b border-tac-border/60 flex flex-col sm:flex-row sm:items-center gap-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="text-[10px] text-tac-muted font-mono uppercase tracking-wider shrink-0">
                            [ Assign Group ]
                          </span>
                          {eligibleGroups.length === 0 ? (
                            <span className="text-[10px] text-tac-dim font-mono">
                              No eligible groups (all participants must be group members)
                            </span>
                          ) : (
                            <div className="flex flex-1 items-center gap-2">
                              <select
                                className="input-tactical text-xs py-1 flex-1"
                                value={assignGroupId}
                                onChange={(e) => setAssignGroupId(e.target.value)}
                                disabled={assigningId === expense.id}
                              >
                                <option value="">[ SELECT GROUP ]</option>
                                {eligibleGroups.map((g) => (
                                  <option key={g.id} value={g.id}>
                                    {g.name}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={
                                  !assignGroupId || assigningId === expense.id
                                }
                                onClick={() =>
                                  handleAssignGroup(expense.id, assignGroupId)
                                }
                                className="btn-tactical-primary text-[10px] py-1 px-3 shrink-0"
                              >
                                {assigningId === expense.id
                                  ? "[ ASSIGNING... ]"
                                  : "[ ASSIGN ]"}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                    {deleteError && deleteError.id === expense.id && (
                      <div className="alert-tactical-error text-[11px] font-mono py-1 px-2 mb-2">
                        {deleteError.message}
                      </div>
                    )}
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <span className="text-[10px] text-tac-dim font-mono uppercase tracking-wider">
                        [ Action ] Creator Options
                      </span>
                      {confirmDeleteId !== expense.id ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteError(null);
                            setConfirmDeleteId(expense.id);
                          }}
                          className="btn-tactical-danger text-[10px] py-1 px-3 self-start sm:self-auto"
                        >
                          [ DELETE EXPENSE ]
                        </button>
                      ) : (
                        <div
                          className="flex flex-wrap items-center gap-2 bg-red-950/40 border border-red-900/60 p-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span className="text-[11px] text-red-300 font-mono">
                            Permanently delete & revert balances?
                          </span>
                          <button
                            type="button"
                            disabled={deletingId === expense.id}
                            onClick={() => handleDeleteExpense(expense.id)}
                            className="btn-tactical-danger text-[10px] py-0.5 px-2 font-bold"
                          >
                            {deletingId === expense.id
                              ? "[ DELETING... ]"
                              : "[ YES, DELETE ]"}
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === expense.id}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              setDeleteError(null);
                            }}
                            className="btn-tactical-ghost text-[10px] py-0.5 px-2"
                          >
                            [ CANCEL ]
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}

      {/* Infinite scroll sentinel & Load More fallback */}
      {onLoadMore && (
        <>
          <div ref={sentinelRef} className="h-1" aria-hidden="true" />

          {loadingMore && (
            <div className="flex items-center justify-center gap-2 py-4 text-xs font-mono text-tac-muted uppercase tracking-wider">
              <div className="spinner-tactical-sm" />
              <span>
                {theme === "material-you"
                  ? "Loading more activity..."
                  : "[ LOADING MORE ACTIVITY... ]"}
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

          {!hasMore && expenses.length > 0 && (
            <p className="text-center text-[10px] text-tac-dim font-mono uppercase tracking-[0.2em] pt-2">
              {formatLabel("[ END OF ACTIVITY ]", theme)}
            </p>
          )}
        </>
      )}
    </div>
  );
}
