"use client";

import { useState } from "react";
import { createGroup, ApiError, Friend } from "@/lib/api";
import { Modal } from "./Modal";

interface Props {
  friends?: Friend[];
  onCreated: () => void;
}

export function CreateGroupForm({ friends = [], onCreated }: Props) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const toggleFriend = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!name.trim()) {
      setError("Please enter a group name.");
      return;
    }

    setLoading(true);
    try {
      await createGroup({
        name: name.trim(),
        description: description.trim() || undefined,
        memberIds: Array.from(selectedIds),
      });
      setName("");
      setDescription("");
      setSelectedIds(new Set());
      setExpanded(false);
      onCreated();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Failed to create group.");
      }
    } finally {
      setLoading(false);
    }
  };

  if (!expanded) {
    return (
      <button
        onClick={() => setExpanded(true)}
        className="btn-tactical-primary w-full"
      >
        [ + NEW GROUP ]
      </button>
    );
  }

  return (
    <Modal title="[ New Group ]" onClose={() => setExpanded(false)}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-[11px] uppercase tracking-[0.2em] text-tac-muted font-mono mb-1.5">
            Name
          </label>
          <input
            type="text"
            className="input-tactical"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Trip to Goa, Flatmates, etc."
            required
          />
        </div>

        <div>
          <label className="block text-[11px] uppercase tracking-[0.2em] text-tac-muted font-mono mb-1.5">
            Description (optional)
          </label>
          <textarea
            className="input-tactical resize-none"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="What is this group for?"
          />
        </div>

        {friends.length > 0 && (
          <div>
            <label className="block text-[11px] uppercase tracking-[0.2em] text-tac-muted font-mono mb-1.5">
              Select Friends ({selectedIds.size} selected)
            </label>
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {friends.map((friend) => {
                const selected = selectedIds.has(friend.id);
                return (
                  <div
                    key={friend.id}
                    onClick={() => toggleFriend(friend.id)}
                    className={`split-row cursor-pointer ${
                      selected ? "split-row-selected" : "split-row-unselected"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => toggleFriend(friend.id)}
                      className="mr-2"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-mono text-tac-primary truncate">
                        {friend.name}
                      </p>
                      <p className="text-[10px] font-mono text-tac-dim truncate">
                        {friend.email}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {error && <div className="alert-tactical-error">{error}</div>}

        <button
          type="submit"
          className="btn-tactical-primary w-full"
          disabled={loading}
        >
          {loading ? "[ PROCESSING... ]" : "[ CREATE GROUP ]"}
        </button>
      </form>
    </Modal>
  );
}
