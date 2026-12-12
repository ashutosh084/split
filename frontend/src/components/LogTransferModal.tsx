"use client";

import { useState, useMemo, useEffect } from "react";
import { ArrowLeftRight } from "lucide-react";
import type { Friend, User } from "@/lib/api";
import { createExpense, ApiError } from "@/lib/api";
import { Modal } from "./Modal";
import { useTheme } from "./ThemeProvider";
import { formatLabel } from "@/lib/themes";

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
  currentUser: User;
  /** Friends (Activity mode) or non-self group members (Group mode) */
  recipients: Friend[];
  groupId?: string;
  groupName?: string;
}

/**
 * Focused 1-to-1 transfer modal: userA (payer, ₹0 share) transfers full
 * amount to selected userB (full amount owed), logged as a standard expense.
 */
export function LogTransferModal({
  open,
  onClose,
  onCreated,
  currentUser,
  recipients,
  groupId,
  groupName,
}: Props) {
  const { theme } = useTheme();
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string>("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (open) {
      setSearch("");
      setSelectedId("");
      setAmount("");
      setNote("");
      setError("");
    }
  }, [open]);

  const filteredRecipients = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return recipients;
    return recipients.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q),
    );
  }, [recipients, search]);

  const selectedRecipient = useMemo(
    () => recipients.find((r) => r.id === selectedId) || null,
    [recipients, selectedId],
  );

  if (!open) return null;

  const parsedAmount = parseFloat(amount);
  const isValidAmount = Number.isFinite(parsedAmount) && parsedAmount > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!selectedRecipient) {
      setError(
        groupId
          ? "Please select a group member."
          : "Please select a friend.",
      );
      return;
    }

    if (!isValidAmount || parsedAmount > 10_000_000) {
      setError("Please enter a valid positive amount.");
      return;
    }

    const cleanNote = note.trim();
    const title = cleanNote || `Transfer to ${selectedRecipient.name}`;

    setLoading(true);
    try {
      await createExpense({
        amount: Math.round(parsedAmount * 100) / 100,
        name: title,
        payerId: currentUser.id,
        groupId: groupId || undefined,
        splits: [
          { userId: currentUser.id, amountOwed: 0 },
          {
            userId: selectedRecipient.id,
            amountOwed: Math.round(parsedAmount * 100) / 100,
          },
        ],
      });
      onClose();
      onCreated();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Failed to log transfer.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title={formatLabel("[ Log a Transfer ]", theme)}
      onClose={onClose}
      maxWidth="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4 font-mono">
        {groupName && (
          <div className="flex items-center gap-2 text-[11px] text-tac-muted">
            <span className="uppercase tracking-wider">Group:</span>
            <span className="badge-tactical-green text-[10px]">
              {groupName}
            </span>
          </div>
        )}

        {/* Recipient picker (single-select) */}
        <div className="space-y-2">
          <label className="block text-[10px] uppercase tracking-[0.2em] text-tac-muted">
            {groupId ? "Select Group Member" : "Select Friend"}
          </label>

          {recipients.length === 0 ? (
            <div className="alert-tactical-error text-xs">
              {groupId
                ? "Add at least one member to this group first."
                : "Add a friend first before logging a transfer."}
            </div>
          ) : (
            <div className="border border-tac-border bg-tac-bg p-2 space-y-2">
              <input
                type="text"
                className="input-tactical text-xs py-1.5"
                placeholder={
                  groupId ? "Search group members..." : "Search friends..."
                }
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="max-h-40 overflow-y-auto space-y-1">
                {filteredRecipients.length === 0 ? (
                  <p className="text-[11px] text-tac-dim text-center py-2">
                    No matching {groupId ? "members" : "friends"} found.
                  </p>
                ) : (
                  filteredRecipients.map((recipient) => {
                    const isSelected = recipient.id === selectedId;
                    return (
                      <button
                        key={recipient.id}
                        type="button"
                        onClick={() => setSelectedId(recipient.id)}
                        className={`w-full text-left px-2.5 py-2 border transition-colors flex items-center justify-between gap-2 ${
                          isSelected
                            ? "border-tac-accent bg-tac-accent/15 text-tac-accent"
                            : "border-tac-border/40 bg-tac-surface/40 text-tac-primary hover:border-tac-primary/60"
                        }`}
                      >
                        <span className="text-xs font-bold truncate">
                          {recipient.name}
                        </span>
                        <span className="text-[10px] text-tac-dim truncate shrink-0 max-w-[160px]">
                          {recipient.email}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Amount */}
        <div>
          <label className="block text-[10px] uppercase tracking-[0.2em] text-tac-muted mb-1">
            Amount (₹)
          </label>
          <input
            type="number"
            step="0.01"
            min="0.01"
            max="10000000"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0.00"
            className="input-tactical text-sm"
            required
          />
        </div>

        {/* Optional Note */}
        <div>
          <label className="block text-[10px] uppercase tracking-[0.2em] text-tac-muted mb-1">
            Note (Optional)
          </label>
          <input
            type="text"
            maxLength={200}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={
              selectedRecipient
                ? `Transfer to ${selectedRecipient.name}`
                : "Optional note..."
            }
            className="input-tactical text-xs"
          />
        </div>

        {/* Preview */}
        {selectedRecipient && isValidAmount && (
          <div className="border border-tac-border bg-tac-bg/80 p-3 space-y-1 text-[11px]">
            <div className="flex items-center gap-1.5 text-tac-accent font-bold uppercase tracking-wider mb-1">
              <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
              <span>Transfer Split Preview</span>
            </div>
            <div className="flex items-center justify-between text-tac-muted">
              <span>You ({currentUser.name}) share</span>
              <span className="font-bold text-tac-primary">₹0.00</span>
            </div>
            <div className="flex items-center justify-between text-tac-muted">
              <span>{selectedRecipient.name} owes you</span>
              <span className="font-bold text-tac-accent">
                ₹{parsedAmount.toFixed(2)}
              </span>
            </div>
          </div>
        )}

        {error && <div className="alert-tactical-error text-xs">{error}</div>}

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="btn-tactical-ghost flex-1 text-xs"
            disabled={loading}
          >
            {formatLabel("[ CANCEL ]", theme)}
          </button>
          <button
            type="submit"
            disabled={loading || recipients.length === 0}
            className="btn-tactical-primary flex-1 text-xs"
          >
            {loading
              ? formatLabel("[ LOGGING... ]", theme)
              : formatLabel("[ LOG TRANSFER ]", theme)}
          </button>
        </div>
      </form>
    </Modal>
  );
}
