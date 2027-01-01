import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import type { Bindings, Variables } from "../types";
import { authRequired } from "../middleware/auth";
import { uuid, now } from "../utils/helpers";
import { notifyGroupMembersAdded } from "../utils/email-notifications";
import {
  aggregateNetCounterparts,
  chunkArray,
  fetchSplitsByExpense,
  fetchTagNamesByExpense,
  fetchTagObjectsByExpense,
  formatConstituentExpenses,
  parseCursor,
  round2,
  type NetSplitRow,
} from "../utils/balances";

// --- Schemas ---

const createGroupSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(500).optional(),
  memberIds: z.array(z.string().min(1)).optional(),
});

const addMembersSchema = z.object({
  userIds: z.array(z.string().min(1, "User ID is required")).min(1),
});

export const groupRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();

// All group routes require authentication
groupRoutes.use("*", authRequired);

/**
 * POST /api/groups
 * Creates a new group and automatically adds the creator and any selected members.
 */
groupRoutes.post("/", zValidator("json", createGroupSchema), async (c) => {
  const { name, description, memberIds = [] } = c.req.valid("json");
  const currentUser = c.get("user");
  const db = c.env.DB;

  const groupId = uuid();
  const ts = now();

  // Deduplicate and filter out the creator
  const additionalMemberIds = Array.from(new Set(memberIds)).filter(
    (id) => id !== currentUser.userId,
  );

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        "INSERT INTO Groups (id, name, description, created_by, created_at) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(groupId, name, description || null, currentUser.userId, ts),
    db
      .prepare("INSERT INTO GroupMembers (group_id, user_id) VALUES (?, ?)")
      .bind(groupId, currentUser.userId),
  ];

  for (const memberId of additionalMemberIds) {
    statements.push(
      db
        .prepare(
          "INSERT OR IGNORE INTO GroupMembers (group_id, user_id) VALUES (?, ?)",
        )
        .bind(groupId, memberId),
    );
  }

  await db.batch(statements);

  if (additionalMemberIds.length > 0) {
    c.executionCtx?.waitUntil
      ? c.executionCtx.waitUntil(
          notifyGroupMembersAdded(db, c.env, {
            groupId,
            groupName: name,
            addedByUserId: currentUser.userId,
            memberUserIds: additionalMemberIds,
          }),
        )
      : notifyGroupMembersAdded(db, c.env, {
          groupId,
          groupName: name,
          addedByUserId: currentUser.userId,
          memberUserIds: additionalMemberIds,
        }).catch((err) =>
          console.error("[EMAIL] Group create notify error:", err),
        );
  }

  return c.json(
    {
      message: "Group created",
      group: {
        id: groupId,
        name,
        description: description || null,
        created_by: currentUser.userId,
        created_at: ts,
        memberCount: 1 + additionalMemberIds.length,
      },
    },
    201,
  );
});

/**
 * GET /api/groups
 * Lists groups the current user belongs to using keyset cursor pagination.
 * Intentionally omits lent/borrowed balance math — fetch deferred via GET /api/groups/balances.
 */
groupRoutes.get("/", async (c) => {
  const currentUser = c.get("user");
  const db = c.env.DB;
  const userId = currentUser.userId;

  const limitParam = parseInt(c.req.query("limit") || "10", 10);
  const limit = Math.min(Math.max(Number.isNaN(limitParam) ? 10 : limitParam, 1), 50);

  const cursorParsed = parseCursor(c.req.query("cursor"));
  if (!cursorParsed.ok) {
    return c.json({ error: "Invalid cursor format. Expected '<createdAt>:<id>'." }, 400);
  }
  const cursor = cursorParsed.value;

  let query = `
    SELECT g.id, g.name, g.description, g.created_by, g.created_at,
           (SELECT COUNT(*) FROM GroupMembers gm WHERE gm.group_id = g.id) as memberCount
    FROM Groups g
    JOIN GroupMembers my ON my.group_id = g.id
    WHERE my.user_id = ?
  `;
  const bindings: unknown[] = [userId];

  if (cursor) {
    query += " AND (g.created_at < ? OR (g.created_at = ? AND g.id < ?))";
    bindings.push(cursor.ts, cursor.ts, cursor.id);
  }

  query += " ORDER BY g.created_at DESC, g.id DESC LIMIT ?";
  bindings.push(limit + 1);

  const groupsRes = await db
    .prepare(query)
    .bind(...bindings)
    .all<Record<string, unknown>>();

  const fetched = groupsRes.results || [];
  const hasMore = fetched.length > limit;
  const rows = hasMore ? fetched.slice(0, limit) : fetched;

  // Batch-fetch member IDs (chunked for D1 100-param safety)
  if (rows.length > 0) {
    const groupIds = rows.map((g) => g.id as string);
    const chunks = chunkArray(groupIds, 80);
    const memberResults = await Promise.all(
      chunks.map((chunk) => {
        const placeholders = chunk.map(() => "?").join(",");
        return db
          .prepare(
            `SELECT group_id, user_id FROM GroupMembers WHERE group_id IN (${placeholders})`,
          )
          .bind(...chunk)
          .all<{ group_id: string; user_id: string }>();
      }),
    );

    const membersByGroup: Record<string, string[]> = {};
    for (const res of memberResults) {
      for (const mr of res.results || []) {
        if (!membersByGroup[mr.group_id]) membersByGroup[mr.group_id] = [];
        membersByGroup[mr.group_id].push(mr.user_id);
      }
    }

    for (const row of rows) {
      row.memberIds = membersByGroup[row.id as string] || [];
    }
  }

  const last = rows.length > 0 ? rows[rows.length - 1] : null;
  const nextCursor =
    hasMore && last ? `${Number(last.created_at)}:${last.id as string}` : null;

  return c.json({ groups: rows, nextCursor, hasMore });
});

/**
 * GET /api/groups/picker
 * Lightweight unpaginated list of group IDs, names, and memberIds
 * for CreateExpenseForm and Assign-to-Group pickers.
 */
groupRoutes.get("/picker", async (c) => {
  const currentUser = c.get("user");
  const db = c.env.DB;
  const userId = currentUser.userId;

  const groupsRes = await db
    .prepare(
      `SELECT g.id, g.name
       FROM Groups g
       JOIN GroupMembers my ON my.group_id = g.id
       WHERE my.user_id = ?
       ORDER BY g.created_at DESC, g.id DESC`,
    )
    .bind(userId)
    .all<{ id: string; name: string }>();

  const rows = groupsRes.results || [];
  const membersByGroup: Record<string, string[]> = {};

  if (rows.length > 0) {
    const chunks = chunkArray(
      rows.map((r) => r.id),
      80,
    );
    const memberResults = await Promise.all(
      chunks.map((chunk) => {
        const placeholders = chunk.map(() => "?").join(",");
        return db
          .prepare(
            `SELECT group_id, user_id FROM GroupMembers WHERE group_id IN (${placeholders})`,
          )
          .bind(...chunk)
          .all<{ group_id: string; user_id: string }>();
      }),
    );

    for (const res of memberResults) {
      for (const mr of res.results || []) {
        if (!membersByGroup[mr.group_id]) membersByGroup[mr.group_id] = [];
        membersByGroup[mr.group_id].push(mr.user_id);
      }
    }
  }

  return c.json({
    groups: rows.map((g) => {
      const memberIds = membersByGroup[g.id] || [];
      return {
        id: g.id,
        name: g.name,
        memberIds,
        memberCount: memberIds.length,
      };
    }),
  });
});

/**
 * GET /api/groups/balances?ids=g1,g2,...
 * Deferred batch balance summary for a page of groups using one indexed GROUP BY query per chunk.
 * Must be registered before GET /:id so "balances" is not captured as a group ID.
 */
groupRoutes.get("/balances", async (c) => {
  const currentUser = c.get("user");
  const db = c.env.DB;
  const userId = currentUser.userId;

  const idsRaw = c.req.query("ids") || "";
  const requestedIds = Array.from(
    new Set(
      idsRaw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    ),
  );

  if (requestedIds.length === 0) {
    return c.json({ balances: {} });
  }

  const chunks = chunkArray(requestedIds, 70);
  const [membershipResults, balanceResults] = await Promise.all([
    Promise.all(
      chunks.map((chunk) => {
        const placeholders = chunk.map(() => "?").join(",");
        return db
          .prepare(
            `SELECT group_id FROM GroupMembers WHERE user_id = ? AND group_id IN (${placeholders})`,
          )
          .bind(userId, ...chunk)
          .all<{ group_id: string }>();
      }),
    ),
    Promise.all(
      chunks.map((chunk) => {
        const placeholders = chunk.map(() => "?").join(",");
        return db
          .prepare(
            `SELECT e.group_id,
                    ROUND(SUM(CASE WHEN e.payer_id = ? AND s.user_id != ? THEN s.amount_owed ELSE 0 END), 2) AS lent,
                    ROUND(SUM(CASE WHEN s.user_id = ? AND e.payer_id != ? THEN s.amount_owed ELSE 0 END), 2) AS borrowed
             FROM GroupMembers gm
             JOIN Expenses e ON e.group_id = gm.group_id
             JOIN ExpenseSplits s ON s.expense_id = e.id
             WHERE gm.user_id = ?
               AND gm.group_id IN (${placeholders})
               AND s.is_paid = 0
             GROUP BY e.group_id`,
          )
          .bind(userId, userId, userId, userId, userId, ...chunk)
          .all<{ group_id: string; lent: number; borrowed: number }>();
      }),
    ),
  ]);

  const balances: Record<
    string,
    { lent: number; borrowed: number; netBalance: number }
  > = {};

  // Initialize every accessible group in the request to settled (0)
  for (const res of membershipResults) {
    for (const row of res.results || []) {
      balances[row.group_id] = { lent: 0, borrowed: 0, netBalance: 0 };
    }
  }

  for (const res of balanceResults) {
    for (const row of res.results || []) {
      const lent = round2(Number(row.lent) || 0);
      const borrowed = round2(Number(row.borrowed) || 0);
      balances[row.group_id] = {
        lent,
        borrowed,
        netBalance: round2(lent - borrowed),
      };
    }
  }

  return c.json({ balances });
});

/**
 * POST /api/groups/:id/members
 * Adds friends of the current user to a group. Only members can add others.
 */
groupRoutes.post(
  "/:id/members",
  zValidator("json", addMembersSchema),
  async (c) => {
    const groupId = c.req.param("id");
    const { userIds } = c.req.valid("json");
    const currentUser = c.get("user");
    const db = c.env.DB;

    // Verify the current user is a member of this group
    const membership = await db
      .prepare("SELECT 1 FROM GroupMembers WHERE group_id = ? AND user_id = ?")
      .bind(groupId, currentUser.userId)
      .first();
    if (!membership) {
      return c.json({ error: "You are not a member of this group" }, 403);
    }

    // Verify each target is the current user's friend (or self)
    for (const memberId of userIds) {
      if (memberId === currentUser.userId) continue;
      const isFriend = await db
        .prepare(
          `SELECT 1 FROM Friends
           WHERE (user_id_1 = ? AND user_id_2 = ?)
              OR (user_id_1 = ? AND user_id_2 = ?)`,
        )
        .bind(currentUser.userId, memberId, memberId, currentUser.userId)
        .first();
      if (!isFriend) {
        return c.json({ error: "You can only add friends to a group" }, 403);
      }
    }

    await db.batch(
      userIds.map((memberId) =>
        db
          .prepare(
            "INSERT OR IGNORE INTO GroupMembers (group_id, user_id) VALUES (?, ?)",
          )
          .bind(groupId, memberId),
      ),
    );

    // Fetch group details for email notification
    const group = await db
      .prepare("SELECT name FROM Groups WHERE id = ?")
      .bind(groupId)
      .first<{ name: string }>();

    const addedMemberIds = userIds.filter((id) => id !== currentUser.userId);

    if (group && addedMemberIds.length > 0) {
      c.executionCtx?.waitUntil
        ? c.executionCtx.waitUntil(
            notifyGroupMembersAdded(db, c.env, {
              groupId,
              groupName: group.name,
              addedByUserId: currentUser.userId,
              memberUserIds: addedMemberIds,
            }),
          )
        : notifyGroupMembersAdded(db, c.env, {
            groupId,
            groupName: group.name,
            addedByUserId: currentUser.userId,
            memberUserIds: addedMemberIds,
          }).catch((err) =>
            console.error("[EMAIL] Add members notify error:", err),
          );
    }

    return c.json({ message: "Members added" });
  },
);

/**
 * GET /api/groups/:id
 * Returns group details, members, financial insights, and expense history.
 */
groupRoutes.get("/:id", async (c) => {
  const groupId = c.req.param("id");
  const currentUser = c.get("user");
  const userId = currentUser.userId;
  const db = c.env.DB;

  // Verify membership first, then run all independent group reads in parallel
  const membership = await db
    .prepare("SELECT 1 FROM GroupMembers WHERE group_id = ? AND user_id = ?")
    .bind(groupId, userId)
    .first();
  if (!membership) {
    return c.json({ error: "You are not a member of this group" }, 403);
  }

  const expensePageLimit = 20;

  const [group, members, totalGroupExpenditure, splitStats, expenses] =
    await Promise.all([
      db
        .prepare(
          "SELECT id, name, description, created_by, created_at FROM Groups WHERE id = ?",
        )
        .bind(groupId)
        .first<{
          id: string;
          name: string;
          description: string | null;
          created_by: string;
          created_at: number;
        }>(),
      db
        .prepare(
          `SELECT u.id, u.email, u.name, u.username
           FROM GroupMembers gm
           JOIN Users u ON gm.user_id = u.id
           WHERE gm.group_id = ?
           ORDER BY u.name COLLATE NOCASE`,
        )
        .bind(groupId)
        .all(),
      db
        .prepare(
          "SELECT COALESCE(SUM(amount), 0) as total FROM Expenses WHERE group_id = ?",
        )
        .bind(groupId)
        .first<{ total: number }>(),
      db
        .prepare(
          `SELECT
             COALESCE(SUM(CASE WHEN s.user_id = ? THEN s.amount_owed ELSE 0 END), 0) AS individual,
             COALESCE(SUM(CASE WHEN e.payer_id = ? AND s.user_id != ? AND s.is_paid = 0 THEN s.amount_owed ELSE 0 END), 0) AS lent,
             COALESCE(SUM(CASE WHEN s.user_id = ? AND e.payer_id != ? AND s.is_paid = 0 THEN s.amount_owed ELSE 0 END), 0) AS borrowed
           FROM ExpenseSplits s
           JOIN Expenses e ON s.expense_id = e.id
           WHERE e.group_id = ?`,
        )
        .bind(userId, userId, userId, userId, userId, groupId)
        .first<{ individual: number; lent: number; borrowed: number }>(),
      db
        .prepare(
          `SELECT e.id, e.payer_id, e.created_by, e.group_id, e.amount, e.name, e.description, e.created_at,
                  p.name as payer_name
           FROM Expenses e
           JOIN Users p ON e.payer_id = p.id
           WHERE e.group_id = ?
           ORDER BY e.created_at DESC, e.id DESC
           LIMIT ?`,
        )
        .bind(groupId, expensePageLimit + 1)
        .all(),
    ]);

  if (!group) {
    return c.json({ error: "Group not found" }, 404);
  }

  const lentTotal = splitStats?.lent ?? 0;
  const borrowedTotal = splitStats?.borrowed ?? 0;
  const fetchedRows = expenses.results as Array<Record<string, unknown>>;
  const expensesHasMore = fetchedRows.length > expensePageLimit;
  const rows = expensesHasMore
    ? fetchedRows.slice(0, expensePageLimit)
    : fetchedRows;

  // Batch-fetch tags and splits (chunked for D1 100-param safety)
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id as string);
    const [tagsByExpense, splitsByExpense] = await Promise.all([
      fetchTagObjectsByExpense(db, ids),
      fetchSplitsByExpense(db, ids),
    ]);

    for (const row of rows) {
      const id = row.id as string;
      (row as Record<string, unknown>).tags = tagsByExpense[id] || [];
      (row as Record<string, unknown>).splits = splitsByExpense[id] || [];
    }
  }

  const lastRow = rows.length > 0 ? rows[rows.length - 1] : null;
  const expensesNextCursor =
    expensesHasMore && lastRow
      ? `${Number(lastRow.created_at)}:${lastRow.id as string}`
      : null;

  return c.json({
    ...group,
    members: members.results,
    insights: {
      totalGroupExpenditure: totalGroupExpenditure?.total ?? 0,
      individualExpenditure: splitStats?.individual ?? 0,
      lent: lentTotal,
      borrowed: borrowedTotal,
      netBalance: lentTotal - borrowedTotal,
    },
    expenses: rows,
    expensesNextCursor,
    expensesHasMore,
  });
});

/**
 * GET /api/groups/:id/expenses?limit=20&cursor=<createdAt>:<id>
 * Dedicated paginated group expense history (avoids recomputing insights/members on scroll).
 */
groupRoutes.get("/:id/expenses", async (c) => {
  const groupId = c.req.param("id");
  const currentUser = c.get("user");
  const db = c.env.DB;

  const limitParam = parseInt(c.req.query("limit") || "20", 10);
  const limit = Math.min(Math.max(Number.isNaN(limitParam) ? 20 : limitParam, 1), 50);

  const cursorParsed = parseCursor(c.req.query("cursor"));
  if (!cursorParsed.ok) {
    return c.json(
      { error: "Invalid cursor format. Expected '<createdAt>:<id>'." },
      400,
    );
  }
  const cursor = cursorParsed.value;

  const membership = await db
    .prepare("SELECT 1 FROM GroupMembers WHERE group_id = ? AND user_id = ?")
    .bind(groupId, currentUser.userId)
    .first();
  if (!membership) {
    return c.json({ error: "You are not a member of this group" }, 403);
  }

  let query = `
    SELECT e.id, e.payer_id, e.created_by, e.group_id, e.amount, e.name, e.description, e.created_at,
           p.name as payer_name
    FROM Expenses e
    JOIN Users p ON e.payer_id = p.id
    WHERE e.group_id = ?
  `;
  const bindings: unknown[] = [groupId];

  if (cursor) {
    query += " AND (e.created_at < ? OR (e.created_at = ? AND e.id < ?))";
    bindings.push(cursor.ts, cursor.ts, cursor.id);
  }

  query += " ORDER BY e.created_at DESC, e.id DESC LIMIT ?";
  bindings.push(limit + 1);

  const expensesRes = await db
    .prepare(query)
    .bind(...bindings)
    .all();

  const fetched = expensesRes.results as Array<Record<string, unknown>>;
  const hasMore = fetched.length > limit;
  const rows = hasMore ? fetched.slice(0, limit) : fetched;

  if (rows.length > 0) {
    const ids = rows.map((r) => r.id as string);
    const [tagsByExpense, splitsByExpense] = await Promise.all([
      fetchTagObjectsByExpense(db, ids),
      fetchSplitsByExpense(db, ids),
    ]);

    for (const row of rows) {
      const id = row.id as string;
      (row as Record<string, unknown>).tags = tagsByExpense[id] || [];
      (row as Record<string, unknown>).splits = splitsByExpense[id] || [];
    }
  }

  const last = rows.length > 0 ? rows[rows.length - 1] : null;
  const nextCursor =
    hasMore && last ? `${Number(last.created_at)}:${last.id as string}` : null;

  return c.json({ expenses: rows, nextCursor, hasMore });
});

/**
 * GET /api/groups/:id/balances
 * Returns aggregated group member financial breakdown for the current user.
 * Query param: ?type=borrowed | lent | net (default: borrowed)
 */
groupRoutes.get("/:id/balances", async (c) => {
  const groupId = c.req.param("id");
  const currentUser = c.get("user");
  const userId = currentUser.userId;
  const db = c.env.DB;
  const type = c.req.query("type") || "borrowed";

  // Verify group membership
  const membership = await db
    .prepare("SELECT 1 FROM GroupMembers WHERE group_id = ? AND user_id = ?")
    .bind(groupId, userId)
    .first();

  if (!membership) {
    return c.json({ error: "You are not a member of this group" }, 403);
  }

  if (type === "net") {
    const [othersOweRes, iOweRes] = await Promise.all([
      db
        .prepare(
          `SELECT s.user_id AS counterpart_id, u.name, u.username, u.email,
                  e.id AS expense_id, s.amount_owed
           FROM ExpenseSplits s
           JOIN Expenses e ON s.expense_id = e.id
           JOIN Users u ON s.user_id = u.id
           WHERE e.group_id = ? AND e.payer_id = ? AND s.is_paid = 0 AND s.user_id != ?`,
        )
        .bind(groupId, userId, userId)
        .all<NetSplitRow>(),
      db
        .prepare(
          `SELECT e.payer_id AS counterpart_id, p.name, p.username, p.email,
                  e.id AS expense_id, s.amount_owed
           FROM ExpenseSplits s
           JOIN Expenses e ON s.expense_id = e.id
           JOIN Users p ON e.payer_id = p.id
           WHERE e.group_id = ? AND s.user_id = ? AND s.is_paid = 0 AND e.payer_id != ?`,
        )
        .bind(groupId, userId, userId)
        .all<NetSplitRow>(),
    ]);

    const counterparts = aggregateNetCounterparts({
      othersOweRows: othersOweRes.results || [],
      iOweRows: iOweRes.results || [],
    });

    const total = round2(
      counterparts.reduce((sum, item) => sum + item.totalAmount, 0),
    );
    return c.json({ type, total, counterparts });
  }

  if (type === "borrowed") {
    const rows = await db
      .prepare(
        `SELECT 
           e.payer_id AS user_id,
           p.name AS user_name,
           p.username AS user_username,
           p.email AS user_email,
           ROUND(SUM(s.amount_owed), 2) AS total_amount,
           COUNT(DISTINCT e.id) AS expense_count
         FROM ExpenseSplits s
         JOIN Expenses e ON s.expense_id = e.id
         JOIN Users p ON e.payer_id = p.id
         WHERE e.group_id = ? 
           AND s.user_id = ? 
           AND s.is_paid = 0 
           AND e.payer_id != ?
         GROUP BY e.payer_id
         ORDER BY total_amount DESC`,
      )
      .bind(groupId, userId, userId)
      .all();

    const counterparts = (rows.results as Array<Record<string, unknown>>).map((r) => ({
      userId: r.user_id as string,
      name: r.user_name as string,
      username: (r.user_username as string) || null,
      email: r.user_email as string,
      totalAmount: Number(r.total_amount) || 0,
      expenseCount: Number(r.expense_count) || 0,
    }));

    const total = counterparts.reduce((sum, c) => sum + c.totalAmount, 0);
    return c.json({ type, total, counterparts });
  }

  // lent
  const rows = await db
    .prepare(
      `SELECT 
         s.user_id AS user_id,
         u.name AS user_name,
         u.username AS user_username,
         u.email AS user_email,
         ROUND(SUM(s.amount_owed), 2) AS total_amount,
         COUNT(DISTINCT e.id) AS expense_count
       FROM ExpenseSplits s
       JOIN Expenses e ON s.expense_id = e.id
       JOIN Users u ON s.user_id = u.id
       WHERE e.group_id = ? 
         AND e.payer_id = ? 
         AND s.is_paid = 0 
         AND s.user_id != ?
       GROUP BY s.user_id
       ORDER BY total_amount DESC`,
    )
    .bind(groupId, userId, userId)
    .all();

  const counterparts = (rows.results as Array<Record<string, unknown>>).map((r) => ({
    userId: r.user_id as string,
    name: r.user_name as string,
    username: (r.user_username as string) || null,
    email: r.user_email as string,
    totalAmount: Number(r.total_amount) || 0,
    expenseCount: Number(r.expense_count) || 0,
  }));

  const total = counterparts.reduce((sum, c) => sum + c.totalAmount, 0);
  return c.json({ type, total, counterparts });
});

/**
 * GET /api/groups/:id/balances/:memberId/expenses
 * Returns constituent group expenses between current user and target member.
 * Query param: ?type=borrowed | lent (default: borrowed)
 */
groupRoutes.get("/:id/balances/:memberId/expenses", async (c) => {
  const groupId = c.req.param("id");
  const memberId = c.req.param("memberId");
  const currentUser = c.get("user");
  const userId = currentUser.userId;
  const db = c.env.DB;
  const type = c.req.query("type") || "borrowed";

  // Verify group membership of current user
  const membership = await db
    .prepare("SELECT 1 FROM GroupMembers WHERE group_id = ? AND user_id = ?")
    .bind(groupId, userId)
    .first();

  if (!membership) {
    return c.json({ error: "You are not a member of this group" }, 403);
  }

  // Fetch target member info
  const member = await db
    .prepare("SELECT id, name, username, email FROM Users WHERE id = ?")
    .bind(memberId)
    .first<{ id: string; name: string; username: string | null; email: string }>();

  if (!member) {
    return c.json({ error: "Group member not found" }, 404);
  }

  let query = "";
  let bindings: string[] = [];

  if (type === "borrowed") {
    // Unpaid expenses in this group where member is payer and current user owes money
    query = `
      SELECT 
        e.id,
        e.name,
        e.description,
        e.amount AS total_expense_amount,
        e.created_at,
        e.payer_id,
        p.name AS payer_name,
        e.group_id,
        g.name AS group_name,
        s.id AS split_id,
        s.amount_owed AS my_split_amount,
        s.is_paid,
        s.settlement_requested
      FROM Expenses e
      JOIN ExpenseSplits s ON s.expense_id = e.id
      JOIN Users p ON e.payer_id = p.id
      JOIN Groups g ON e.group_id = g.id
      WHERE e.group_id = ?
        AND e.payer_id = ?
        AND s.user_id = ?
        AND s.is_paid = 0
      ORDER BY e.created_at DESC
    `;
    bindings = [groupId, memberId, userId];
  } else if (type === "net") {
    // Unpaid expenses in this group in both directions for bilateral net breakdown
    query = `
      SELECT 
        e.id,
        e.name,
        e.description,
        e.amount AS total_expense_amount,
        e.created_at,
        e.payer_id,
        p.name AS payer_name,
        e.group_id,
        g.name AS group_name,
        s.id AS split_id,
        s.amount_owed AS my_split_amount,
        s.is_paid,
        s.settlement_requested
      FROM Expenses e
      JOIN ExpenseSplits s ON s.expense_id = e.id
      JOIN Users p ON e.payer_id = p.id
      JOIN Groups g ON e.group_id = g.id
      WHERE e.group_id = ?
        AND ((e.payer_id = ? AND s.user_id = ?)
          OR (e.payer_id = ? AND s.user_id = ?))
        AND s.is_paid = 0
      ORDER BY e.created_at DESC
    `;
    bindings = [groupId, memberId, userId, userId, memberId];
  } else {
    // Unpaid expenses in this group where current user is payer and member owes money
    query = `
      SELECT 
        e.id,
        e.name,
        e.description,
        e.amount AS total_expense_amount,
        e.created_at,
        e.payer_id,
        p.name AS payer_name,
        e.group_id,
        g.name AS group_name,
        s.id AS split_id,
        s.amount_owed AS my_split_amount,
        s.is_paid,
        s.settlement_requested
      FROM Expenses e
      JOIN ExpenseSplits s ON s.expense_id = e.id
      JOIN Users p ON e.payer_id = p.id
      JOIN Groups g ON e.group_id = g.id
      WHERE e.group_id = ?
        AND e.payer_id = ?
        AND s.user_id = ?
        AND s.is_paid = 0
      ORDER BY e.created_at DESC
    `;
    bindings = [groupId, userId, memberId];
  }

  const expensesResult = await db.prepare(query).bind(...bindings).all();
  const rawExpenses = expensesResult.results as Array<Record<string, unknown>>;

  const tagsByExpense = await fetchTagNamesByExpense(
    db,
    rawExpenses.map((r) => r.id as string),
  );

  const { expenses, total } = formatConstituentExpenses(
    rawExpenses,
    tagsByExpense,
    userId,
    type === "net",
  );

  return c.json({
    counterpart: {
      userId: member.id,
      name: member.name,
      username: member.username,
      email: member.email,
    },
    type,
    total,
    expenses,
  });
});

