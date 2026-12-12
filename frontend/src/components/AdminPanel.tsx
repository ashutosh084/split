"use client";

import { useState, useEffect, useMemo } from "react";
import type { AdminUser } from "@/lib/api";
import { getAllUsers, blockUser, unblockUser } from "@/lib/api";

interface Props {
  refreshSignal?: number;
}

export function AdminPanel({ refreshSignal = 0 }: Props) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [confirmBlockId, setConfirmBlockId] = useState<string | null>(null);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);

  const loadUsers = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await getAllUsers();
      setUsers(data.users);
    } catch {
      setError("Failed to load users.");
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers(false);
  }, []);

  useEffect(() => {
    if (refreshSignal > 0) {
      loadUsers(true);
    }
  }, [refreshSignal]);

  const handleBlock = async (userId: string) => {
    setError("");
    setActionLoadingId(userId);
    try {
      await blockUser(userId);
      setConfirmBlockId(null);
      await loadUsers();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to block user.";
      setError(msg);
      setConfirmBlockId(null);
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleUnblock = async (userId: string) => {
    setError("");
    setActionLoadingId(userId);
    try {
      await unblockUser(userId);
      await loadUsers();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to unblock user.";
      setError(msg);
    } finally {
      setActionLoadingId(null);
    }
  };

  const blockedCount = users.filter((u) => u.is_blocked).length;

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        (u.username && u.username.toLowerCase().includes(q)) ||
        u.name.toLowerCase().includes(q),
    );
  }, [users, searchQuery]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-32">
        <div className="spinner-tactical-sm" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="card-tactical flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm uppercase tracking-[0.3em] text-tac-muted font-mono mb-1">
            [ User Administration ]
          </h2>
          <p className="text-[10px] text-tac-dim font-mono uppercase tracking-wider">
            {users.length} total user{users.length !== 1 ? "s" : ""} •{" "}
            {blockedCount} blocked
          </p>
        </div>
        {blockedCount > 0 && (
          <span className="badge-tactical-amber">
            {blockedCount} BLOCKED
          </span>
        )}
      </div>

      {error && <div className="alert-tactical-error">{error}</div>}

      <div className="card-tactical space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-tac-border pb-3">
          <h3 className="text-[11px] uppercase tracking-[0.25em] text-tac-muted font-mono">
            [ Users ({filteredUsers.length} of {users.length}) ]
          </h3>
          <div className="w-full sm:w-72">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="SEARCH BY EMAIL, USERNAME, NAME..."
              className="input-tactical w-full text-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="table-tactical">
            <thead>
              <tr>
                <th>User</th>
                <th>Email</th>
                <th>Status</th>
                <th>Role</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="text-center py-6 text-tac-dim font-mono text-xs uppercase"
                  >
                    No matching users found
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <div className="font-mono text-tac-primary">
                        {user.name}
                      </div>
                      {user.username && (
                        <div className="text-[10px] text-tac-dim font-mono">
                          @{user.username}
                        </div>
                      )}
                    </td>
                    <td className="text-tac-dim font-mono">{user.email}</td>
                    <td>
                      {user.is_blocked ? (
                        <span className="badge-tactical-amber">BLOCKED</span>
                      ) : (
                        <span className="badge-tactical-green">ACTIVE</span>
                      )}
                    </td>
                    <td>
                      {user.is_admin ? (
                        <span className="badge-tactical-amber">ADMIN</span>
                      ) : (
                        <span className="text-[10px] text-tac-dim uppercase tracking-wider font-mono">
                          USER
                        </span>
                      )}
                    </td>
                    <td className="text-right">
                      {user.is_admin ? (
                        <span className="text-[10px] text-tac-dim font-mono">
                          —
                        </span>
                      ) : (
                        <div className="flex items-center justify-end gap-2">
                          {user.is_blocked ? (
                            <button
                              onClick={() => handleUnblock(user.id)}
                              disabled={actionLoadingId === user.id}
                              className="btn-tactical-ghost text-[10px] py-1 px-3"
                            >
                              {actionLoadingId === user.id
                                ? "[ ... ]"
                                : "[ UNBLOCK ]"}
                            </button>
                          ) : confirmBlockId === user.id ? (
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] text-tac-warning font-mono uppercase tracking-wider mr-1">
                                CONFIRM?
                              </span>
                              <button
                                onClick={() => handleBlock(user.id)}
                                disabled={actionLoadingId === user.id}
                                className="btn-tactical-danger text-[10px] py-1 px-2"
                              >
                                YES
                              </button>
                              <button
                                onClick={() => setConfirmBlockId(null)}
                                className="text-[10px] text-tac-dim hover:text-tac-primary font-mono py-1 px-2"
                              >
                                NO
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setConfirmBlockId(user.id)}
                              className="btn-tactical-danger text-[10px] py-1 px-3"
                            >
                              [ BLOCK ]
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
