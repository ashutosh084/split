const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8787";

interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

/**
 * Typed fetch wrapper for the Split API.
 * Automatically includes auth_token cookie and handles JSON serialization.
 */
export async function apiFetch<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { method = "GET", body, headers = {} } = options;

  const authHeaders: Record<string, string> = { ...headers };
  if (typeof window !== "undefined") {
    const token = localStorage.getItem("auth_token");
    if (token && !authHeaders["Authorization"]) {
      authHeaders["Authorization"] = `Bearer ${token}`;
    }
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...authHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  let data: any;
  try {
    data = await res.json();
  } catch {
    data = {};
  }

  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined") {
      localStorage.removeItem("auth_token");
    }
    const errorMessage =
      typeof data.error === "string"
        ? data.error
        : data.error?.message ||
          (Array.isArray(data.error?.issues)
            ? data.error.issues
                .map((i: { message?: string }) => i.message)
                .filter(Boolean)
                .join(", ")
            : undefined) ||
          data.message ||
          "Request failed";
    throw new ApiError(errorMessage, res.status);
  }

  return data as T;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

// --- Auth ---

export interface LoginPayload {
  identifier: string;
  password: string;
}

export interface RegisterPayload {
  email: string;
  password: string;
  name: string;
  username: string;
}

export type ThemeId = "tactical" | "material-you";

export type PaletteId =
  | "phosphor-green"
  | "amber-crt"
  | "cyber-cyan"
  | "royal-violet"
  | "cobalt-blue";

export interface User {
  id: string;
  email: string;
  name: string;
  username: string;
  isAdmin: boolean;
  theme?: ThemeId | null;
  colorPalette?: PaletteId | null;
}

export interface AuthResponse {
  message: string;
  user: User;
  token: string;
}

export async function login(payload: LoginPayload) {
  const res = await apiFetch<AuthResponse>("/api/auth/login", {
    method: "POST",
    body: payload,
  });
  if (res.token && typeof window !== "undefined") {
    localStorage.setItem("auth_token", res.token);
  }
  return res;
}

export async function register(payload: RegisterPayload) {
  return apiFetch<{ message: string }>("/api/auth/register", {
    method: "POST",
    body: payload,
  });
}

export async function logout() {
  if (typeof window !== "undefined") {
    localStorage.removeItem("auth_token");
  }
  return apiFetch<{ message: string }>("/api/auth/logout", {
    method: "POST",
  });
}

export async function getMe() {
  return apiFetch<{ user: User }>("/api/auth/me");
}

export async function updateTheme(theme: ThemeId) {
  return apiFetch<{ theme: ThemeId }>("/api/users/me/theme", {
    method: "PATCH",
    body: { theme },
  });
}

export async function updatePalette(palette: PaletteId) {
  return apiFetch<{ palette: PaletteId }>("/api/users/me/palette", {
    method: "PATCH",
    body: { palette },
  });
}

// --- Expenses ---

export interface Split {
  userId: string;
  amountOwed: number;
}

export interface CreateExpensePayload {
  amount: number;
  name: string;
  description?: string;
  tags?: string[];
  splits: Split[];
  groupId?: string;
  payerId?: string;
}

export interface Expense {
  id: string;
  payer_id: string;
  created_by?: string | null;
  group_id?: string | null;
  group_name?: string | null;
  payer_name: string;
  amount: number;
  name: string;
  description: string | null;
  created_at: number;
  splits?: ExpenseSplit[];
  tags?: Tag[];
}

export interface ExpenseSplit {
  id: string;
  user_id: string;
  user_name: string;
  amount_owed: number;
  is_paid: number;
  settlement_requested: number;
}

/**
 * Identifies a 1-to-1 transfer purely from its split structure:
 * 2 users involved, one with ₹0.00 share and the other with the full amount.
 */
export function isTransferExpense(expense: Expense): boolean {
  if (!expense.splits || expense.splits.length !== 2 || expense.amount <= 0) {
    return false;
  }
  const zeroSplits = expense.splits.filter(
    (s) => Math.abs(s.amount_owed) < 0.005,
  );
  const fullSplits = expense.splits.filter(
    (s) => Math.abs(s.amount_owed - expense.amount) < 0.01,
  );
  return zeroSplits.length === 1 && fullSplits.length === 1;
}

export interface Tag {
  id: string;
  name: string;
}

export interface ScannedBillResult {
  name: string;
  amount: number;
  description?: string;
}

export async function createExpense(payload: CreateExpensePayload) {
  return apiFetch<{ message: string; expenseId: string }>("/api/expenses", {
    method: "POST",
    body: payload,
  });
}

export async function scanBillImage(
  imageBlob: Blob,
): Promise<ScannedBillResult> {
  const formData = new FormData();
  formData.append("bill_image", imageBlob, "receipt_scan.jpg");

  const headers: Record<string, string> = {};
  if (typeof window !== "undefined") {
    const token = localStorage.getItem("auth_token");
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
  }

  const res = await fetch(`${API_BASE}/api/expenses/scan-bill`, {
    method: "POST",
    credentials: "include",
    headers,
    body: formData,
  });

  const data = await res.json();
  if (!res.ok) {
    throw new ApiError(data.error || "Failed to scan bill", res.status);
  }

  return data as ScannedBillResult;
}

export interface ExpensesPageResponse {
  expenses: Expense[];
  nextCursor: string | null;
  hasMore: boolean;
}

export async function getExpenses(opts?: {
  limit?: number;
  cursor?: string | null;
  tag?: string;
}) {
  const params = new URLSearchParams();
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.cursor) params.set("cursor", opts.cursor);
  if (opts?.tag) params.set("tag", opts.tag);
  const qs = params.toString();
  return apiFetch<ExpensesPageResponse>(`/api/expenses${qs ? `?${qs}` : ""}`);
}

export interface TagSummaryItem {
  id: string;
  name: string;
  expenseCount: number;
  totalAmount: number;
}

export interface TagSummaryResponse {
  tags: TagSummaryItem[];
  untaggedCount: number;
  untaggedTotal: number;
}

export async function getTagSummary() {
  return apiFetch<TagSummaryResponse>("/api/users/me/tag-summary");
}

export async function getExpense(id: string) {
  return apiFetch<Expense>(`/api/expenses/${id}`);
}

export async function requestSettleExpense(expenseId: string) {
  return apiFetch<{ message: string }>(`/api/expenses/${expenseId}/settle`, {
    method: "PATCH",
  });
}

export async function approveSettlement(expenseId: string, splitId: string) {
  return apiFetch<{ message: string }>(
    `/api/expenses/${expenseId}/settle/${splitId}/approve`,
    { method: "PATCH" },
  );
}

export async function assignExpenseToGroup(expenseId: string, groupId: string) {
  return apiFetch<{
    message: string;
    expenseId: string;
    groupId: string;
    groupName: string;
  }>(`/api/expenses/${expenseId}/group`, {
    method: "PATCH",
    body: { groupId },
  });
}

export async function deleteExpense(expenseId: string, force?: boolean) {
  const endpoint = force
    ? `/api/expenses/${expenseId}?force=true`
    : `/api/expenses/${expenseId}`;
  return apiFetch<{ message: string; expenseId: string }>(endpoint, {
    method: "DELETE",
  });
}

// --- Groups ---

export interface Group {
  id: string;
  name: string;
  description: string | null;
  created_by: string;
  created_at: number;
  memberCount: number;
  memberIds?: string[];
  /** Net balance for the current user within this group (lent - borrowed). */
  netBalance?: number;
}

export interface GroupBalanceSummary {
  lent: number;
  borrowed: number;
  netBalance: number;
}

export interface GroupsPageResponse {
  groups: Group[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface GroupPickerItem {
  id: string;
  name: string;
  memberIds: string[];
  memberCount: number;
}

export interface GroupMember {
  id: string;
  email: string;
  name: string;
  username?: string;
}

export interface GroupInsights {
  totalGroupExpenditure: number;
  individualExpenditure: number;
  lent: number;
  borrowed: number;
  netBalance: number;
}

export interface GroupDetail extends Group {
  members: GroupMember[];
  insights: GroupInsights;
  expenses: Expense[];
  expensesNextCursor?: string | null;
  expensesHasMore?: boolean;
}

export interface CreateGroupPayload {
  name: string;
  description?: string;
  memberIds?: string[];
}

export async function getGroups(opts?: {
  limit?: number;
  cursor?: string | null;
}) {
  const params = new URLSearchParams();
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.cursor) params.set("cursor", opts.cursor);
  const qs = params.toString();
  return apiFetch<GroupsPageResponse>(`/api/groups${qs ? `?${qs}` : ""}`);
}

export async function getGroupBalancesBatch(groupIds: string[]) {
  if (groupIds.length === 0) {
    return { balances: {} as Record<string, GroupBalanceSummary> };
  }
  const params = new URLSearchParams({ ids: groupIds.join(",") });
  return apiFetch<{ balances: Record<string, GroupBalanceSummary> }>(
    `/api/groups/balances?${params.toString()}`,
  );
}

export async function getGroupPicker() {
  return apiFetch<{ groups: GroupPickerItem[] }>("/api/groups/picker");
}

export async function getGroup(id: string) {
  return apiFetch<GroupDetail>(`/api/groups/${id}`);
}

export async function getGroupExpenses(
  id: string,
  opts?: { limit?: number; cursor?: string | null },
) {
  const params = new URLSearchParams();
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.cursor) params.set("cursor", opts.cursor);
  const qs = params.toString();
  return apiFetch<ExpensesPageResponse>(
    `/api/groups/${id}/expenses${qs ? `?${qs}` : ""}`,
  );
}

export async function createGroup(payload: CreateGroupPayload) {
  return apiFetch<{ message: string; group: Group }>("/api/groups", {
    method: "POST",
    body: payload,
  });
}

export async function addGroupMembers(groupId: string, userIds: string[]) {
  return apiFetch<{ message: string }>(`/api/groups/${groupId}/members`, {
    method: "POST",
    body: { userIds },
  });
}

// --- Friends ---

export interface Friend {
  id: string;
  email: string;
  name: string;
  username?: string;
}

export interface FriendRequest {
  id: string;
  from_user_id: string;
  to_user_id: string;
  status: string;
  created_at: number;
  from_name?: string;
  from_email?: string;
  to_name?: string;
  to_email?: string;
}

export async function addFriend(friendEmail: string) {
  return apiFetch<{
    message: string;
    requestId?: string;
    friend?: Friend;
    recipient?: { id: string; email: string; name: string };
  }>("/api/friends", {
    method: "POST",
    body: { friendEmail },
  });
}

export async function getFriends() {
  return apiFetch<{ friends: Friend[] }>("/api/friends");
}

export async function getIncomingFriendRequests() {
  return apiFetch<{ requests: FriendRequest[] }>(
    "/api/friends/requests/incoming",
  );
}

export async function getOutgoingFriendRequests() {
  return apiFetch<{ requests: FriendRequest[] }>(
    "/api/friends/requests/outgoing",
  );
}

export async function acceptFriendRequest(requestId: string) {
  return apiFetch<{ message: string }>(
    `/api/friends/requests/${requestId}/accept`,
    { method: "POST" },
  );
}

export async function rejectFriendRequest(requestId: string) {
  return apiFetch<{ message: string }>(
    `/api/friends/requests/${requestId}/reject`,
    { method: "POST" },
  );
}

// --- Users ---

export interface DashboardData {
  totalSpent: number;
  iOwe: number;
  othersOweMe: number;
  netBalance: number;
}

export interface TagBreakdown {
  name: string;
  total: number;
}

export interface TagSuggestion {
  id: string;
  name: string;
}

export async function getTagSuggestions() {
  return apiFetch<{ tags: TagSuggestion[] }>("/api/users/me/tag-suggestions");
}

export async function getDashboard() {
  return apiFetch<DashboardData>("/api/users/me/dashboard");
}

export async function getTagBreakdown() {
  return apiFetch<{ tags: TagBreakdown[] }>("/api/users/me/tags");
}

export async function searchUsers(query: string) {
  return apiFetch<{ users: Friend[] }>(
    `/api/users/search?q=${encodeURIComponent(query)}`,
  );
}

// --- Admin ---

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  username?: string;
  is_admin: number;
  is_blocked: number;
}

export async function getAllUsers() {
  return apiFetch<{ users: AdminUser[] }>("/api/admin/users");
}

export async function blockUser(userId: string) {
  return apiFetch<{ message: string }>(`/api/admin/users/${userId}/block`, {
    method: "PATCH",
  });
}

export async function unblockUser(userId: string) {
  return apiFetch<{ message: string }>(`/api/admin/users/${userId}/unblock`, {
    method: "PATCH",
  });
}

// --- Balances Drill-down ---

export interface BalanceCounterpart {
  userId: string;
  name: string;
  username: string | null;
  email: string;
  totalAmount: number;
  lentAmount?: number;
  borrowedAmount?: number;
  expenseCount: number;
  isFriend?: boolean;
}

export interface BalanceBreakdownResponse {
  type: string;
  total: number;
  counterparts: BalanceCounterpart[];
}

export interface ConstituentExpense {
  id: string;
  name: string;
  description: string | null;
  totalExpenseAmount: number;
  mySplitAmount: number;
  createdAt: number;
  payerId: string;
  payerName: string;
  groupId: string | null;
  groupName: string | null;
  splitId: string;
  isPaid: number;
  settlementRequested: number;
  tags: string[];
}

export interface ConstituentExpensesResponse {
  counterpart: {
    userId: string;
    name: string;
    username: string | null;
    email: string;
  };
  type: string;
  total: number;
  expenses: ConstituentExpense[];
}

export async function getOverviewBalances(
  type: string = "i_owe",
  options?: { includeSettled?: boolean },
) {
  const params = new URLSearchParams({ type });
  if (options?.includeSettled) {
    params.set("includeSettled", "true");
  }
  return apiFetch<BalanceBreakdownResponse>(
    `/api/users/me/balances?${params.toString()}`,
  );
}

export async function getOverviewBalanceExpenses(
  counterpartId: string,
  type: string = "i_owe",
) {
  return apiFetch<ConstituentExpensesResponse>(
    `/api/users/me/balances/${counterpartId}/expenses?type=${encodeURIComponent(type)}`,
  );
}

export async function getGroupBalances(groupId: string, type: string = "borrowed") {
  return apiFetch<BalanceBreakdownResponse>(
    `/api/groups/${groupId}/balances?type=${encodeURIComponent(type)}`,
  );
}

export async function getGroupBalanceExpenses(
  groupId: string,
  memberId: string,
  type: string = "borrowed",
) {
  return apiFetch<ConstituentExpensesResponse>(
    `/api/groups/${groupId}/balances/${memberId}/expenses?type=${encodeURIComponent(type)}`,
  );
}

// --- Voice Expense Parsing ---

export interface VoiceCandidate {
  id: string;
  name: string;
  username?: string | null;
}

export interface ParseVoiceRequest {
  text?: string;
  audioBase64?: string;
  audioMimeType?: string;
  language?: "en-IN" | "hi-IN" | "auto";
  context: {
    currentUserId: string;
    currentUserName: string;
    isGroup: boolean;
    groupId?: string;
    groupName?: string;
    candidates: VoiceCandidate[];
  };
}

export interface ResolvedVoiceExpense {
  name: string;
  amount: number;
  description: string;
  payerId: string;
  participantIds: string[];
  isAllParticipants: boolean;
  tags: string[];
}

export interface ParseVoiceResponse {
  isResolved: boolean;
  expense?: ResolvedVoiceExpense;
  error?: string;
}

export async function parseVoiceExpense(payload: ParseVoiceRequest) {
  return apiFetch<ParseVoiceResponse>("/api/expenses/parse-voice", {
    method: "POST",
    body: payload,
  });
}

export async function transcribeLiveAudio(payload: {
  audioBase64: string;
  audioMimeType?: string;
  language?: "en-IN" | "hi-IN" | "auto";
}): Promise<{ text: string }> {
  return apiFetch<{ text: string }>("/api/expenses/transcribe-live", {
    method: "POST",
    body: payload,
  });
}



