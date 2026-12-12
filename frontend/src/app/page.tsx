"use client";

import { useState, useEffect, useCallback } from "react";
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
  getGroups,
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
import { Palette } from "lucide-react";

type View = "login" | "register" | "dashboard";

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [view, setView] = useState<View>("login");
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);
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

  const loadDashboardData = useCallback(async () => {
    try {
      const [dash, exp, fr, grp] = await Promise.all([
        getDashboard(),
        getExpenses(),
        getFriends(),
        getGroups(),
      ]);
      setDashboard(dash);
      setExpenses(exp.expenses);
      setFriends(fr.friends);
      setGroups(grp.groups);
    } catch (err) {
      console.error("Failed to load data:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadGroups = useCallback(async () => {
    setGroupsLoading(true);
    try {
      const data = await getGroups();
      setGroups(data.groups);
    } catch (err) {
      console.error("Failed to load groups:", err);
    } finally {
      setGroupsLoading(false);
    }
  }, []);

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
    setFriends([]);
    setGroups([]);
    setSelectedGroup(null);
    setView("login");
    setActiveTab("overview");
  };

  const refreshData = async () => {
    await loadDashboardData();
    setOverviewRefreshKey((k) => k + 1);
  };

  const handlePullRefresh = useCallback(async () => {
    if (activeTab === "overview") {
      await loadDashboardData();
      setOverviewRefreshKey((k) => k + 1);
    } else if (activeTab === "activity") {
      await loadDashboardData();
    } else if (activeTab === "friends") {
      await loadDashboardData();
      setFriendsRefreshSignal((s) => s + 1);
    } else if (activeTab === "groups") {
      if (selectedGroup) {
        setGroupRefreshSignal((s) => s + 1);
        await loadDashboardData();
      } else {
        await loadGroups();
      }
    } else if (activeTab === "admin") {
      setAdminRefreshSignal((s) => s + 1);
    }
  }, [activeTab, selectedGroup, loadDashboardData, loadGroups]);

  const handleTabChange = (tab: typeof activeTab) => {
    setActiveTab(tab);
    setSelectedGroup(null);
  };

  // Load groups when the Groups tab is opened
  useEffect(() => {
    if (activeTab === "groups") {
      loadGroups();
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
          <h1 className="text-lg font-mono font-bold text-tac-accent tracking-[0.15em] uppercase">
            {theme === "material-you" ? "Split" : "[ SPLIT ]"}
          </h1>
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
                <TagOverview expenses={expenses} currentUserId={user.id} />
              </div>
            )}
            {activeTab === "activity" && (
              <div className="space-y-6">
                <CreateExpenseForm
                  friends={friends}
                  groups={groups}
                  currentUser={user}
                  onCreated={refreshData}
                />
                <ExpenseList
                  expenses={expenses}
                  groups={groups}
                  currentUserId={user.id}
                  isAdmin={user.isAdmin}
                  onSettled={refreshData}
                />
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
                <CreateGroupForm friends={friends} onCreated={loadGroups} />
                <GroupsList
                  groups={groups}
                  loading={groupsLoading}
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
