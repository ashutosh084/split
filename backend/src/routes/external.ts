import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import type { Bindings, Variables } from "../types";
import { apiKeyAuth } from "../middleware/apiKeyAuth";
import { uuid } from "../utils/helpers";
import { notifyExpenseAdded } from "../utils/email-notifications";

export const externalRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();

// All third-party endpoints under this router require API key authentication
externalRoutes.use("*", apiKeyAuth);

// --- User Resolution Helper ---

interface ResolvedUser {
  id: string;
  name: string;
  username: string | null;
  email: string;
}

/**
 * Normalizes an identifier by trimming whitespace and removing any leading '@'.
 */
function cleanIdentifier(id: string): string {
  const trimmed = id.trim();
  return trimmed.startsWith("@") ? trimmed.slice(1).trim() : trimmed;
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

  // Build parameterized OR conditions for UUID, username, or email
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

  // Index found users by id, lowercase username, and lowercase email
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

// --- Validation Schemas ---

const exactSplitSchema = z.object({
  user: z.string().min(1, "User identifier is required"),
  amount: z.number().positive("Split amount must be positive"),
});

const createExternalExpenseSchema = z
  .object({
    name: z.string().min(1, "Expense name is required").max(200),
    amount: z.number().positive("Amount must be positive").max(10_000_000),
    payer: z.string().min(1, "Payer identifier is required"),
    groupId: z.string().optional(),
    description: z.string().max(500).optional(),
    tags: z.array(z.string().min(1).max(50)).optional(),
    splitType: z.enum(["equal", "exact"]).optional().default("equal"),
    participants: z.array(z.string().min(1)).optional(),
    splits: z.array(exactSplitSchema).optional(),
  })
  .refine(
    (data) => {
      if (data.splitType === "equal") {
        return Array.isArray(data.participants) && data.participants.length > 0;
      }
      if (data.splitType === "exact") {
        return Array.isArray(data.splits) && data.splits.length > 0;
      }
      return false;
    },
    {
      message:
        "For splitType 'equal', provide a non-empty 'participants' array. For splitType 'exact', provide a non-empty 'splits' array with explicit amounts.",
    },
  );

// --- 1. GET /api/v1/users ---
/**
 * Lists or searches active users in the system.
 */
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

// --- 2. GET /api/v1/groups ---
/**
 * Lists all groups and their members.
 */
externalRoutes.get("/groups", async (c) => {
  const db = c.env.DB;

  // 1. Fetch groups
  const groupsResult = await db
    .prepare("SELECT id, name, description, created_at FROM Groups ORDER BY created_at DESC")
    .all<{ id: string; name: string; description: string | null; created_at: number }>();

  const groups = groupsResult.results || [];

  if (groups.length === 0) {
    return c.json({ groups: [] });
  }

  // 2. Fetch all group members with user details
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

  const membersByGroup: Record<string, Array<{ id: string; name: string; username: string | null; email: string }>> = {};

  for (const m of membersResult.results || []) {
    if (!membersByGroup[m.group_id]) {
      membersByGroup[m.group_id] = [];
    }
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

// --- 3. POST /api/v1/expenses ---
/**
 * Creates an expense with automatic debt distribution.
 * Supports identifier resolution (UUID, username, email) and equal/exact split modes.
 */
externalRoutes.post("/expenses", zValidator("json", createExternalExpenseSchema), async (c) => {
  const body = c.req.valid("json");
  const db = c.env.DB;

  // 1. Collect all identifiers to resolve (payer + split participants)
  const allIdentifiers: string[] = [body.payer];
  if (body.splitType === "equal" && body.participants) {
    allIdentifiers.push(...body.participants);
  } else if (body.splitType === "exact" && body.splits) {
    allIdentifiers.push(...body.splits.map((s) => s.user));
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

  // 2. Validate group if specified
  if (body.groupId) {
    const group = await db
      .prepare("SELECT id FROM Groups WHERE id = ?")
      .bind(body.groupId)
      .first();

    if (!group) {
      return c.json({ error: `Group '${body.groupId}' not found.` }, 404);
    }
  }

  // 3. Compute splits
  interface CalculatedSplit {
    userId: string;
    userName: string;
    amountOwed: number;
    isPaid: number;
  }

  const calculatedSplits: CalculatedSplit[] = [];

  if (body.splitType === "equal") {
    // Unique list of participant users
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
      return c.json({ error: "At least one valid participant is required for equal split." }, 400);
    }

    // Cent/paisa rounding distribution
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
        isPaid: u.id === payerUser.id ? 1 : 0,
      });
    }
  } else {
    // Exact split mode
    let splitSum = 0;
    for (const split of body.splits || []) {
      const u = userMap.get(split.user)!;
      splitSum += split.amount;
      calculatedSplits.push({
        userId: u.id,
        userName: u.name,
        amountOwed: split.amount,
        isPaid: u.id === payerUser.id ? 1 : 0,
      });
    }

    // Verify split sum matches amount
    if (Math.abs(splitSum - body.amount) > 0.01) {
      return c.json(
        {
          error: `Split sum (${splitSum.toFixed(2)}) must exactly equal the total expense amount (${body.amount.toFixed(2)}).`,
        },
        400,
      );
    }
  }

  // 4. Batch database insertion
  const expenseId = uuid();
  const now = Math.floor(Date.now() / 1000);
  const statements: D1PreparedStatement[] = [];

  // 4.1 Insert Expense
  statements.push(
    db
      .prepare(
        "INSERT INTO Expenses (id, payer_id, created_by, amount, name, description, group_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(
        expenseId,
        payerUser.id,
        payerUser.id,
        body.amount,
        body.name,
        body.description || null,
        body.groupId || null,
        now,
      ),
  );

  // 4.2 Insert Splits
  for (const s of calculatedSplits) {
    statements.push(
      db
        .prepare(
          "INSERT INTO ExpenseSplits (id, expense_id, user_id, amount_owed, is_paid) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(uuid(), expenseId, s.userId, s.amountOwed, s.isPaid),
    );
  }

  // 4.3 Insert Tags if provided
  if (body.tags && body.tags.length > 0) {
    for (const tagName of body.tags) {
      let tag = await db
        .prepare("SELECT id FROM Tags WHERE name = ?")
        .bind(tagName)
        .first<{ id: string }>();

      if (!tag) {
        const tagId = uuid();
        await db.prepare("INSERT INTO Tags (id, name) VALUES (?, ?)").bind(tagId, tagName).run();
        tag = { id: tagId };
      }

      statements.push(
        db
          .prepare("INSERT INTO ExpenseTags (expense_id, tag_id) VALUES (?, ?)")
          .bind(expenseId, tag.id),
      );
    }
  }

  // Execute transaction atomically
  await db.batch(statements);

  // 5. Send notifications asynchronously
  const emailSplits = calculatedSplits.map((s) => ({
    userId: s.userId,
    amountOwed: s.amountOwed,
  }));

  const notifyPromise = notifyExpenseAdded(
    db,
    c.env,
    {
      name: body.name,
      amount: body.amount,
      payerId: payerUser.id,
      groupId: body.groupId,
    },
    emailSplits,
  ).catch((err) => console.error("[EXTERNAL API] Email notification error:", err));

  if (c.executionCtx?.waitUntil) {
    c.executionCtx.waitUntil(notifyPromise);
  }

  return c.json(
    {
      message: "Expense created successfully",
      expense: {
        id: expenseId,
        name: body.name,
        amount: body.amount,
        description: body.description || null,
        groupId: body.groupId || null,
        payer: {
          id: payerUser.id,
          name: payerUser.name,
          username: payerUser.username,
          email: payerUser.email,
        },
        splits: calculatedSplits.map((s) => ({
          userId: s.userId,
          userName: s.userName,
          amount: s.amountOwed,
          isPaid: s.isPaid === 1,
        })),
        createdAt: now,
      },
    },
    201,
  );
});

// --- 4. GET /api/v1/expenses ---
/**
 * Lists recent expenses with optional filtering by group or payer.
 */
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
    query += " AND (e.payer_id = ? OR LOWER(p.username) = ? OR LOWER(p.email) = ?)";
    const lower = clean.toLowerCase();
    bindings.push(clean, lower, lower);
  }

  query += " ORDER BY e.created_at DESC LIMIT ?";
  bindings.push(limit);

  const result = await db.prepare(query).bind(...bindings).all();

  return c.json({ expenses: result.results });
});

// --- 5. DELETE /api/v1/expenses/:id ---
/**
 * Permanently deletes an expense and reverts its splits.
 * Rejects if any debtor has already settled their split, unless ?force=true is passed.
 */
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

  // Check if any non-payer split is already settled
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

  // Atomic batch deletion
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
