export interface NetSplitRow {
  counterpart_id: string;
  name: string;
  username: string | null;
  email: string;
  expense_id: string;
  amount_owed: number;
}

export interface FriendUserRow {
  id: string;
  name: string;
  username: string | null;
  email: string;
}

export interface NetCounterpart {
  userId: string;
  name: string;
  username: string | null;
  email: string;
  totalAmount: number;
  lentAmount: number;
  borrowedAmount: number;
  expenseCount: number;
  isFriend?: boolean;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Parses a keyset pagination cursor formatted as `<unix_seconds>:<id>`.
 */
export function parseCursor(
  raw: string | undefined,
): { ok: true; value: { ts: number; id: string } | null } | { ok: false } {
  if (!raw || raw.trim() === "") return { ok: true, value: null };
  const sep = raw.indexOf(":");
  if (sep <= 0 || sep === raw.length - 1) return { ok: false };
  const ts = Number(raw.slice(0, sep));
  const id = raw.slice(sep + 1).trim();
  if (!Number.isInteger(ts) || ts < 0 || !id) return { ok: false };
  return { ok: true, value: { ts, id } };
}

/**
 * Splits an array into chunks to stay safely below Cloudflare D1's
 * 100-bound-parameter-per-query limit for `WHERE ... IN (...)` clauses.
 */
export function chunkArray<T>(items: T[], size = 80): T[][] {
  if (items.length <= size) return items.length === 0 ? [] : [items];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Aggregates bilateral unpaid splits into net balances per counterpart user.
 * Optionally includes settled friends (`includeSettled = true`).
 */
export function aggregateNetCounterparts(params: {
  othersOweRows: NetSplitRow[];
  iOweRows: NetSplitRow[];
  friendRows?: FriendUserRow[];
  includeSettled?: boolean;
}): NetCounterpart[] {
  const { othersOweRows, iOweRows, friendRows, includeSettled = false } = params;
  const friendIds = new Set((friendRows || []).map((f) => f.id));
  const hasFriendContext = friendRows !== undefined;

  const userMap = new Map<
    string,
    {
      userId: string;
      name: string;
      username: string | null;
      email: string;
      lent: number;
      borrowed: number;
      expenseIds: Set<string>;
      isFriend: boolean;
    }
  >();

  const ensureEntry = (
    id: string,
    name: string,
    username: string | null,
    email: string,
  ) => {
    let entry = userMap.get(id);
    if (!entry) {
      entry = {
        userId: id,
        name,
        username: username || null,
        email,
        lent: 0,
        borrowed: 0,
        expenseIds: new Set<string>(),
        isFriend: friendIds.has(id),
      };
      userMap.set(id, entry);
    }
    return entry;
  };

  if (includeSettled && friendRows) {
    for (const f of friendRows) {
      ensureEntry(f.id, f.name, f.username, f.email);
    }
  }

  for (const r of othersOweRows) {
    const entry = ensureEntry(r.counterpart_id, r.name, r.username, r.email);
    entry.lent += Number(r.amount_owed) || 0;
    entry.expenseIds.add(r.expense_id);
  }

  for (const r of iOweRows) {
    const entry = ensureEntry(r.counterpart_id, r.name, r.username, r.email);
    entry.borrowed += Number(r.amount_owed) || 0;
    entry.expenseIds.add(r.expense_id);
  }

  return Array.from(userMap.values())
    .filter((u) => includeSettled || u.expenseIds.size > 0)
    .map((u) => {
      const item: NetCounterpart = {
        userId: u.userId,
        name: u.name,
        username: u.username,
        email: u.email,
        totalAmount: round2(u.lent - u.borrowed),
        lentAmount: round2(u.lent),
        borrowedAmount: round2(u.borrowed),
        expenseCount: u.expenseIds.size,
      };
      if (hasFriendContext) {
        item.isFriend = u.isFriend;
      }
      return item;
    })
    .sort((a, b) => {
      const magDiff = Math.abs(b.totalAmount) - Math.abs(a.totalAmount);
      if (Math.abs(magDiff) > 0.001) return magDiff;
      const volDiff =
        b.lentAmount + b.borrowedAmount - (a.lentAmount + a.borrowedAmount);
      if (Math.abs(volDiff) > 0.001) return volDiff;
      return a.name.localeCompare(b.name);
    });
}

/**
 * Batch-fetches tag names mapped by expense_id for constituent expense lists.
 * Chunks IDs to stay under D1's 100-bound-parameter limit.
 */
export async function fetchTagNamesByExpense(
  db: D1Database,
  expenseIds: string[],
): Promise<Record<string, string[]>> {
  const tagsByExpense: Record<string, string[]> = {};
  const chunks = chunkArray(expenseIds, 80);
  if (chunks.length === 0) return tagsByExpense;

  const results = await Promise.all(
    chunks.map((chunk) => {
      const placeholders = chunk.map(() => "?").join(",");
      return db
        .prepare(
          `SELECT et.expense_id, t.name
           FROM ExpenseTags et
           JOIN Tags t ON et.tag_id = t.id
           WHERE et.expense_id IN (${placeholders})`,
        )
        .bind(...chunk)
        .all<{ expense_id: string; name: string }>();
    }),
  );

  for (const res of results) {
    for (const tr of res.results || []) {
      if (!tagsByExpense[tr.expense_id]) tagsByExpense[tr.expense_id] = [];
      tagsByExpense[tr.expense_id].push(tr.name);
    }
  }

  return tagsByExpense;
}

/**
 * Batch-fetches tag objects ({ id, name }) mapped by expense_id.
 * Chunks IDs to stay under D1's 100-bound-parameter limit.
 */
export async function fetchTagObjectsByExpense(
  db: D1Database,
  expenseIds: string[],
): Promise<Record<string, Array<{ id: string; name: string }>>> {
  const tagsByExpense: Record<string, Array<{ id: string; name: string }>> = {};
  const chunks = chunkArray(expenseIds, 80);
  if (chunks.length === 0) return tagsByExpense;

  const results = await Promise.all(
    chunks.map((chunk) => {
      const placeholders = chunk.map(() => "?").join(",");
      return db
        .prepare(
          `SELECT et.expense_id, t.id, t.name
           FROM ExpenseTags et
           JOIN Tags t ON et.tag_id = t.id
           WHERE et.expense_id IN (${placeholders})`,
        )
        .bind(...chunk)
        .all<{ expense_id: string; id: string; name: string }>();
    }),
  );

  for (const res of results) {
    for (const tr of res.results || []) {
      if (!tagsByExpense[tr.expense_id]) tagsByExpense[tr.expense_id] = [];
      tagsByExpense[tr.expense_id].push({ id: tr.id, name: tr.name });
    }
  }

  return tagsByExpense;
}

export interface ExpenseSplitRow {
  id: string;
  user_id: string;
  user_name: string;
  amount_owed: number;
  is_paid: number;
  settlement_requested: number;
}

/**
 * Batch-fetches full split rows mapped by expense_id for expense list responses.
 * Chunks IDs to stay under D1's 100-bound-parameter limit.
 */
export async function fetchSplitsByExpense(
  db: D1Database,
  expenseIds: string[],
): Promise<Record<string, ExpenseSplitRow[]>> {
  const splitsByExpense: Record<string, ExpenseSplitRow[]> = {};
  const chunks = chunkArray(expenseIds, 80);
  if (chunks.length === 0) return splitsByExpense;

  const results = await Promise.all(
    chunks.map((chunk) => {
      const placeholders = chunk.map(() => "?").join(",");
      return db
        .prepare(
          `SELECT s.id, s.expense_id, s.user_id, s.amount_owed, s.is_paid, s.settlement_requested,
                  u.name AS user_name
           FROM ExpenseSplits s
           JOIN Users u ON s.user_id = u.id
           WHERE s.expense_id IN (${placeholders})`,
        )
        .bind(...chunk)
        .all<ExpenseSplitRow & { expense_id: string }>();
    }),
  );

  for (const res of results) {
    for (const sr of res.results || []) {
      if (!splitsByExpense[sr.expense_id]) splitsByExpense[sr.expense_id] = [];
      splitsByExpense[sr.expense_id].push({
        id: sr.id,
        user_id: sr.user_id,
        user_name: sr.user_name,
        amount_owed: Number(sr.amount_owed) || 0,
        is_paid: Number(sr.is_paid) || 0,
        settlement_requested: Number(sr.settlement_requested) || 0,
      });
    }
  }

  return splitsByExpense;
}

/**
 * Maps raw SQL constituent expense rows into the API response shape and calculates total.
 */
export function formatConstituentExpenses(
  rawExpenses: Array<Record<string, unknown>>,
  tagsByExpense: Record<string, string[]>,
  currentUserId: string,
  signedNetTotal: boolean,
) {
  const expenses = rawExpenses.map((r) => ({
    id: r.id as string,
    name: r.name as string,
    description: (r.description as string) || null,
    totalExpenseAmount: Number(r.total_expense_amount) || 0,
    mySplitAmount: Number(r.my_split_amount) || 0,
    createdAt: Number(r.created_at) || 0,
    payerId: r.payer_id as string,
    payerName: r.payer_name as string,
    groupId:
      r.group_id && r.group_id !== "null" ? (r.group_id as string) : null,
    groupName:
      r.group_name && r.group_name !== "null" ? (r.group_name as string) : null,
    splitId: r.split_id as string,
    isPaid: Number(r.is_paid) || 0,
    settlementRequested: Number(r.settlement_requested) || 0,
    tags: tagsByExpense[r.id as string] || [],
  }));

  const rawTotal = signedNetTotal
    ? expenses.reduce(
        (sum, e) =>
          sum + (e.payerId === currentUserId ? e.mySplitAmount : -e.mySplitAmount),
        0,
      )
    : expenses.reduce((sum, e) => sum + e.mySplitAmount, 0);

  return { expenses, total: round2(rawTotal) };
}
