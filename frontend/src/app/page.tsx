"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  User,
  getMe,
  login,
  register,
  logout,
  ApiError,
  DashboardData,
  getDashboard,
  Expense,
  getExpenses,
  Friend,
  getFriends,
  Group,
  GroupBalanceSummary,
  GroupPickerItem,
  getGroups,
  getGroupBalancesBatch,
  getGroupPicker,
} from "@/lib/api";
import { LoginForm } from "@/components/LoginForm";
import { RegisterForm } from "@/components/RegisterForm";
import { Dashboard } from "@/components/Dashboard";
import { FriendsOverview } from "@/components/FriendsOverview";
import { TagOverview } from "@/components/TagOverview";
import { PullToRefresh } from "@/components/PullToRefresh";
import { ExpenseList } from "@/components/ExpenseList";
import { FriendList } from "@/components/FriendList";
import { CreateExpenseForm } from "@/components/CreateExpenseForm";
import { AddFriendForm } from "@/components/AddFriendForm";
import { AdminPanel } from "@/components/AdminPanel";
import { CreateGroupForm } from "@/components/CreateGroupForm";
import { GroupsList } from "@/components/GroupsList";
import { GroupDetailView } from "@/components/GroupDetailView";
import { useTheme } from "@/components/ThemeProvider";
import { formatLabel } from "@/lib/themes";
import { ThemeSelectorModal } from "@/components/ThemeSelectorModal";
import { Palette, RefreshCw } from "lucide-react";

type View = "login" | "register" | "dashboard";

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [view, setView] = useState<View>("login");
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [expensesCursor, setExpensesCursor] = useState<string | null>(null);
  const [expensesHasMore, setExpensesHasMore] = useState(false);
  const [expensesLoading, setExpensesLoading] = useState(false);
  const [expensesLoadingMore, setExpensesLoadingMore] = useState(false);
  const expensesLoadedRef = useRef(false);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [pickerGroups, setPickerGroups] = useState<GroupPickerItem[]>([]);
  const [groupBalances, setGroupBalances] = useState<
    Record<string, GroupBalanceSummary>
  >({});
  const [loadingBalanceIds, setLoadingBalanceIds] = useState<Set<string>>(
    new Set(),
  );
  const [groupsCursor, setGroupsCursor] = useState<string | null>(null);
  const [groupsHasMore, setGroupsHasMore] = useState(false);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupsLoadingMore, setGroupsLoadingMore] = useState(false);
  const groupsLoadedRef = useRef(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<
    "overview" | "activity" | "friends" | "groups" | "admin"
  >("overview");
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const [mounted, setMounted] = useState(false);
  const { theme, shouldPromptTheme, syncUserTheme } = useTheme();
  const [themeModalOpen, setThemeModalOpen] = useState(false);
  const [overviewRefreshKey, setOverviewRefreshKey] = useState(0);
  const [groupRefreshSignal, setGroupRefreshSignal] = useState(0);
  const [friendsRefreshSignal, setFriendsRefreshSignal] = useState(0);
  const [adminRefreshSignal, setAdminRefreshSignal] = useState(0);

  // Check for OAuth token or auth_error on mount, then verify session
  useEffect(() => {
    setMounted(true);

    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const token = params.get("token");
      if (token) {
        localStorage.setItem("auth_token", token);
      }
      const err = params.get("auth_error");
      if (err) {
        if (err === "account_blocked") {
          setAuthError("YOUR ACCOUNT HAS BEEN BLOCKED BY AN ADMINISTRATOR.");
        } else if (err === "access_denied") {
          setAuthError("GOOGLE SIGN-IN WAS CANCELLED.");
        } else {
          setAuthError(
            `AUTHENTICATION FAILED: ${err.toUpperCase().replace(/_/g, " ")}`,
          );
        }
      }
      if (token || err) {
        window.history.replaceState({}, "", window.location.pathname);
      }
    }

    getMe()
      .then((data) => {
        setUser(data.user);
    syncUserTheme(data.user.theme ?? null, true, data.user.colorPalette ?? null);
        setView("dashboard");
        loadDashboardData();
      })
      .catch(() => setLoading(false));
  }, []);

  const fetchDeferredGroupBalances = useCallback(async (ids: string[]) => {
    if (ids.length === 0) return;
    setLoadingBalanceIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      return next;
    });
    try {
      const res = await getGroupBalancesBatch(ids);
      setGroupBalances((prev) => ({ ...prev, ...res.balances }));
    } catch (err) {
      console.error("Failed to load group balances:", err);
      // Clear skeleton with settled fallback so UI never hangs indefinitely
      setGroupBalances((prev) => {
        const next = { ...prev };
        for (const id of ids) {
          if (next[id] === undefined) {
            next[id] = { lent: 0, borrowed: 0, netBalance: 0 };
          }
        }
        return next;
      });
    } finally {
      setLoadingBalanceIds((prev) => {
        const next = new Set(prev);
        ids.forEach((id) => next.delete(id));
        return next;
      });
    }
  }, []);

  const loadPickerGroups = useCallback(async () => {
    try {
      const data = await getGroupPicker();
      setPickerGroups(data.groups);
    } catch (err) {
      console.error("Failed to load group picker:", err);
    }
  }, []);

  const loadDashboardData = useCallback(async () => {
    try {
      const [dash, fr] = await Promise.all([getDashboard(), getFriends()]);
      setDashboard(dash);
      setFriends(fr.friends);
    } catch (err) {
      console.error("Failed to load data:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadExpenses = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setExpensesLoading(true);
    try {
      const exp = await getExpenses({ limit: 20 });
      setExpenses(exp.expenses);
      setExpensesCursor(exp.nextCursor);
      setExpensesHasMore(exp.hasMore);
      expensesLoadedRef.current = true;
    } catch (err) {
      console.error("Failed to load expenses:", err);
    } finally {
      if (!opts?.silent) setExpensesLoading(false);
    }
  }, []);

  const loadMoreExpenses = useCallback(async () => {
    if (!expensesHasMore || !expensesCursor || expensesLoadingMore) return;
    setExpensesLoadingMore(true);
    try {
      const exp = await getExpenses({ limit: 20, cursor: expensesCursor });
      setExpenses((prev) => {
        const seen = new Set(prev.map((e) => e.id));
        const unique = exp.expenses.filter((e) => !seen.has(e.id));
        return [...prev, ...unique];
      });
      setExpensesCursor(exp.nextCursor);
      setExpensesHasMore(exp.hasMore);
    } catch (err) {
      console.error("Failed to load more expenses:", err);
    } finally {
      setExpensesLoadingMore(false);
    }
  }, [expensesHasMore, expensesCursor, expensesLoadingMore]);

  const loadGroups = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setGroupsLoading(true);
      try {
        const data = await getGroups({ limit: 10 });
        setGroups(data.groups);
        setGroupsCursor(data.nextCursor);
        setGroupsHasMore(data.hasMore);
        groupsLoadedRef.current = true;
        // Defer balance computation so cards render immediately with skeletons
        void fetchDeferredGroupBalances(data.groups.map((g) => g.id));
      } catch (err) {
        console.error("Failed to load groups:", err);
      } finally {
        if (!opts?.silent) setGroupsLoading(false);
      }
    },
    [fetchDeferredGroupBalances],
  );

  const loadMoreGroups = useCallback(async () => {
    if (!groupsHasMore || !groupsCursor || groupsLoadingMore) return;
    setGroupsLoadingMore(true);
    try {
      const data = await getGroups({ limit: 10, cursor: groupsCursor });
      setGroups((prev) => {
        const existing = new Set(prev.map((g) => g.id));
        const unique = data.groups.filter((g) => !existing.has(g.id));
        return [...prev, ...unique];
      });
      setGroupsCursor(data.nextCursor);
      setGroupsHasMore(data.hasMore);
      void fetchDeferredGroupBalances(data.groups.map((g) => g.id));
    } catch (err) {
      console.error("Failed to load more groups:", err);
    } finally {
      setGroupsLoadingMore(false);
    }
  }, [groupsHasMore, groupsCursor, groupsLoadingMore, fetchDeferredGroupBalances]);

  const handleLogin = async (identifier: string, password: string) => {
    const data = await login({ identifier, password });
    setUser(data.user);
    syncUserTheme(data.user.theme ?? null, true, data.user.colorPalette ?? null);
    setView("dashboard");
    setLoading(true);
    await loadDashboardData();
  };

  const handleRegister = async (
    email: string,
    password: string,
    name: string,
    username: string,
  ) => {
    await register({ email, password, name, username });
    setView("login");
  };

  const handleLogout = async () => {
    await logout();
    setUser(null);
    syncUserTheme(undefined, false);
    setDashboard(null);
    setExpenses([]);
    setExpensesCursor(null);
    setExpensesHasMore(false);
    expensesLoadedRef.current = false;
    setFriends([]);
    setGroups([]);
    setPickerGroups([]);
    setGroupBalances({});
    setLoadingBalanceIds(new Set());
    setGroupsCursor(null);
    setGroupsHasMore(false);
    groupsLoadedRef.current = false;
    setSelectedGroup(null);
    setView("login");
    setActiveTab("overview");
  };

  const refreshData = async () => {
    const tasks: Array<Promise<unknown>> = [loadDashboardData()];
    if (expensesLoadedRef.current || activeTab === "activity") {
      tasks.push(loadExpenses({ silent: true }));
    }
    if (activeTab === "activity" || pickerGroups.length > 0) {
      tasks.push(loadPickerGroups());
    }
    await Promise.all(tasks);
    setOverviewRefreshKey((k) => k + 1);
  };

  const handlePullRefresh = useCallback(async () => {
    if (activeTab === "overview") {
      await loadDashboardData();
      setOverviewRefreshKey((k) => k + 1);
    } else if (activeTab === "activity") {
      await Promise.all([
        loadExpenses({ silent: expensesLoadedRef.current }),
        loadPickerGroups(),
      ]);
    } else if (activeTab === "friends") {
      await loadDashboardData();
      setFriendsRefreshSignal((s) => s + 1);
    } else if (activeTab === "groups") {
      if (selectedGroup) {
        setGroupRefreshSignal((s) => s + 1);
        await loadDashboardData();
      } else {
        await loadGroups({ silent: groupsLoadedRef.current });
      }
    } else if (activeTab === "admin") {
      setAdminRefreshSignal((s) => s + 1);
    }
  }, [
    activeTab,
    selectedGroup,
    loadDashboardData,
    loadExpenses,
    loadPickerGroups,
    loadGroups,
  ]);

  const handleTabChange = (tab: typeof activeTab) => {
    setActiveTab(tab);
    setSelectedGroup(null);
  };

  const handleManualRefresh = useCallback(async () => {
    if (isRefreshing || loading) return;
    setIsRefreshing(true);
    try {
      await handlePullRefresh();
    } finally {
      setIsRefreshing(false);
    }
  }, [isRefreshing, loading, handlePullRefresh]);

  // Lazy load Activity expenses & group picker when Activity tab opens
  useEffect(() => {
    if (activeTab === "activity") {
      void loadExpenses({ silent: expensesLoadedRef.current });
      void loadPickerGroups();
    }
  }, [activeTab, loadExpenses, loadPickerGroups]);

  // Refresh groups in the background (stale-while-revalidate) when Groups tab opens
  useEffect(() => {
    if (activeTab === "groups") {
      void loadGroups({ silent: groupsLoadedRef.current });
    }
  }, [activeTab, loadGroups]);

  // Initial SSR / hydration guard
  if (!mounted) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="spinner-tactical" />
      </div>
    );
  }

  // --- Auth views ---
  if (view !== "dashboard" || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <div className="w-full max-w-md">
          <div className="text-center mb-8">
            <h1 className="text-5xl font-mono font-bold text-tac-accent tracking-[0.15em] uppercase">
              {theme === "material-you" ? "Split" : "[ SPLIT ]"}
            </h1>
            <p className="text-tac-muted text-xs uppercase tracking-[0.3em] mt-3 font-mono">
              Expense Manager v1.0
            </p>
            <div className="mt-4 border-t border-tac-border w-16 mx-auto" />
          </div>

          {authError && (
            <div className="alert-tactical-error mb-4 font-mono text-xs">
              {authError}
            </div>
          )}

          {view === "login" && (
            <LoginForm
              onLogin={handleLogin}
              onSwitchToRegister={() => setView("register")}
            />
          )}
          {view === "register" && (
            <RegisterForm
              onRegister={handleRegister}
              onSwitchToLogin={() => setView("login")}
            />
          )}
        </div>
      </div>
    );
  }

  // --- App shell ---
  return (
    <div className="min-h-screen flex flex-col">
      {/* Header */}
      <header className="bg-tac-surface border-b border-tac-border sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-2 sm:px-4 flex flex-wrap items-center justify-between gap-2 sm:gap-3 py-2 sm:py-3">
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-mono font-bold text-tac-accent tracking-[0.15em] uppercase">
              {theme === "material-you" ? "Split" : "[ SPLIT ]"}
            </h1>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isRefreshing || loading}
              className="btn-tactical-ghost px-1.5 py-1 text-tac-accent disabled:opacity-50"
              title="Refresh"
              aria-label="Refresh current view"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`}
              />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs text-tac-muted uppercase tracking-wider font-mono">
              {user.name}
            </span>
            <span className="text-[10px] text-tac-dim font-mono">
              {user.email}
            </span>
            {user.isAdmin && (
              <span className="badge-tactical-amber">ADMIN</span>
            )}
            <button
              onClick={() => setThemeModalOpen(true)}
              className="btn-tactical-ghost px-2 py-1.5"
              title="Theme & color palette"
              aria-label="Theme & color palette"
            >
              <Palette className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={handleLogout}
              className="btn-tactical-ghost text-[10px] px-3 py-1"
            >
              {theme === "material-you" ? "Logout" : "[ LOGOUT ]"}
            </button>
          </div>
        </div>

        {/* Tabs */}
        <nav className="max-w-5xl mx-auto px-2 sm:px-4 flex flex-wrap gap-1 sm:gap-2 overflow-x-auto pb-2 sm:pb-3">
          {[
            ["overview", "[ Overview ]"],
            ["activity", "[ Activity ]"],
            ["friends", "[ Friends ]"],
            ["groups", "[ Groups ]"],
            ...(user.isAdmin ? ([["admin", "[ Admin ]"]] as const) : []),
          ].map(([tab, label]) => (
            <button
              key={tab}
              onClick={() => handleTabChange(tab as typeof activeTab)}
              className={`tab-tactical ${
                activeTab === tab
                  ? "tab-tactical-active"
                  : "tab-tactical-inactive"
              }`}
            >
              {formatLabel(label, theme)}
            </button>
          ))}
        </nav>
      </header>

      {/* Main content */}
      <PullToRefresh onRefresh={handlePullRefresh} enabled={!loading}>
      <main className="flex-1 max-w-5xl mx-auto w-full p-4">
        {loading ? (
          <div className="flex items-center justify-center h-64">
            <div className="spinner-tactical" />
          </div>
        ) : (
          <>
            {activeTab === "overview" && dashboard && (
              <div className="space-y-6">
                <Dashboard
                  data={dashboard}
                  currentUserId={user.id}
                  onSettled={refreshData}
                />
                <FriendsOverview
                  currentUserId={user.id}
                  friends={friends}
                  refreshKey={overviewRefreshKey}
                  onSettled={refreshData}
                />
                <TagOverview
                  currentUserId={user.id}
                  refreshKey={overviewRefreshKey}
                />
              </div>
            )}
            {activeTab === "activity" && (
              <div className="space-y-6">
                <CreateExpenseForm
                  friends={friends}
                  groups={pickerGroups}
                  currentUser={user}
                  onCreated={refreshData}
                />
                {expensesLoading && expenses.length === 0 ? (
                  <div className="flex justify-center py-12">
                    <div className="spinner-tactical" />
                  </div>
                ) : (
                  <ExpenseList
                    expenses={expenses}
                    groups={pickerGroups}
                    currentUserId={user.id}
                    isAdmin={user.isAdmin}
                    hasMore={expensesHasMore}
                    loadingMore={expensesLoadingMore}
                    onLoadMore={loadMoreExpenses}
                    onSettled={refreshData}
                  />
                )}
              </div>
            )}
            {activeTab === "friends" && (
              <div className="space-y-6">
                <AddFriendForm onAdded={refreshData} />
                <FriendList
                  friends={friends}
                  onChanged={refreshData}
                  refreshSignal={friendsRefreshSignal}
                />
              </div>
            )}
            {activeTab === "groups" && !selectedGroup && (
              <div className="space-y-6">
                <CreateGroupForm
                  friends={friends}
                  onCreated={() => {
                    void loadGroups({ silent: groupsLoadedRef.current });
                    void loadPickerGroups();
                  }}
                />
                <GroupsList
                  groups={groups}
                  loading={groupsLoading}
                  balances={groupBalances}
                  loadingBalanceIds={loadingBalanceIds}
                  hasMore={groupsHasMore}
                  loadingMore={groupsLoadingMore}
                  onLoadMore={loadMoreGroups}
                  onSelectGroup={setSelectedGroup}
                />
              </div>
            )}
            {activeTab === "groups" && selectedGroup && (
              <GroupDetailView
                groupId={selectedGroup}
                currentUser={user}
                friends={friends}
                onBack={() => setSelectedGroup(null)}
                onChanged={refreshData}
                refreshSignal={groupRefreshSignal}
              />
            )}
            {activeTab === "admin" && user.isAdmin && (
              <AdminPanel refreshSignal={adminRefreshSignal} />
            )}
          </>
        )}
      </main>
      </PullToRefresh>

      {(shouldPromptTheme || themeModalOpen) && (
        <ThemeSelectorModal
          isOnboardingPrompt={shouldPromptTheme && !themeModalOpen}
          onClose={() => setThemeModalOpen(false)}
          onSaved={(savedTheme, savedPalette) =>
            setUser((prev) =>
              prev
                ? { ...prev, theme: savedTheme, colorPalette: savedPalette }
                : prev,
            )
          }

        />
      )}
    </div>
  );
}
