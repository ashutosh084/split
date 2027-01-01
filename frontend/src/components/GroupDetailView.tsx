"use client";

import { useEffect, useState, useRef } from "react";
import { Camera, Plus, Upload, Mic, ArrowLeftRight } from "lucide-react";
import type { Friend, GroupDetail, User, ResolvedVoiceExpense } from "@/lib/api";
import {
  getGroup,
  getGroupExpenses,
  addGroupMembers,
  scanBillImage,
} from "@/lib/api";
import { CreateExpenseForm } from "./CreateExpenseForm";
import { BulkExpenseForm } from "./BulkExpenseForm";
import { ExpenseList } from "./ExpenseList";
import { Modal } from "./Modal";
import { BillCaptureModal } from "./BillCaptureModal";
import { BalanceDrilldownModal } from "./BalanceDrilldownModal";
import { VoiceExpenseModal } from "./VoiceExpenseModal";
import { LogTransferModal } from "./LogTransferModal";
import { useTheme } from "./ThemeProvider";
import { formatLabel } from "@/lib/themes";

interface Props {
  groupId: string;
  currentUser: User;
  friends: Friend[];
  onBack: () => void;
  onChanged: () => void;
  refreshSignal?: number;
}

function fmt(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "₹0.00";
  const abs = Math.abs(n);
  if (abs >= 1e15) return "₹0.00";
  return `₹${n.toFixed(2)}`;
}

function fmtSigned(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return "₹0.00";
  const abs = Math.abs(n);
  if (abs >= 1e15 || abs < 0.005) return "₹0.00";
  return `${n > 0 ? "+" : "-"}₹${abs.toFixed(2)}`;
}

export function GroupDetailView({
  groupId,
  currentUser,
  friends,
  onBack,
  onChanged,
  refreshSignal = 0,
}: Props) {
  const { theme } = useTheme();
  const [group, setGroup] = useState<GroupDetail | null>(null);
  const [expensesCursor, setExpensesCursor] = useState<string | null>(null);
  const [expensesHasMore, setExpensesHasMore] = useState(false);
  const [loadingMoreExpenses, setLoadingMoreExpenses] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showAddMembers, setShowAddMembers] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [savingMembers, setSavingMembers] = useState(false);
  const [memberError, setMemberError] = useState("");
  const [expenseMode, setExpenseMode] = useState<"closed" | "single" | "bulk">(
    "closed",
  );
  const [expenseMenuOpen, setExpenseMenuOpen] = useState(false);
  const [menuPlacement, setMenuPlacement] = useState<"down" | "up">("down");
  const [menuMaxHeight, setMenuMaxHeight] = useState<number | undefined>(
    undefined,
  );
  const menuContainerRef = useRef<HTMLDivElement>(null);
  const menuDropdownRef = useRef<HTMLDivElement>(null);
  const [showBillCapture, setShowBillCapture] = useState(false);
  const [showVoiceModal, setShowVoiceModal] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [isScanningBill, setIsScanningBill] = useState(false);
  const [scanError, setScanError] = useState("");
  const [voiceError, setVoiceError] = useState("");
  const [scannedValues, setScannedValues] = useState<{
    name: string;
    amount: string;
    description?: string;
    payerId?: string;
    participantIds?: string[];
    tags?: string[];
  } | null>(null);
  const [drilldown, setDrilldown] = useState<{
    open: boolean;
    type: string;
    title: string;
  } | null>(null);

  const handleImageCaptured = async (blob: Blob) => {
    setShowBillCapture(false);
    setIsScanningBill(true);
    setScanError("");
    try {
      const result = await scanBillImage(blob);
      setScannedValues({
        name: result.name,
        amount: result.amount > 0 ? result.amount.toString() : "",
        description: result.description || "",
      });
      setExpenseMode("single");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (
        msg &&
        !msg.includes("{") &&
        !msg.includes("502") &&
        !msg.includes("404")
      ) {
        setScanError(`[ SCAN FAILED ]: ${msg}`);
      } else {
        setScanError(
          "[ SCAN FAILED ]: UNABLE TO EXTRACT RECEIPT DATA. PLEASE ENTER MANUALLY.",
        );
      }
    } finally {
      setIsScanningBill(false);
    }
  };

  const handleVoiceParsed = (expense: ResolvedVoiceExpense) => {
    setShowVoiceModal(false);
    setScannedValues({
      name: expense.name,
      amount: expense.amount > 0 ? expense.amount.toString() : "",
      description: expense.description || "",
      payerId: expense.payerId,
      participantIds: expense.participantIds,
      tags: expense.tags,
    });
    setExpenseMode("single");
  };

  const toggleExpenseMenu = () => {
    setExpenseMenuOpen((prev) => {
      const next = !prev;
      if (next && menuContainerRef.current) {
        const rect = menuContainerRef.current.getBoundingClientRect();
        const viewportHeight =
          window.innerHeight || document.documentElement.clientHeight;
        const spaceBelow = Math.max(0, viewportHeight - rect.bottom - 12);
        const spaceAbove = Math.max(0, rect.top - 12);
        const estimatedHeight = 220;

        if (spaceBelow < estimatedHeight && spaceAbove > spaceBelow) {
          setMenuPlacement("up");
          setMenuMaxHeight(Math.floor(spaceAbove));
        } else {
          setMenuPlacement("down");
          setMenuMaxHeight(Math.floor(spaceBelow));
        }
      }
      return next;
    });
  };

  useEffect(() => {
    if (!expenseMenuOpen) return;

    const updatePosition = () => {
      if (!menuContainerRef.current) return;
      const rect = menuContainerRef.current.getBoundingClientRect();
      const dropdownEl = menuDropdownRef.current;
      const dropdownHeight = dropdownEl ? dropdownEl.offsetHeight : 220;
      const viewportHeight =
        window.innerHeight || document.documentElement.clientHeight;
      const spaceBelow = Math.max(0, viewportHeight - rect.bottom - 12);
      const spaceAbove = Math.max(0, rect.top - 12);

      if (spaceBelow < dropdownHeight && spaceAbove > spaceBelow) {
        setMenuPlacement("up");
        setMenuMaxHeight(Math.floor(spaceAbove));
      } else {
        setMenuPlacement("down");
        setMenuMaxHeight(Math.floor(spaceBelow));
      }
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);

    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [expenseMenuOpen]);

  const loadGroup = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await getGroup(groupId);
      setGroup(data);
      setExpensesCursor(data.expensesNextCursor ?? null);
      setExpensesHasMore(Boolean(data.expensesHasMore));
    } catch {
      setError("Failed to load group.");
    } finally {
      if (!silent) setLoading(false);
    }
  };

  const loadMoreGroupExpenses = async () => {
    if (!expensesHasMore || !expensesCursor || loadingMoreExpenses) return;
    setLoadingMoreExpenses(true);
    try {
      const res = await getGroupExpenses(groupId, {
        limit: 20,
        cursor: expensesCursor,
      });
      setGroup((prev) => {
        if (!prev) return prev;
        const seen = new Set(prev.expenses.map((e) => e.id));
        const unique = res.expenses.filter((e) => !seen.has(e.id));
        return { ...prev, expenses: [...prev.expenses, ...unique] };
      });
      setExpensesCursor(res.nextCursor);
      setExpensesHasMore(res.hasMore);
    } catch (err) {
      console.error("Failed to load more group expenses:", err);
    } finally {
      setLoadingMoreExpenses(false);
    }
  };

  useEffect(() => {
    loadGroup(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId]);

  useEffect(() => {
    if (refreshSignal > 0) {
      loadGroup(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  if (loading) {
    return (
      <div className="flex justify-center py-16">
        <div className="spinner-tactical" />
      </div>
    );
  }

  if (error || !group) {
    return (
      <div className="space-y-4">
        <button onClick={onBack} className="btn-tactical-ghost text-[11px]">
          [ ← BACK TO GROUPS ]
        </button>
        <div className="alert-tactical-error">
          {error || "Group not found."}
        </div>
      </div>
    );
  }

  const memberIds = new Set(group.members.map((m) => m.id));
  const addableFriends = friends.filter((f) => !memberIds.has(f.id));
  const memberFriends: Friend[] = group.members
    .filter((m) => m.id !== currentUser.id)
    .map((m) => ({ id: m.id, email: m.email, name: m.name }));

  const toggleMember = (friendId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(friendId)) next.delete(friendId);
      else next.add(friendId);
      return next;
    });
  };

  const handleAddMembers = async () => {
    if (selectedIds.size === 0) {
      setMemberError("Select at least one friend to add.");
      return;
    }
    setSavingMembers(true);
    setMemberError("");
    try {
      await addGroupMembers(groupId, Array.from(selectedIds));
      setSelectedIds(new Set());
      setShowAddMembers(false);
      await loadGroup();
      onChanged();
    } catch (err) {
      setMemberError(
        err instanceof Error ? err.message : "Failed to add members.",
      );
    } finally {
      setSavingMembers(false);
    }
  };

  const insights = group.insights;

  return (
    <div className="space-y-3 sm:space-y-6">
      {/* Back button with reduced mobile margin */}
      <div className="-mt-2 -mb-2 sm:mt-0 sm:mb-0">
        <button
          onClick={onBack}
          className="btn-tactical-ghost text-[10px] sm:text-[11px] py-0.5 px-2 -ml-1 sm:ml-0"
        >
          {formatLabel("[ ← BACK TO GROUPS ]", theme)}
        </button>
      </div>

      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="font-mono text-xl sm:text-2xl text-tac-primary">{group.name}</h2>
          {group.description && (
            <p className="text-xs sm:text-sm text-tac-muted mt-0.5 sm:mt-1 font-mono">
              {group.description}
            </p>
          )}
          <p className="text-[10px] text-tac-dim mt-1.5 sm:mt-2 font-mono uppercase tracking-wider">
            {group.members.length}{" "}
            {group.members.length === 1 ? "MEMBER" : "MEMBERS"}
          </p>
        </div>
        <button
          onClick={() => setShowAddMembers(true)}
          className="btn-tactical-primary text-[10px] sm:text-[11px] py-1.5 px-3"
        >
          {formatLabel("[ + ADD MEMBERS ]", theme)}
        </button>
      </div>

      {/* Insights: 2 cols + full-width net on mobile, 5 columns on desktop */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 sm:gap-3">
        <div className="stat-card p-2.5 sm:p-4 flex flex-col justify-between">
          <div>
            <span className="stat-label text-[9px] sm:text-[10px] leading-tight">Total Group Spend</span>
            <span className="stat-value text-base sm:text-2xl text-tac-accent truncate block mt-1">
              {fmt(insights.totalGroupExpenditure)}
            </span>
          </div>
        </div>
        <div className="stat-card p-2.5 sm:p-4 flex flex-col justify-between">
          <div>
            <span className="stat-label text-[9px] sm:text-[10px] leading-tight">Your Share</span>
            <span className="stat-value text-base sm:text-2xl truncate block mt-1">
              {fmt(insights.individualExpenditure)}
            </span>
          </div>
        </div>
        <div
          onClick={() =>
            setDrilldown({
              open: true,
              type: "lent",
              title: "YOU LENT",
            })
          }
          className="stat-card p-2.5 sm:p-4 cursor-pointer hover:border-tac-primary/80 transition-all group flex flex-col justify-between"
          role="button"
          tabIndex={0}
          title="Click to view itemized breakdown"
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              setDrilldown({
                open: true,
                type: "lent",
                title: "YOU LENT",
              });
            }
          }}
        >
          <div>
            <span className="stat-label text-[9px] sm:text-[10px] leading-tight">You Lent</span>
            <span className="stat-value text-base sm:text-2xl text-tac-accent truncate block mt-1">
              {fmt(insights.lent)}
            </span>
          </div>
          <div className="flex justify-end mt-2 pt-1 border-t border-tac-border/40">
            <span className="text-[10px] text-tac-primary font-bold font-mono group-hover:text-tac-accent transition-colors">
              {formatLabel("[ DETAILS ]", theme)}
            </span>
          </div>
        </div>
        <div
          onClick={() =>
            setDrilldown({
              open: true,
              type: "borrowed",
              title: "YOU BORROWED",
            })
          }
          className="stat-card p-2.5 sm:p-4 cursor-pointer hover:border-tac-primary/80 transition-all group flex flex-col justify-between"
          role="button"
          tabIndex={0}
          title="Click to view itemized breakdown"
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              setDrilldown({
                open: true,
                type: "borrowed",
                title: "YOU BORROWED",
              });
            }
          }}
        >
          <div>
            <span className="stat-label text-[9px] sm:text-[10px] leading-tight">You Borrowed</span>
            <span className="stat-value text-base sm:text-2xl text-red-400 truncate block mt-1">
              {fmt(insights.borrowed)}
            </span>
          </div>
          <div className="flex justify-end mt-2 pt-1 border-t border-tac-border/40">
            <span className="text-[10px] text-tac-primary font-bold font-mono group-hover:text-tac-accent transition-colors">
              {formatLabel("[ DETAILS ]", theme)}
            </span>
          </div>
        </div>
        <div
          onClick={() =>
            setDrilldown({
              open: true,
              type: "net",
              title: "NET BALANCE",
            })
          }
          className="stat-card col-span-2 lg:col-span-1 p-2.5 sm:p-4 cursor-pointer hover:border-tac-primary/80 transition-all group flex flex-col justify-between"
          role="button"
          tabIndex={0}
          title="Click to view itemized breakdown"
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              setDrilldown({
                open: true,
                type: "net",
                title: "NET BALANCE",
              });
            }
          }}
        >
          {/* Mobile combined Net Balance + Summary (same height as amount cards) */}
          <div className="flex items-center justify-between gap-3 lg:block">
            <div className="min-w-0">
              <span className="stat-label text-[9px] sm:text-[10px] leading-tight">
                Net Balance
              </span>
              <p className="lg:hidden text-[11px] font-mono text-tac-muted truncate mt-1">
                {insights.borrowed === 0 && insights.lent === 0 ? (
                  <span className="text-tac-dim">All settled up!</span>
                ) : insights.netBalance > 0.005 ? (
                  <>
                    In the{" "}
                    <span className="font-bold text-tac-accent">green</span> by{" "}
                    <span className="font-bold text-tac-accent">
                      {fmt(insights.netBalance)}
                    </span>
                  </>
                ) : insights.netBalance < -0.005 ? (
                  <>
                    In the <span className="font-bold text-red-400">red</span>{" "}
                    by{" "}
                    <span className="font-bold text-red-400">
                      {fmt(Math.abs(insights.netBalance))}
                    </span>
                  </>
                ) : (
                  "Even (₹0.00)"
                )}
              </p>
            </div>
            <span
              className={`stat-value text-base sm:text-2xl truncate block lg:mt-1 shrink-0 ${
                insights.netBalance > 0.005
                  ? "text-tac-accent"
                  : insights.netBalance < -0.005
                    ? "text-red-400"
                    : "text-tac-primary"
              }`}
            >
              {fmtSigned(insights.netBalance)}
            </span>
          </div>
          <div className="flex justify-end mt-2 pt-1 border-t border-tac-border/40">
            <span className="text-[10px] text-tac-primary font-bold font-mono group-hover:text-tac-accent transition-colors">
              {formatLabel("[ DETAILS ]", theme)}
            </span>
          </div>
        </div>
      </div>

      {/* Group Summary (desktop only; merged into Net Balance card on mobile) */}
      <div className="hidden lg:block card-tactical p-3.5 sm:p-5">
        <h3 className="text-[11px] uppercase tracking-[0.25em] text-tac-muted font-mono mb-3 border-b border-tac-border pb-2">
          {formatLabel("[ Summary ]", theme)}
        </h3>
        {insights.borrowed === 0 && insights.lent === 0 ? (
          <p className="text-xs text-tac-dim font-mono">
            You&apos;re all settled up in this group! 🎉
          </p>
        ) : insights.borrowed > 0 && insights.lent > 0 ? (
          <p className="text-xs text-tac-muted font-mono">
            You borrowed{" "}
            <span className="font-bold text-red-400">
              {fmt(insights.borrowed)}
            </span>{" "}
            and lent{" "}
            <span className="font-bold text-tac-accent">
              {fmt(insights.lent)}
            </span>
            .
            {insights.netBalance > 0.005 ? (
              <>
                {" "}
                Overall, you&apos;re in the green by{" "}
                <span className="font-bold text-tac-accent">
                  {fmt(insights.netBalance)}
                </span>
                .
              </>
            ) : insights.netBalance < -0.005 ? (
              <>
                {" "}
                Overall, you&apos;re in the red by{" "}
                <span className="font-bold text-red-400">
                  {fmt(Math.abs(insights.netBalance))}
                </span>
                .
              </>
            ) : (
              " Overall, you're even (₹0.00)."
            )}
          </p>
        ) : insights.borrowed > 0 ? (
          <p className="text-xs text-tac-muted font-mono">
            You owe{" "}
            <span className="font-bold text-red-400">
              {fmt(insights.borrowed)}
            </span>{" "}
            in this group. Time to settle up!
          </p>
        ) : (
          <p className="text-xs text-tac-muted font-mono">
            You&apos;re owed{" "}
            <span className="font-bold text-tac-accent">
              {fmt(insights.lent)}
            </span>{" "}
            in this group.
          </p>
        )}
      </div>

      {/* Members */}
      <div className="card-tactical p-3.5 sm:p-5">
        <h3 className="text-[11px] uppercase tracking-[0.25em] text-tac-muted font-mono mb-2 sm:mb-3">
          {formatLabel("[ Members ]", theme)}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {group.members.map((m) => (
            <span key={m.id} className="badge-tactical-green">
              {m.name}
              {m.id === currentUser.id && (
                <span className="text-tac-accent"> (YOU)</span>
              )}
            </span>
          ))}
        </div>
      </div>

      {/* Add expense: Big button (flex-1) + split button (1/3 with min-width and circling border beam) */}
      <div>
        <h3 className="text-[11px] uppercase tracking-[0.25em] text-tac-muted font-mono mb-2 sm:mb-3">
          {formatLabel("[ Add Expense ]", theme)}
        </h3>

        <div className="relative" ref={menuContainerRef}>
          <div className="flex items-stretch gap-1.5 w-full">
            {/* Big button (opens menu on click) */}
            <button
              type="button"
              onClick={toggleExpenseMenu}
              className="btn-tactical-primary flex-1 flex items-center justify-center gap-1.5 py-2.5 text-xs sm:text-sm font-mono tracking-wider"
              aria-expanded={expenseMenuOpen}
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{formatLabel("[ + NEW EXPENSE ]", theme)}</span>
            </button>

            {/* Split button (1/3 width with min-width and circling border beam - opens menu on click) */}
            <div className="w-1/3 min-w-[90px] sm:min-w-[120px] border-beam-container flex">
              <button
                type="button"
                onClick={toggleExpenseMenu}
                className="w-full h-full btn-tactical-primary border-0 border-beam-inner flex items-center justify-center py-2.5 text-xs sm:text-sm font-mono tracking-wider"
                aria-label="More expense options"
                aria-expanded={expenseMenuOpen}
              >
                <span>[ {menuPlacement === "up" && expenseMenuOpen ? "▴" : "▾"} ]</span>
              </button>
            </div>
          </div>

          {expenseMenuOpen && (
            <>
              <button
                className="fixed inset-0 z-10 cursor-default"
                onClick={() => setExpenseMenuOpen(false)}
                aria-label="Close menu"
                tabIndex={-1}
              />
              <div
                ref={menuDropdownRef}
                style={menuMaxHeight ? { maxHeight: `${menuMaxHeight}px` } : undefined}
                className={`absolute right-0 z-30 w-full sm:w-72 bg-tac-bg border border-tac-border shadow-[0_20px_50px_rgba(0,0,0,0.95),0_0_20px_rgb(var(--tac-accent)/0.25)] rounded-sm overflow-y-auto ${
                  menuPlacement === "up" ? "bottom-full mb-2" : "top-full mt-2"
                }`}
              >
                <button
                  onClick={() => {
                    setExpenseMenuOpen(false);
                    setScannedValues(null);
                    setExpenseMode("single");
                  }}
                  className="w-full text-left px-4 py-3 text-xs font-mono text-tac-primary hover:bg-tac-accent/10 hover:text-tac-accent hover:border-l-2 hover:border-l-tac-accent transition-all flex items-center gap-2.5"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0 text-tac-accent" />
                  <span>{formatLabel("[ + SINGLE EXPENSE ]", theme)}</span>
                </button>
                <button
                  onClick={() => {
                    setExpenseMenuOpen(false);
                    setScanError("");
                    setVoiceError("");
                    setShowTransferModal(true);
                  }}
                  className="w-full text-left px-4 py-3 text-xs font-mono text-tac-primary hover:bg-tac-accent/10 hover:text-tac-accent hover:border-l-2 hover:border-l-tac-accent transition-all border-t border-tac-border/60 flex items-center gap-2.5"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 shrink-0 text-tac-accent" />
                  <span>{formatLabel("[ ⇄ LOG A TRANSFER ]", theme)}</span>
                </button>
                <button
                  onClick={() => {
                    setExpenseMenuOpen(false);
                    setScanError("");
                    setVoiceError("");
                    setShowBillCapture(true);
                  }}
                  className="w-full text-left px-4 py-3 text-xs font-mono text-tac-primary hover:bg-tac-accent/10 hover:text-tac-accent hover:border-l-2 hover:border-l-tac-accent transition-all border-t border-tac-border/60 flex items-center gap-2.5"
                >
                  <Camera className="w-3.5 h-3.5 shrink-0 text-tac-accent" />
                  <span>[ SCAN BILL / RECEIPT ]</span>
                </button>
                <button
                  onClick={() => {
                    setExpenseMenuOpen(false);
                    setScanError("");
                    setVoiceError("");
                    setShowVoiceModal(true);
                  }}
                  className="w-full text-left px-4 py-3 text-xs font-mono text-tac-primary hover:bg-tac-accent/10 hover:text-tac-accent hover:border-l-2 hover:border-l-tac-accent transition-all border-t border-tac-border/60 flex items-center gap-2.5"
                >
                  <Mic className="w-3.5 h-3.5 shrink-0 text-tac-accent" />
                  <span>[ VOICE EXPENSE ]</span>
                </button>
                <button
                  onClick={() => {
                    setExpenseMenuOpen(false);
                    setExpenseMode("bulk");
                  }}
                  className="w-full text-left px-4 py-3 text-xs font-mono text-tac-primary hover:bg-tac-accent/10 hover:text-tac-accent hover:border-l-2 hover:border-l-tac-accent transition-all border-t border-tac-border/60 flex items-center gap-2.5"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0 text-tac-accent" />
                  <span>[ BULK UPLOAD (CSV) ]</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {scanError && (
        <div className="alert-tactical-error flex items-center justify-between">
          <span>{scanError}</span>
          <button
            type="button"
            onClick={() => setScanError("")}
            className="btn-tactical-ghost text-[10px] py-0 px-2"
          >
            [ DISMISS ]
          </button>
        </div>
      )}

      {voiceError && (
        <div className="alert-tactical-error flex items-center justify-between font-mono text-xs">
          <span>{voiceError}</span>
          <button
            type="button"
            onClick={() => setVoiceError("")}
            className="btn-tactical-ghost text-[10px] py-0 px-2 font-bold"
          >
            [ DISMISS ]
          </button>
        </div>
      )}

      {isScanningBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="card-tactical bg-tac-surface border border-tac-border p-6 flex flex-col items-center gap-4 text-center max-w-sm shadow-2xl">
            <div className="spinner-tactical" />
            <div className="space-y-1 font-mono">
              <p className="text-xs uppercase tracking-[0.2em] text-tac-accent">
                [ SCANNING BILL / RECEIPT ]
              </p>
              <p className="text-[11px] text-tac-muted">
                Extracting merchant, grand total, and item lines...
              </p>
            </div>
          </div>
        </div>
      )}

      {showBillCapture && (
        <BillCaptureModal
          open={showBillCapture}
          onClose={() => setShowBillCapture(false)}
          onImageCaptured={handleImageCaptured}
        />
      )}

      {showVoiceModal && group && (
        <VoiceExpenseModal
          open={showVoiceModal}
          onClose={() => setShowVoiceModal(false)}
          currentUserId={currentUser.id}
          currentUserName={currentUser.name}
          isGroup={true}
          groupId={groupId}
          groupName={group.name}
          candidates={group.members.map((m) => ({
            id: m.id,
            name: m.name,
            username: m.username,
          }))}
          onParsed={handleVoiceParsed}
          onError={(msg) => setVoiceError(msg)}
        />
      )}

      {showTransferModal && group && (
        <LogTransferModal
          open={showTransferModal}
          onClose={() => setShowTransferModal(false)}
          onCreated={() => {
            loadGroup(false);
            onChanged();
          }}
          currentUser={currentUser}
          recipients={memberFriends}
          groupId={groupId}
          groupName={group.name}
        />
      )}

      {drilldown?.open && (
        <BalanceDrilldownModal
          open={drilldown.open}
          onClose={() => setDrilldown(null)}
          title={drilldown.title}
          type={drilldown.type}
          groupId={groupId}
          groupName={group.name}
          currentUserId={currentUser.id}
          onSettled={() => {
            loadGroup();
            onChanged();
          }}
        />
      )}

      {expenseMode === "single" && (
        <CreateExpenseForm
          friends={memberFriends}
          currentUser={currentUser}
          groupId={groupId}
          open
          initialValues={scannedValues || undefined}
          onClose={() => {
            setExpenseMode("closed");
            setScannedValues(null);
          }}
          onCreated={() => {
            setScannedValues(null);
            loadGroup();
            onChanged();
          }}
        />
      )}

      {expenseMode === "bulk" && (
        <BulkExpenseForm
          groupId={groupId}
          members={group.members}
          onClose={() => setExpenseMode("closed")}
          onCreated={() => {
            loadGroup();
            onChanged();
          }}
        />
      )}

      {/* Group expense history */}
      <ExpenseList
        expenses={group.expenses}
        currentUserId={currentUser.id}
        isAdmin={currentUser.isAdmin}
        hasMore={expensesHasMore}
        loadingMore={loadingMoreExpenses}
        onLoadMore={loadMoreGroupExpenses}
        onSettled={() => {
          loadGroup(true);
          onChanged();
        }}
      />

      {/* Add members modal */}
      {showAddMembers && (
        <Modal title="[ Add Members ]" onClose={() => setShowAddMembers(false)}>
          <div className="space-y-4">
            {addableFriends.length === 0 ? (
              <p className="text-xs text-tac-dim font-mono">
                All of your friends are already in this group.
              </p>
            ) : (
              <div className="space-y-2">
                {addableFriends.map((friend) => {
                  const selected = selectedIds.has(friend.id);
                  return (
                    <div
                      key={friend.id}
                      onClick={() => toggleMember(friend.id)}
                      className={`split-row ${
                        selected ? "split-row-selected" : "split-row-unselected"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleMember(friend.id)}
                        className="mr-1"
                      />
                      <div>
                        <p className="text-sm text-tac-primary">
                          {friend.name}
                        </p>
                        <p className="text-[10px] text-tac-dim">
                          {friend.email}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {memberError && (
              <div className="alert-tactical-error">{memberError}</div>
            )}

            <button
              onClick={handleAddMembers}
              className="btn-tactical-primary w-full"
              disabled={savingMembers || addableFriends.length === 0}
            >
              {savingMembers ? "[ ADDING... ]" : "[ ADD SELECTED ]"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
