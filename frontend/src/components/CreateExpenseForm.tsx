"use client";

import { useState, useEffect, useRef } from "react";
import { Plus, Camera, Mic, ArrowLeftRight } from "lucide-react";
import type {
  Friend,
  GroupPickerItem,
  User,
  ResolvedVoiceExpense,
} from "@/lib/api";
import {
  createExpense,
  getGroup,
  ApiError,
  getTagSuggestions,
  scanBillImage,
} from "@/lib/api";
import TagInput from "./TagInput";
import { Modal } from "./Modal";
import { SplitsEditor, type SplitDraft } from "./SplitsEditor";
import { BillCaptureModal } from "./BillCaptureModal";
import { VoiceExpenseModal } from "./VoiceExpenseModal";
import { LogTransferModal } from "./LogTransferModal";
import { useTheme } from "./ThemeProvider";
import { formatLabel } from "@/lib/themes";

interface Props {
  friends: Friend[];
  groups?: GroupPickerItem[];
  currentUser: User;
  onCreated: () => void;
  /** When set, the expense is created inside this group. */
  groupId?: string;
  /**
   * When provided, the parent controls visibility: renders the modal when
   * `true` and nothing when `false` (parent supplies its own trigger).
   */
  open?: boolean;
  onClose?: () => void;
  /** Pre-filled values, e.g. extracted from scanned bills or voice input */
  initialValues?: {
    name?: string;
    amount?: string;
    description?: string;
    payerId?: string;
    participantIds?: string[];
    tags?: string[];
  };
}

export function CreateExpenseForm({
  friends,
  groups,
  currentUser,
  onCreated,
  groupId,
  open,
  onClose,
  initialValues,
}: Props) {
  const isControlled = open !== undefined;
  const { theme } = useTheme();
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

  const effectiveInitialValues = initialValues || scannedValues;

  const [name, setName] = useState(effectiveInitialValues?.name || "");
  const [amount, setAmount] = useState(effectiveInitialValues?.amount || "");
  const [description, setDescription] = useState(
    effectiveInitialValues?.description || "",
  );
  const [tags, setTags] = useState<string[]>([]);
  const [tagSuggestions, setTagSuggestions] = useState<string[]>([]);
  const [tagsLoading, setTagsLoading] = useState(false);
  const [splits, setSplits] = useState<SplitDraft[]>([]);
  const [payerId, setPayerId] = useState(currentUser.id);
  const [selectedGroupId, setSelectedGroupId] = useState<string>(groupId || "");
  const [groupMembers, setGroupMembers] = useState<Friend[] | null>(null);
  const [loadingGroupMembers, setLoadingGroupMembers] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [splitMode, setSplitMode] = useState<"equal" | "custom">("equal");
  const autoFillDoneRef = useRef(false);

  const isOpen = isControlled ? open : expanded;

  const close = () => {
    setScannedValues(null);
    setExpenseMenuOpen(false);
    if (isControlled) onClose?.();
    else setExpanded(false);
  };

  // Reset auto-fill flag when amount or split selection changes
  const resetAutoFill = () => {
    autoFillDoneRef.current = false;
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
        const estimatedHeight = 180;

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
      const dropdownHeight = dropdownEl ? dropdownEl.offsetHeight : 180;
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
      setExpanded(true);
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
    setExpanded(true);
  };

  // Sync values and splits when modal opens or effectiveInitialValues changes
  useEffect(() => {
    if (isOpen) {
      if (effectiveInitialValues) {
        setName(effectiveInitialValues.name || "");
        setAmount(effectiveInitialValues.amount || "");
        setDescription(effectiveInitialValues.description || "");
        setTags(effectiveInitialValues.tags || []);
        if (effectiveInitialValues.payerId) {
          const isValidPayer =
            effectiveInitialValues.payerId === currentUser.id ||
            friends.some((f) => f.id === effectiveInitialValues.payerId);
          setPayerId(
            isValidPayer ? effectiveInitialValues.payerId : currentUser.id,
          );
        } else {
          setPayerId(currentUser.id);
        }
      } else {
        setName("");
        setAmount("");
        setDescription("");
        setTags([]);
        setPayerId(currentUser.id);
      }
      setSelectedGroupId(groupId || "");
      setGroupMembers(null);
      setError("");
      setSplitMode("equal");

      // Populate splits:
      // If participantIds are explicitly provided (e.g. from voice parser):
      let initial: SplitDraft[] = [];
      if (
        effectiveInitialValues?.participantIds &&
        effectiveInitialValues.participantIds.length > 0
      ) {
        if (effectiveInitialValues.participantIds.includes(currentUser.id)) {
          initial.push({
            userId: currentUser.id,
            userName: currentUser.name,
            amountOwed: "",
          });
        }
        for (const f of friends) {
          if (effectiveInitialValues.participantIds.includes(f.id)) {
            initial.push({
              userId: f.id,
              userName: f.name,
              amountOwed: "",
            });
          }
        }
        // If payer was a friend not yet in splits, add them so payer row is available
        if (
          effectiveInitialValues.payerId &&
          effectiveInitialValues.payerId !== currentUser.id
        ) {
          const payerFriend = friends.find(
            (f) => f.id === effectiveInitialValues.payerId,
          );
          if (payerFriend && !initial.some((s) => s.userId === payerFriend.id)) {
            initial.push({
              userId: payerFriend.id,
              userName: payerFriend.name,
              amountOwed: "",
            });
          }
        }
        if (initial.length === 0) {
          initial.push({
            userId: currentUser.id,
            userName: currentUser.name,
            amountOwed: "",
          });
        }
      } else {
        // In a group, pre-populate all group members.
        // Standalone (activity tab): ONLY pre-populate current user.
        initial = [
          { userId: currentUser.id, userName: currentUser.name, amountOwed: "" },
        ];
        if (groupId) {
          initial.push(
            ...friends.map((f) => ({
              userId: f.id,
              userName: f.name,
              amountOwed: "",
            })),
          );
        }
      }
      setSplits(initial);
      resetAutoFill();
    }
  }, [
    isOpen,
    effectiveInitialValues,
    currentUser.id,
    currentUser.name,
    groupId,
    friends,
  ]);

  // Fetch members when a group is selected in standalone (Activity) mode
  useEffect(() => {
    if (groupId || !selectedGroupId) {
      setGroupMembers(null);
      return;
    }
    let cancelled = false;
    setLoadingGroupMembers(true);
    getGroup(selectedGroupId)
      .then((detail) => {
        if (cancelled) return;
        setGroupMembers(
          detail.members
            .filter((m) => m.id !== currentUser.id)
            .map((m) => ({
              id: m.id,
              email: m.email,
              name: m.name,
              username: m.username,
            })),
        );
      })
      .catch(() => {
        if (!cancelled) setGroupMembers(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingGroupMembers(false);
      });

    return () => {
      cancelled = true;
    };
  }, [groupId, selectedGroupId, currentUser.id]);

  // Auto-calculation: equally mode — divide total among all selected
  useEffect(() => {
    if (splitMode !== "equal") return;
    const total = parseFloat(amount);
    if (!total || total <= 0 || splits.length === 0) return;

    // Truncate to cents, give remainder to the last person to avoid rounding gaps
    const truncatedCents = Math.floor((total / splits.length) * 100) / 100;
    const lastAmount =
      Math.round((total - truncatedCents * (splits.length - 1)) * 100) / 100;

    setSplits((prev) =>
      prev.map((s, i) => ({
        ...s,
        amountOwed:
          i === splits.length - 1
            ? lastAmount.toFixed(2)
            : truncatedCents.toFixed(2),
      })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amount, splitMode, splits.length]);

  // Auto-calculation: custom mode — smart auto-fill
  useEffect(() => {
    if (splitMode !== "custom") return;
    const total = parseFloat(amount);
    if (!total || total <= 0) return;

    const filled = splits.filter(
      (s) => s.amountOwed !== "" && parseFloat(s.amountOwed) >= 0,
    );
    const empty = splits.filter(
      (s) => s.amountOwed === "" || parseFloat(s.amountOwed) < 0,
    );

    if (splits.length === 2) {
      // 2 people: auto-calculate remaining on every change
      if (filled.length === 1 && empty.length === 1) {
        const filledSum = filled.reduce(
          (sum, s) => sum + parseFloat(s.amountOwed),
          0,
        );
        const remaining = (total - filledSum).toFixed(2);
        setSplits((prev) =>
          prev.map((s) =>
            s.userId === empty[0].userId ? { ...s, amountOwed: remaining } : s,
          ),
        );
      }
    } else if (splits.length >= 3 && !autoFillDoneRef.current) {
      // 3+ people: auto-fill last empty only once
      if (empty.length === 1 && filled.length === splits.length - 1) {
        const filledSum = filled.reduce(
          (sum, s) => sum + parseFloat(s.amountOwed),
          0,
        );
        const remaining = (total - filledSum).toFixed(2);
        setSplits((prev) =>
          prev.map((s) =>
            s.userId === empty[0].userId ? { ...s, amountOwed: remaining } : s,
          ),
        );
        autoFillDoneRef.current = true;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amount, splitMode, splits]);

  const toggleFriend = (friend: Friend) => {
    resetAutoFill();
    const exists = splits.find((s) => s.userId === friend.id);
    if (exists) {
      if (friend.id === payerId) {
        setPayerId(currentUser.id);
      }
      setSplits(splits.filter((s) => s.userId !== friend.id));
    } else {
      setSplits([
        ...splits,
        { userId: friend.id, userName: friend.name, amountOwed: "" },
      ]);
    }
  };

  const updateSplitAmount = (userId: string, value: string) => {
    if (splitMode === "custom") {
      resetAutoFill();
    }
    setSplits(
      splits.map((s) =>
        s.userId === userId ? { ...s, amountOwed: value } : s,
      ),
    );
  };

  const handleModeToggle = (mode: "equal" | "custom") => {
    setSplitMode(mode);
    resetAutoFill();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    const totalAmount = parseFloat(amount);
    if (!totalAmount || totalAmount <= 0) {
      setError("Please enter a valid amount.");
      return;
    }

    const splitData = splits
      .filter((s) => s.userId && parseFloat(s.amountOwed) > 0)
      .map((s) => ({
        userId: s.userId,
        amountOwed: parseFloat(s.amountOwed),
      }));

    if (splitData.length === 0) {
      setError("Please add at least one split.");
      return;
    }

    const splitSum = splitData.reduce((sum, s) => sum + s.amountOwed, 0);
    if (Math.abs(splitSum - totalAmount) > 0.01) {
      setError(
        `Split total (${splitSum.toFixed(2)}) must equal the expense amount (${totalAmount.toFixed(2)}).`,
      );
      return;
    }

    const effectiveGroupId = groupId || selectedGroupId || undefined;

    setLoading(true);
    try {
      await createExpense({
        amount: totalAmount,
        name,
        description: description || undefined,
        tags: tags.length > 0 ? tags : undefined,
        splits: splitData,
        groupId: effectiveGroupId,
        payerId,
      });
      setName("");
      setAmount("");
      setDescription("");
      setTags([]);
      setPayerId(currentUser.id);
      setSplits(
        groupId
          ? [
              {
                userId: currentUser.id,
                userName: currentUser.name,
                amountOwed: "",
              },
              ...friends.map((f) => ({
                userId: f.id,
                userName: f.name,
                amountOwed: "",
              })),
            ]
          : [
              {
                userId: currentUser.id,
                userName: currentUser.name,
                amountOwed: "",
              },
            ],
      );
      setSelectedGroupId(groupId || "");
      setGroupMembers(null);
      setSplitMode("equal");
      close();
      onCreated();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Failed to create expense.");
      }
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) {
    if (isControlled) return null;
    return (
      <div className="space-y-3">
        <h3 className="text-[11px] uppercase tracking-[0.25em] text-tac-muted font-mono">
          [ Add Expense ]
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
              <span>[ + NEW EXPENSE ]</span>
            </button>

            {/* Split button (1/3 width with min-width and circling border beam) */}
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
                  type="button"
                  onClick={() => {
                    setExpenseMenuOpen(false);
                    setScannedValues(null);
                    setExpanded(true);
                  }}
                  className="w-full text-left px-4 py-3 text-xs font-mono text-tac-primary hover:bg-tac-accent/10 hover:text-tac-accent hover:border-l-2 hover:border-l-tac-accent transition-all flex items-center gap-2.5"
                >
                  <Plus className="w-3.5 h-3.5 shrink-0 text-tac-accent" />
                  <span>{formatLabel("[ + SINGLE EXPENSE ]", theme)}</span>
                </button>
                <button
                  type="button"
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
                  type="button"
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
                  type="button"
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
              </div>
            </>
          )}
        </div>

        {scanError && (
          <div className="alert-tactical-error flex items-center justify-between font-mono text-xs">
            <span>{scanError}</span>
            <button
              type="button"
              onClick={() => setScanError("")}
              className="btn-tactical-ghost text-[10px] py-0 px-2 font-bold"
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

        {showVoiceModal && (
          <VoiceExpenseModal
            open={showVoiceModal}
            onClose={() => setShowVoiceModal(false)}
            currentUserId={currentUser.id}
            currentUserName={currentUser.name}
            isGroup={Boolean(groupId)}
            groupId={groupId}
            candidates={friends.map((f) => ({
              id: f.id,
              name: f.name,
              username: f.username,
            }))}
            onParsed={handleVoiceParsed}
            onError={(msg) => setVoiceError(msg)}
          />
        )}

        {showTransferModal && (
          <LogTransferModal
            open={showTransferModal}
            onClose={() => setShowTransferModal(false)}
            onCreated={onCreated}
            currentUser={currentUser}
            recipients={friends}
            groupId={groupId}
          />
        )}
      </div>
    );
  }

  return (
    <Modal
      title="[ NEW EXPENSE ]"
      onClose={close}
      footer={
        <div className="space-y-3">
          {error && <div className="alert-tactical-error">{error}</div>}
          <button
            type="submit"
            form="create-expense-form"
            className="btn-tactical-primary w-full"
            disabled={loading}
          >
            {loading ? "[ PROCESSING... ]" : "[ CREATE EXPENSE ]"}
          </button>
        </div>
      }
    >
      <form
        id="create-expense-form"
        onSubmit={handleSubmit}
        className="space-y-4"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-[11px] uppercase tracking-[0.2em] text-tac-muted font-mono mb-1.5">
              Name
            </label>
            <input
              type="text"
              className="input-tactical"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Dinner, Rent, etc."
              required
            />
          </div>
          <div>
            <label className="block text-[11px] uppercase tracking-[0.2em] text-tac-muted font-mono mb-1.5">
              Amount (₹)
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              className="input-tactical"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              required
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] uppercase tracking-[0.2em] text-tac-muted font-mono mb-1.5">
            Description (optional)
          </label>
          <input
            type="text"
            className="input-tactical"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Optional notes..."
          />
        </div>

        <div>
          <label className="block text-[11px] uppercase tracking-[0.2em] text-tac-muted font-mono mb-1.5">
            Tags
          </label>
          <TagInput
            selectedTags={tags}
            onChange={setTags}
            suggestions={tagSuggestions}
            loading={tagsLoading}
          />
        </div>

        {/* Optional Group Selector in Activity mode (superset of current participants) */}
        {!groupId && groups && groups.length > 0 && (() => {
          const participantIds = Array.from(
            new Set([payerId, ...splits.map((s) => s.userId)]),
          );
          const eligibleGroups = groups.filter((g) =>
            participantIds.every((uid) => g.memberIds?.includes(uid)),
          );
          return (
            <div>
              <label className="block text-[11px] uppercase tracking-[0.2em] text-tac-muted font-mono mb-1.5">
                Group (optional)
              </label>
              <select
                className="input-tactical"
                value={selectedGroupId}
                onChange={(e) => setSelectedGroupId(e.target.value)}
                disabled={loadingGroupMembers}
              >
                <option value="">[ NO GROUP — STANDALONE ]</option>
                {eligibleGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.memberCount} members)
                  </option>
                ))}
              </select>
              {eligibleGroups.length === 0 && (
                <p className="text-[10px] text-tac-dim font-mono mt-1">
                  No groups contain all currently selected participants.
                </p>
              )}
              {loadingGroupMembers && (
                <p className="text-[10px] text-tac-muted font-mono mt-1">
                  [ LOADING GROUP MEMBERS... ]
                </p>
              )}
            </div>
          );
        })()}

        {/* Splits (includes tactical per-row payer selection) */}
        <SplitsEditor
          currentUserId={currentUser.id}
          currentUserName={currentUser.name}
          currentUserEmail={currentUser.email}
          friends={!groupId && selectedGroupId && groupMembers ? groupMembers : friends}
          splits={splits}
          splitMode={splitMode}
          payerId={payerId}
          onSelectPayer={setPayerId}
          onToggleFriend={toggleFriend}
          onAmountChange={updateSplitAmount}
          onModeToggle={handleModeToggle}
        />
      </form>
    </Modal>
  );
}
