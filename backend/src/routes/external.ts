import { Hono, type Context } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import type { Bindings, Variables } from "../types";
import { apiKeyAuth } from "../middleware/apiKeyAuth";
import { uuid } from "../utils/helpers";
import {
  fetchSplitsByExpense,
  fetchTagNamesByExpense,
  round2,
} from "../utils/balances";
import {
  notifyExpenseAdded,
  notifyExpenseAssignedToGroup,
} from "../utils/email-notifications";

export const externalRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();

// All third-party endpoints under this router require API key authentication
externalRoutes.use("*", apiKeyAuth);

// --- Shared Types & Helpers ---

interface ResolvedUser {
  id: string;
  name: string;
  username: string | null;
  email: string;
}

interface CalculatedSplit {
  userId: string;
  userName: string;
  amountOwed: number;
  isPaid: number;
}

/**
 * Normalizes an identifier by trimming whitespace and removing any leading '@'.
 */
function cleanIdentifier(id: string): string {
  const trimmed = id.trim();
  return trimmed.startsWith("@") ? trimmed.slice(1).trim() : trimmed;
}

/**
 * Detects the native zero-marker transfer signature:
 * 2 splits where one share is 0 and the other equals the full expense amount.
 */
function isTransferSplits(
  amount: number,
  splits: Array<{ amountOwed: number }>,
): boolean {
  if (splits.length !== 2 || amount <= 0) return false;
  const zeroCount = splits.filter((s) => Math.abs(s.amountOwed) < 0.005).length;
  const fullCount = splits.filter(
    (s) => Math.abs(s.amountOwed - amount) < 0.01,
  ).length;
  return zeroCount === 1 && fullCount === 1;
}

/**
 * Resolves a list of arbitrary user identifiers (UUID, username, or email)
 * to full User database records. Returns a map keyed by the original raw identifier.
 */
async function resolveUserMap(
  db: D1Database,
  identifiers: string[],
): Promise<{
  userMap: Map<string, ResolvedUser>;
  missing: string[];
}> {
  const userMap = new Map<string, ResolvedUser>();
  const cleanedList = identifiers.map(cleanIdentifier);
  const uniqueCleaned = Array.from(new Set(cleanedList));

  if (uniqueCleaned.length === 0) {
    return { userMap, missing: [] };
  }

  const conditions: string[] = [];
  const bindings: string[] = [];

  for (const ident of uniqueCleaned) {
    conditions.push("(id = ? OR LOWER(username) = ? OR LOWER(email) = ?)");
    const lower = ident.toLowerCase();
    bindings.push(ident, lower, lower);
  }

  const query = `
    SELECT id, name, username, email
    FROM Users
    WHERE is_blocked = 0 AND (${conditions.join(" OR ")})
  `;

  const results = await db
    .prepare(query)
    .bind(...bindings)
    .all<ResolvedUser>();

  const foundUsers = results.results || [];

  const lookup = new Map<string, ResolvedUser>();
  for (const u of foundUsers) {
    lookup.set(u.id, u);
    if (u.username) lookup.set(u.username.toLowerCase(), u);
    lookup.set(u.email.toLowerCase(), u);
  }

  const missing: string[] = [];

  for (let i = 0; i < identifiers.length; i++) {
    const raw = identifiers[i];
    const cleaned = cleanIdentifier(raw).toLowerCase();
    const match = lookup.get(identifiers[i]) || lookup.get(cleaned);

    if (match) {
      userMap.set(raw, match);
    } else {
      missing.push(raw);
    }
  }

  return { userMap, missing };
}

/**
 * Validates that a group exists and that all participant user IDs belong to it.
 */
async function validateGroupMembership(
  db: D1Database,
  groupId: string,
  participantIds: string[],
): Promise<
  | { ok: true; groupName: string }
  | { ok: false; status: 400 | 404; error: string }
> {
  const group = await db
    .prepare("SELECT id, name FROM Groups WHERE id = ?")
    .bind(groupId)
    .first<{ id: string; name: string }>();

  if (!group) {
    return { ok: false, status: 404, error: `Group '${groupId}' not found.` };
  }

  const memberRows = await db
    .prepare("SELECT user_id FROM GroupMembers WHERE group_id = ?")
    .bind(groupId)
    .all<{ user_id: string }>();

  const memberSet = new Set((memberRows.results || []).map((r) => r.user_id));
  const nonMembers = Array.from(new Set(participantIds)).filter(
    (uid) => !memberSet.has(uid),
  );

  if (nonMembers.length > 0) {
    return {
      ok: false,
      status: 400,
      error: `All expense participants and the payer must be members of the selected group. Non-member ID(s): ${nonMembers.join(", ")}`,
    };
  }

  return { ok: true, groupName: group.name };
}

/**
 * Resolves tags, optionally failing if any tag does not already exist.
 */
async function resolveTagIds(
  db: D1Database,
  rawTags: string[] | undefined,
  createMissingTags: boolean,
): Promise<
  | { ok: true; tags: Array<{ id: string; name: string }> }
  | { ok: false; error: string }
> {
  if (!rawTags || rawTags.length === 0) {
    return { ok: true, tags: [] };
  }

  const uniqueNames = Array.from(
    new Set(rawTags.map((t) => t.trim()).filter((t) => t.length > 0)),
  );

  if (uniqueNames.length === 0) {
    return { ok: true, tags: [] };
  }

  const placeholders = uniqueNames.map(() => "?").join(",");
  const existingRows = await db
    .prepare(`SELECT id, name FROM Tags WHERE name IN (${placeholders})`)
    .bind(...uniqueNames)
    .all<{ id: string; name: string }>();

  const byName = new Map<string, { id: string; name: string }>();
  for (const row of existingRows.results || []) {
    byName.set(row.name, row);
  }

  const missingNames = uniqueNames.filter((n) => !byName.has(n));

  if (missingNames.length > 0 && !createMissingTags) {
    return {
      ok: false,
      error: `Unknown tag(s): ${missingNames.map((t) => `'${t}'`).join(", ")}. Pass createMissingTags: true or use GET /api/v1/tags to see existing tags.`,
    };
  }

  const resolved: Array<{ id: string; name: string }> = [];
  for (const name of uniqueNames) {
    let tag = byName.get(name);
    if (!tag) {
      const tagId = uuid();
      await db
        .prepare("INSERT OR IGNORE INTO Tags (id, name) VALUES (?, ?)")
        .bind(tagId, name)
        .run();
      tag =
        (await db
          .prepare("SELECT id, name FROM Tags WHERE name = ?")
          .bind(name)
          .first<{ id: string; name: string }>()) || { id: tagId, name };
      byName.set(name, tag);
    }
    resolved.push(tag);
  }

  return { ok: true, tags: resolved };
}

/**
 * Shared atomic insertion & optional notification helper used by
 * POST /api/v1/expenses and POST /api/v1/transfers.
 */
async function persistExternalExpense(
  c: Context<{ Bindings: Bindings; Variables: Variables }>,
  params: {
    name: string;
    amount: number;
    description?: string;
    groupId?: string;
    payerUser: ResolvedUser;
    createdByUser: ResolvedUser;
    calculatedSplits: CalculatedSplit[];
    tags: Array<{ id: string; name: string }>;
    createdAt: number;
    notify: boolean;
  },
) {
  const db = c.env.DB;
  const expenseId = uuid();
  const statements: D1PreparedStatement[] = [];

  // 1. Insert Expense
  statements.push(
    db
      .prepare(
        "INSERT INTO Expenses (id, payer_id, created_by, amount, name, description, group_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        expenseId,
        params.payerUser.id,
        params.createdByUser.id,
        params.amount,
        params.name,
        params.description || null,
        params.groupId || null,
        params.createdAt,
      ),
  );

  // 2. Insert Splits (keeping IDs so settle/approve API works immediately)
  const splitsWithIds = params.calculatedSplits.map((s) => ({
    id: uuid(),
    ...s,
  }));

  for (const s of splitsWithIds) {
    statements.push(
      db
        .prepare(
          "INSERT INTO ExpenseSplits (id, expense_id, user_id, amount_owed, is_paid) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(s.id, expenseId, s.userId, s.amountOwed, s.isPaid),
    );
  }

  // 3. Insert ExpenseTags
  for (const tag of params.tags) {
    statements.push(
      db
        .prepare(
          "INSERT INTO ExpenseTags (expense_id, tag_id) VALUES (?, ?)",
        )
        .bind(expenseId, tag.id),
    );
  }

  await db.batch(statements);

  // 4. Dispatch email notifications unless silenced (`notify: false`)
  if (params.notify) {
    const emailSplits = splitsWithIds.map((s) => ({
      userId: s.userId,
      amountOwed: s.amountOwed,
    }));

    const notifyPromise = notifyExpenseAdded(
      db,
      c.env,
      {
        name: params.name,
        amount: params.amount,
        payerId: params.payerUser.id,
        groupId: params.groupId,
      },
      emailSplits,
    ).catch((err) =>
      console.error("[EXTERNAL API] Email notification error:", err),
    );

    if (c.executionCtx?.waitUntil) {
      c.executionCtx.waitUntil(notifyPromise);
    }
  }

  const isTransfer = isTransferSplits(params.amount, splitsWithIds);

  return {
    id: expenseId,
    name: params.name,
    amount: params.amount,
    description: params.description || null,
    groupId: params.groupId || null,
    payer: {
      id: params.payerUser.id,
      name: params.payerUser.name,
      username: params.payerUser.username,
      email: params.payerUser.email,
    },
    createdBy: params.createdByUser.id,
    tags: params.tags.map((t) => t.name),
    isTransfer,
    splits: splitsWithIds.map((s) => ({
      id: s.id,
      userId: s.userId,
      userName: s.userName,
      amount: s.amountOwed,
      isPaid: s.isPaid === 1,
      settlementRequested: false,
    })),
    createdAt: params.createdAt,
  };
}

// --- Validation Schemas ---

const createdAtSchema = z
  .number()
  .int("createdAt must be an integer Unix timestamp in seconds")
  .min(946684800, "createdAt must be on or after 2000-01-01 (Unix seconds)")
  .max(4102444800, "createdAt must be in Unix seconds (not milliseconds)")
  .optional();

const exactSplitSchema = z.object({
  user: z.string().min(1, "User identifier is required"),
  amount: z.number().nonnegative("Split amount cannot be negative"),
});

const createExternalExpenseSchema = z
  .object({
    name: z.string().min(1, "Expense name is required").max(200),
    amount: z.number().positive("Amount must be positive").max(10_000_000),
    payer: z.string().min(1, "Payer identifier is required"),
    createdBy: z.string().min(1).optional(),
    groupId: z.string().min(1).optional(),
    description: z.string().max(500).optional(),
    tags: z.array(z.string().min(1).max(50)).optional(),
    createMissingTags: z.boolean().optional().default(true),
    splitType: z
      .enum(["equal", "exact", "transfer"])
      .optional()
      .default("equal"),
    participants: z.array(z.string().min(1)).optional(),
    splits: z.array(exactSplitSchema).optional(),
    recipient: z.string().min(1).optional(),
    createdAt: createdAtSchema,
    notify: z.boolean().optional().default(true),
  })
  .refine(
    (data) => {
      if (data.splitType === "equal") {
        return Array.isArray(data.participants) && data.participants.length > 0;
      }
      if (data.splitType === "exact") {
        return Array.isArray(data.splits) && data.splits.length > 0;
      }
      if (data.splitType === "transfer") {
        return typeof data.recipient === "string" && data.recipient.trim().length > 0;
      }
      return false;
    },
    {
      message:
        "For splitType 'equal', provide 'participants'. For 'exact', provide 'splits'. For 'transfer', provide 'recipient'.",
    },
  );

const createTransferSchema = z.object({
  from: z.string().min(1, "Sender ('from') identifier is required"),
  to: z.string().min(1, "Recipient ('to') identifier is required"),
  amount: z.number().positive("Amount must be positive").max(10_000_000),
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(500).optional(),
  groupId: z.string().min(1).optional(),
  tags: z.array(z.string().min(1).max(50)).optional(),
  createMissingTags: z.boolean().optional().default(true),
  createdBy: z.string().min(1).optional(),
  createdAt: createdAtSchema,
  notify: z.boolean().optional().default(true),
});

const assignGroupExternalSchema = z.object({
  groupId: z.string().min(1, "Group ID is required"),
  actor: z.string().min(1).optional(),
  notify: z.boolean().optional().default(true),
});

const settleRequestSchema = z.object({
  user: z.string().min(1, "User identifier is required"),
});

const settleApproveSchema = z
  .object({
    approver: z.string().min(1).optional(),
  })
  .optional();

// --- 1. GET /api/v1/users ---
externalRoutes.get("/users", async (c) => {
  const db = c.env.DB;
  const q = c.req.query("q")?.trim();
  const limitParam = parseInt(c.req.query("limit") || "50", 10);
  const limit = Math.min(Math.max(isNaN(limitParam) ? 50 : limitParam, 1), 100);

  let query = "SELECT id, name, username, email FROM Users WHERE is_blocked = 0";
  const bindings: unknown[] = [];

  if (q && q.length > 0) {
    const cleanQ = cleanIdentifier(q);
    query += " AND (name LIKE ? OR username LIKE ? OR email LIKE ?)";
    const wildcard = `%${cleanQ}%`;
    bindings.push(wildcard, wildcard, wildcard);
  }

  query += " ORDER BY name ASC LIMIT ?";
  bindings.push(limit);

  const result = await db.prepare(query).bind(...bindings).all();

  return c.json({ users: result.results });
});

// --- 2. GET /api/v1/tags ---
externalRoutes.get("/tags", async (c) => {
  const db = c.env.DB;
  const result = await db
    .prepare("SELECT id, name FROM Tags ORDER BY name ASC")
    .all<{ id: string; name: string }>();

  return c.json({ tags: result.results || [] });
});

// --- 3. GET /api/v1/groups ---
externalRoutes.get("/groups", async (c) => {
  const db = c.env.DB;

  const groupsResult = await db
    .prepare(
      "SELECT id, name, description, created_at FROM Groups ORDER BY created_at DESC",
    )
    .all<{
      id: string;
      name: string;
      description: string | null;
      created_at: number;
    }>();

  const groups = groupsResult.results || [];
  if (groups.length === 0) {
    return c.json({ groups: [] });
  }

  const membersResult = await db
    .prepare(
      `SELECT gm.group_id, u.id, u.name, u.username, u.email
       FROM GroupMembers gm
       JOIN Users u ON gm.user_id = u.id
       WHERE u.is_blocked = 0
       ORDER BY u.name ASC`,
    )
    .all<{
      group_id: string;
      id: string;
      name: string;
      username: string | null;
      email: string;
    }>();

  const membersByGroup: Record<
    string,
    Array<{ id: string; name: string; username: string | null; email: string }>
  > = {};

  for (const m of membersResult.results || []) {
    if (!membersByGroup[m.group_id]) membersByGroup[m.group_id] = [];
    membersByGroup[m.group_id].push({
      id: m.id,
      name: m.name,
      username: m.username,
      email: m.email,
    });
  }

  const payload = groups.map((g) => ({
    id: g.id,
    name: g.name,
    description: g.description,
    createdAt: g.created_at,
    members: membersByGroup[g.id] || [],
  }));

  return c.json({ groups: payload });
});

// --- 4. GET /api/v1/groups/:id/balances ---
externalRoutes.get("/groups/:id/balances", async (c) => {
  const groupId = c.req.param("id");
  const db = c.env.DB;

  const group = await db
    .prepare("SELECT id, name FROM Groups WHERE id = ?")
    .bind(groupId)
    .first<{ id: string; name: string }>();

  if (!group) {
    return c.json({ error: `Group '${groupId}' not found.` }, 404);
  }

  const [membersRes, expenseStatsRes, splitRowsRes] = await Promise.all([
    db
      .prepare(
        `SELECT u.id, u.name, u.username, u.email
         FROM GroupMembers gm
         JOIN Users u ON gm.user_id = u.id
         WHERE gm.group_id = ? AND u.is_blocked = 0
         ORDER BY u.name ASC`,
      )
      .bind(groupId)
      .all<ResolvedUser>(),
    db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total
         FROM Expenses
         WHERE group_id = ?`,
      )
      .bind(groupId)
      .first<{ count: number; total: number }>(),
    db
      .prepare(
        `SELECT e.payer_id, s.user_id, s.amount_owed, s.is_paid
         FROM ExpenseSplits s
         JOIN Expenses e ON s.expense_id = e.id
         WHERE e.group_id = ?`,
      )
      .bind(groupId)
      .all<{
        payer_id: string;
        user_id: string;
        amount_owed: number;
        is_paid: number;
      }>(),
  ]);

  const ledger = new Map<
    string,
    {
      userId: string;
      name: string;
      username: string | null;
      email: string;
      paid: number;
      owed: number;
      unpaidLent: number;
      unpaidBorrowed: number;
    }
  >();

  for (const m of membersRes.results || []) {
    ledger.set(m.id, {
      userId: m.id,
      name: m.name,
      username: m.username,
      email: m.email,
      paid: 0,
      owed: 0,
      unpaidLent: 0,
      unpaidBorrowed: 0,
    });
  }

  for (const r of splitRowsRes.results || []) {
    const amt = Number(r.amount_owed) || 0;
    const payerEntry = ledger.get(r.payer_id);
    const userEntry = ledger.get(r.user_id);
    if (payerEntry) payerEntry.paid += amt;
    if (userEntry) userEntry.owed += amt;

    if (Number(r.is_paid) === 0 && r.payer_id !== r.user_id) {
      if (payerEntry) payerEntry.unpaidLent += amt;
      if (userEntry) userEntry.unpaidBorrowed += amt;
    }
  }

  const members = Array.from(ledger.values()).map((m) => ({
    userId: m.userId,
    name: m.name,
    username: m.username,
    email: m.email,
    paid: round2(m.paid),
    owed: round2(m.owed),
    net: round2(m.paid - m.owed),
    unpaidNet: round2(m.unpaidLent - m.unpaidBorrowed),
  }));

  return c.json({
    groupId: group.id,
    groupName: group.name,
    totalExpenses: Number(expenseStatsRes?.count) || 0,
    totalAmount: round2(Number(expenseStatsRes?.total) || 0),
    members,
  });
});

// --- 5. POST /api/v1/expenses ---
externalRoutes.post(
  "/expenses",
  zValidator("json", createExternalExpenseSchema),
  async (c) => {
    const body = c.req.valid("json");
    const db = c.env.DB;

    // 1. Collect all identifiers to resolve
    const allIdentifiers: string[] = [body.payer];
    if (body.createdBy) allIdentifiers.push(body.createdBy);
    if (body.splitType === "equal" && body.participants) {
      allIdentifiers.push(...body.participants);
    } else if (body.splitType === "exact" && body.splits) {
      allIdentifiers.push(...body.splits.map((s) => s.user));
    } else if (body.splitType === "transfer" && body.recipient) {
      allIdentifiers.push(body.recipient);
    }

    const { userMap, missing } = await resolveUserMap(db, allIdentifiers);
    if (missing.length > 0) {
      return c.json(
        {
          error: `Could not resolve user identifier(s): ${missing.map((m) => `'${m}'`).join(", ")}`,
        },
        404,
      );
    }

    const payerUser = userMap.get(body.payer)!;
    const createdByUser = body.createdBy
      ? userMap.get(body.createdBy)!
      : payerUser;

    // 2. Compute splits
    const calculatedSplits: CalculatedSplit[] = [];

    if (body.splitType === "transfer") {
      const recipientUser = userMap.get(body.recipient!)!;
      if (recipientUser.id === payerUser.id) {
        return c.json(
          { error: "Transfer sender and recipient must be different users." },
          400,
        );
      }

      calculatedSplits.push(
        {
          userId: payerUser.id,
          userName: payerUser.name,
          amountOwed: 0,
          isPaid: 1,
        },
        {
          userId: recipientUser.id,
          userName: recipientUser.name,
          amountOwed: body.amount,
          isPaid: 0,
        },
      );
    } else if (body.splitType === "equal") {
      const participantUsers: ResolvedUser[] = [];
      const seenIds = new Set<string>();

      for (const pIdent of body.participants || []) {
        const u = userMap.get(pIdent)!;
        if (!seenIds.has(u.id)) {
          seenIds.add(u.id);
          participantUsers.push(u);
        }
      }

      const n = participantUsers.length;
      if (n === 0) {
        return c.json(
          { error: "At least one valid participant is required for equal split." },
          400,
        );
      }

      const baseShare = Math.floor((body.amount / n) * 100) / 100;
      let remainder = Math.round((body.amount - baseShare * n) * 100) / 100;

      for (let i = 0; i < n; i++) {
        const u = participantUsers[i];
        let share = baseShare;
        if (remainder > 0.001) {
          share = Math.round((share + 0.01) * 100) / 100;
          remainder = Math.round((remainder - 0.01) * 100) / 100;
        }
        calculatedSplits.push({
          userId: u.id,
          userName: u.name,
          amountOwed: share,
          isPaid: u.id === payerUser.id || share === 0 ? 1 : 0,
        });
      }
    } else {
      // Exact split mode — reject duplicate resolved participants
      const seenExactIds = new Set<string>();
      let splitSum = 0;

      for (const split of body.splits || []) {
        const u = userMap.get(split.user)!;
        if (seenExactIds.has(u.id)) {
          return c.json(
            {
              error: `Duplicate user in splits: '${u.name}' (${u.id}).`,
            },
            400,
          );
        }
        seenExactIds.add(u.id);
        splitSum += split.amount;
        calculatedSplits.push({
          userId: u.id,
          userName: u.name,
          amountOwed: split.amount,
          isPaid: u.id === payerUser.id || split.amount === 0 ? 1 : 0,
        });
      }

      if (Math.abs(splitSum - body.amount) > 0.01) {
        return c.json(
          {
            error: `Split sum (${splitSum.toFixed(2)}) must equal the total expense amount (${body.amount.toFixed(2)}).`,
          },
          400,
        );
      }
    }

    // 3. Validate group existence & membership (payer + all split participants)
    if (body.groupId) {
      const groupCheck = await validateGroupMembership(db, body.groupId, [
        payerUser.id,
        ...calculatedSplits.map((s) => s.userId),
      ]);
      if (!groupCheck.ok) {
        return c.json({ error: groupCheck.error }, groupCheck.status);
      }
    }

    // 4. Resolve tags (before inserting anything)
    const tagResult = await resolveTagIds(
      db,
      body.tags,
      body.createMissingTags,
    );
    if (!tagResult.ok) {
      return c.json({ error: tagResult.error }, 400);
    }

    const createdAt = body.createdAt ?? Math.floor(Date.now() / 1000);
    const expense = await persistExternalExpense(c, {
      name: body.name,
      amount: body.amount,
      description: body.description,
      groupId: body.groupId,
      payerUser,
      createdByUser,
      calculatedSplits,
      tags: tagResult.tags,
      createdAt,
      notify: body.notify,
    });

    return c.json(
      {
        message: "Expense created successfully",
        expense,
      },
      201,
    );
  },
);

// --- 6. POST /api/v1/transfers ---
externalRoutes.post(
  "/transfers",
  zValidator("json", createTransferSchema),
  async (c) => {
    const body = c.req.valid("json");
    const db = c.env.DB;

    const identifiers = [body.from, body.to];
    if (body.createdBy) identifiers.push(body.createdBy);

    const { userMap, missing } = await resolveUserMap(db, identifiers);
    if (missing.length > 0) {
      return c.json(
        {
          error: `Could not resolve user identifier(s): ${missing.map((m) => `'${m}'`).join(", ")}`,
        },
        404,
      );
    }

    const fromUser = userMap.get(body.from)!;
    const toUser = userMap.get(body.to)!;
    const createdByUser = body.createdBy
      ? userMap.get(body.createdBy)!
      : fromUser;

    if (fromUser.id === toUser.id) {
      return c.json(
        { error: "Transfer sender ('from') and recipient ('to') must be different users." },
        400,
      );
    }

    if (body.groupId) {
      const groupCheck = await validateGroupMembership(db, body.groupId, [
        fromUser.id,
        toUser.id,
      ]);
      if (!groupCheck.ok) {
        return c.json({ error: groupCheck.error }, groupCheck.status);
      }
    }

    const tagResult = await resolveTagIds(
      db,
      body.tags,
      body.createMissingTags,
    );
    if (!tagResult.ok) {
      return c.json({ error: tagResult.error }, 400);
    }

    const roundedAmount = round2(body.amount);
    const createdAt = body.createdAt ?? Math.floor(Date.now() / 1000);
    const expense = await persistExternalExpense(c, {
      name: body.name?.trim() || `Transfer to ${toUser.name}`,
      amount: roundedAmount,
      description: body.description,
      groupId: body.groupId,
      payerUser: fromUser,
      createdByUser,
      calculatedSplits: [
        {
          userId: fromUser.id,
          userName: fromUser.name,
          amountOwed: 0,
          isPaid: 1,
        },
        {
          userId: toUser.id,
          userName: toUser.name,
          amountOwed: roundedAmount,
          isPaid: 0,
        },
      ],
      tags: tagResult.tags,
      createdAt,
      notify: body.notify,
    });

    return c.json(
      {
        message: "Transfer recorded successfully",
        expense,
      },
      201,
    );
  },
);

// --- 7. GET /api/v1/expenses ---
externalRoutes.get("/expenses", async (c) => {
  const db = c.env.DB;
  const groupId = c.req.query("groupId");
  const payerQuery = c.req.query("payer")?.trim();
  const limitParam = parseInt(c.req.query("limit") || "20", 10);
  const limit = Math.min(Math.max(isNaN(limitParam) ? 20 : limitParam, 1), 100);

  let query = `
    SELECT
      e.id,
      e.payer_id as payerId,
      p.name as payerName,
      p.username as payerUsername,
      e.created_by as createdBy,
      e.amount,
      e.name,
      e.description,
      e.group_id as groupId,
      g.name as groupName,
      e.created_at as createdAt,
      (SELECT COUNT(*) FROM ExpenseSplits s WHERE s.expense_id = e.id) as splitsCount
    FROM Expenses e
    JOIN Users p ON e.payer_id = p.id
    LEFT JOIN Groups g ON e.group_id = g.id
    WHERE 1=1
  `;

  const bindings: unknown[] = [];

  if (groupId) {
    query += " AND e.group_id = ?";
    bindings.push(groupId);
  }

  if (payerQuery) {
    const clean = cleanIdentifier(payerQuery);
    query +=
      " AND (e.payer_id = ? OR LOWER(p.username) = ? OR LOWER(p.email) = ?)";
    const lower = clean.toLowerCase();
    bindings.push(clean, lower, lower);
  }

  query += " ORDER BY e.created_at DESC LIMIT ?";
  bindings.push(limit);

  const result = await db
    .prepare(query)
    .bind(...bindings)
    .all<Record<string, unknown>>();
  const rows = result.results || [];
  const expenseIds = rows.map((r) => r.id as string);

  const [splitsByExpense, tagsByExpense] = await Promise.all([
    fetchSplitsByExpense(db, expenseIds),
    fetchTagNamesByExpense(db, expenseIds),
  ]);

  const expenses = rows.map((r) => {
    const id = r.id as string;
    const amount = Number(r.amount) || 0;
    const rawSplits = splitsByExpense[id] || [];
    const splits = rawSplits.map((s) => ({
      id: s.id,
      userId: s.user_id,
      userName: s.user_name,
      amount: s.amount_owed,
      isPaid: s.is_paid === 1,
      settlementRequested: s.settlement_requested === 1,
    }));

    return {
      ...r,
      amount,
      createdBy: (r.createdBy as string) || (r.payerId as string),
      tags: tagsByExpense[id] || [],
      isTransfer: isTransferSplits(
        amount,
        splits.map((s) => ({ amountOwed: s.amount })),
      ),
      splits,
    };
  });

  return c.json({ expenses });
});

// --- 8. GET /api/v1/expenses/:id ---
externalRoutes.get("/expenses/:id", async (c) => {
  const expenseId = c.req.param("id");
  const db = c.env.DB;

  const row = await db
    .prepare(
      `SELECT
         e.id, e.name, e.amount, e.description, e.group_id, e.created_at, e.created_by,
         p.id AS payer_id, p.name AS payer_name, p.username AS payer_username, p.email AS payer_email,
         g.name AS group_name
       FROM Expenses e
       JOIN Users p ON e.payer_id = p.id
       LEFT JOIN Groups g ON e.group_id = g.id
       WHERE e.id = ?`,
    )
    .bind(expenseId)
    .first<{
      id: string;
      name: string;
      amount: number;
      description: string | null;
      group_id: string | null;
      created_at: number;
      created_by: string | null;
      payer_id: string;
      payer_name: string;
      payer_username: string | null;
      payer_email: string;
      group_name: string | null;
    }>();

  if (!row) {
    return c.json({ error: "Expense not found." }, 404);
  }

  const [splitsByExpense, tagsByExpense] = await Promise.all([
    fetchSplitsByExpense(db, [expenseId]),
    fetchTagNamesByExpense(db, [expenseId]),
  ]);

  const rawSplits = splitsByExpense[expenseId] || [];
  const splits = rawSplits.map((s) => ({
    id: s.id,
    userId: s.user_id,
    userName: s.user_name,
    amount: s.amount_owed,
    isPaid: s.is_paid === 1,
    settlementRequested: s.settlement_requested === 1,
  }));
  const amount = Number(row.amount) || 0;

  return c.json({
    expense: {
      id: row.id,
      name: row.name,
      amount,
      description: row.description,
      groupId: row.group_id,
      groupName: row.group_name,
      payer: {
        id: row.payer_id,
        name: row.payer_name,
        username: row.payer_username,
        email: row.payer_email,
      },
      createdBy: row.created_by || row.payer_id,
      tags: tagsByExpense[expenseId] || [],
      isTransfer: isTransferSplits(
        amount,
        splits.map((s) => ({ amountOwed: s.amount })),
      ),
      splits,
      createdAt: Number(row.created_at) || 0,
    },
  });
});

// --- 9. PATCH /api/v1/expenses/:id/group ---
externalRoutes.patch(
  "/expenses/:id/group",
  zValidator("json", assignGroupExternalSchema),
  async (c) => {
    const expenseId = c.req.param("id");
    const { groupId, actor, notify } = c.req.valid("json");
    const db = c.env.DB;

    const expense = await db
      .prepare(
        "SELECT id, payer_id, created_by, group_id, name, amount FROM Expenses WHERE id = ?",
      )
      .bind(expenseId)
      .first<{
        id: string;
        payer_id: string;
        created_by: string | null;
        group_id: string | null;
        name: string;
        amount: number;
      }>();

    if (!expense) {
      return c.json({ error: "Expense not found." }, 404);
    }

    if (expense.group_id !== null) {
      return c.json(
        {
          error:
            "Expense is already assigned to a group and cannot be reassigned.",
        },
        400,
      );
    }

    const splitRows = await db
      .prepare("SELECT user_id FROM ExpenseSplits WHERE expense_id = ?")
      .bind(expenseId)
      .all<{ user_id: string }>();

    const participantIds = Array.from(
      new Set([
        expense.payer_id,
        ...(splitRows.results || []).map((r) => r.user_id),
      ]),
    );

    const groupCheck = await validateGroupMembership(
      db,
      groupId,
      participantIds,
    );
    if (!groupCheck.ok) {
      return c.json({ error: groupCheck.error }, groupCheck.status);
    }

    let actorUserId = expense.created_by || expense.payer_id;
    if (actor) {
      const { userMap, missing } = await resolveUserMap(db, [actor]);
      if (missing.length > 0) {
        return c.json(
          { error: `Could not resolve actor identifier '${actor}'.` },
          404,
        );
      }
      actorUserId = userMap.get(actor)!.id;
    }

    await db
      .prepare("UPDATE Expenses SET group_id = ? WHERE id = ?")
      .bind(groupId, expenseId)
      .run();

    if (notify) {
      const notifyTask = notifyExpenseAssignedToGroup(db, c.env, {
        expenseName: expense.name,
        amount: expense.amount,
        groupName: groupCheck.groupName,
        actorUserId,
        participantUserIds: participantIds,
      }).catch((err) =>
        console.error("[EXTERNAL API] Group assign email error:", err),
      );

      if (c.executionCtx?.waitUntil) {
        c.executionCtx.waitUntil(notifyTask);
      }
    }

    return c.json({
      message: "Expense assigned to group",
      expenseId,
      groupId,
      groupName: groupCheck.groupName,
    });
  },
);

// --- 10. PATCH /api/v1/expenses/:id/settle ---
externalRoutes.patch(
  "/expenses/:id/settle",
  zValidator("json", settleRequestSchema),
  async (c) => {
    const expenseId = c.req.param("id");
    const { user } = c.req.valid("json");
    const db = c.env.DB;

    const { userMap, missing } = await resolveUserMap(db, [user]);
    if (missing.length > 0) {
      return c.json(
        { error: `Could not resolve user identifier '${user}'.` },
        404,
      );
    }
    const targetUser = userMap.get(user)!;

    const split = await db
      .prepare(
        "SELECT id, is_paid, settlement_requested FROM ExpenseSplits WHERE expense_id = ? AND user_id = ?",
      )
      .bind(expenseId, targetUser.id)
      .first<{
        id: string;
        is_paid: number;
        settlement_requested: number;
      }>();

    if (!split) {
      return c.json(
        { error: "Specified user is not part of this expense." },
        404,
      );
    }

    if (split.is_paid) {
      return c.json({ error: "Already settled." }, 400);
    }

    if (split.settlement_requested) {
      return c.json(
        { error: "Settlement already requested — awaiting payer approval." },
        400,
      );
    }

    await db
      .prepare(
        "UPDATE ExpenseSplits SET settlement_requested = 1 WHERE id = ?",
      )
      .bind(split.id)
      .run();

    return c.json({
      message: "Settlement requested — awaiting payer approval",
      expenseId,
      splitId: split.id,
      userId: targetUser.id,
    });
  },
);

// --- 11. PATCH /api/v1/expenses/:id/settle/:splitId/approve ---
externalRoutes.patch("/expenses/:id/settle/:splitId/approve", async (c) => {
  const expenseId = c.req.param("id");
  const splitId = c.req.param("splitId");
  const force = c.req.query("force") === "true";
  const db = c.env.DB;

  let approver: string | undefined;
  const contentType = c.req.header("Content-Type") || "";
  if (contentType.includes("application/json")) {
    try {
      const rawBody = await c.req.json();
      const parsed = settleApproveSchema.safeParse(rawBody);
      if (parsed.success) approver = parsed.data?.approver;
    } catch {
      // Allow empty JSON body
    }
  }

  const expense = await db
    .prepare("SELECT id, payer_id FROM Expenses WHERE id = ?")
    .bind(expenseId)
    .first<{ id: string; payer_id: string }>();

  if (!expense) {
    return c.json({ error: "Expense not found." }, 404);
  }

  if (approver) {
    const { userMap, missing } = await resolveUserMap(db, [approver]);
    if (missing.length > 0) {
      return c.json(
        { error: `Could not resolve approver identifier '${approver}'.` },
        404,
      );
    }
    if (userMap.get(approver)!.id !== expense.payer_id) {
      return c.json({ error: "Only the payer can approve settlements." }, 403);
    }
  }

  const split = await db
    .prepare(
      "SELECT id, user_id, is_paid, settlement_requested FROM ExpenseSplits WHERE id = ? AND expense_id = ?",
    )
    .bind(splitId, expenseId)
    .first<{
      id: string;
      user_id: string;
      is_paid: number;
      settlement_requested: number;
    }>();

  if (!split) {
    return c.json({ error: "Split not found." }, 404);
  }

  if (split.is_paid) {
    return c.json({ error: "Already settled." }, 400);
  }

  if (!split.settlement_requested && !force) {
    return c.json(
      {
        error:
          "No settlement request to approve. Pass ?force=true to settle directly.",
      },
      400,
    );
  }

  await db
    .prepare(
      "UPDATE ExpenseSplits SET is_paid = 1, settlement_requested = 0 WHERE id = ?",
    )
    .bind(splitId)
    .run();

  return c.json({
    message: "Settlement approved",
    expenseId,
    splitId,
    userId: split.user_id,
  });
});

// --- 12. DELETE /api/v1/expenses/:id ---
externalRoutes.delete("/expenses/:id", async (c) => {
  const expenseId = c.req.param("id");
  const force = c.req.query("force") === "true";
  const db = c.env.DB;

  const expense = await db
    .prepare("SELECT id, payer_id, name, amount FROM Expenses WHERE id = ?")
    .bind(expenseId)
    .first<{ id: string; payer_id: string; name: string; amount: number }>();

  if (!expense) {
    return c.json({ error: "Expense not found." }, 404);
  }

  const settledSplits = await db
    .prepare(
      `SELECT COUNT(*) as count
       FROM ExpenseSplits
       WHERE expense_id = ? AND user_id != ? AND is_paid = 1`,
    )
    .bind(expenseId, expense.payer_id)
    .first<{ count: number }>();

  if ((settledSplits?.count ?? 0) > 0 && !force) {
    return c.json(
      {
        error:
          "Cannot delete expense: one or more participants have already settled their share. Supply query parameter ?force=true to override.",
      },
      400,
    );
  }

  await db.batch([
    db.prepare("DELETE FROM ExpenseTags WHERE expense_id = ?").bind(expenseId),
    db.prepare("DELETE FROM ExpenseSplits WHERE expense_id = ?").bind(expenseId),
    db.prepare("DELETE FROM Expenses WHERE id = ?").bind(expenseId),
  ]);

  return c.json({
    message: "Expense deleted successfully",
    expenseId,
  });
});
