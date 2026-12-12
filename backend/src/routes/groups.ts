import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import type { Bindings, Variables } from "../types";
import { authRequired } from "../middleware/auth";
import { uuid, now } from "../utils/helpers";
import { notifyGroupMembersAdded } from "../utils/email-notifications";
import {
  aggregateNetCounterparts,
  fetchSplitsByExpense,
  fetchTagNamesByExpense,
  formatConstituentExpenses,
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
 * Lists all groups the current user is a member of, with member counts.
 */
groupRoutes.get("/", async (c) => {
  const currentUser = c.get("user");
  const db = c.env.DB;
  const userId = currentUser.userId;

  const groups = await db
    .prepare(
      `SELECT g.id, g.name, g.description, g.created_by, g.created_at,
              (SELECT COUNT(*) FROM GroupMembers gm WHERE gm.group_id = g.id) as memberCount,
              (SELECT COALESCE(SUM(s.amount_owed), 0)
                 FROM ExpenseSplits s
                 JOIN Expenses e ON s.expense_id = e.id
                 WHERE e.group_id = g.id AND e.payer_id = ? AND s.user_id != ? AND s.is_paid = 0) as lent,
              (SELECT COALESCE(SUM(s.amount_owed), 0)
                 FROM ExpenseSplits s
                 JOIN Expenses e ON s.expense_id = e.id
                 WHERE e.group_id = g.id AND s.user_id = ? AND e.payer_id != ? AND s.is_paid = 0) as borrowed
       FROM Groups g
       JOIN GroupMembers my ON my.group_id = g.id
       WHERE my.user_id = ?
       ORDER BY g.created_at DESC`,
    )
    .bind(userId, userId, userId, userId, userId)
    .all();

  const rows: Array<Record<string, unknown>> = (
    groups.results as Array<Record<string, unknown>>
  ).map((g) => ({
    ...g,
    netBalance: (g.lent as number) - (g.borrowed as number),
  }));

  // Batch-fetch member IDs so frontend can filter eligible groups
  if (rows.length > 0) {
    const placeholders = rows.map(() => "?").join(",");
    const groupIds = rows.map((g) => g.id as string);
    const memberRows = await db
      .prepare(
        `SELECT group_id, user_id FROM GroupMembers WHERE group_id IN (${placeholders})`,
      )
      .bind(...groupIds)
      .all<{ group_id: string; user_id: string }>();

    const membersByGroup: Record<string, string[]> = {};
    for (const mr of memberRows.results || []) {
      if (!membersByGroup[mr.group_id]) membersByGroup[mr.group_id] = [];
      membersByGroup[mr.group_id].push(mr.user_id);
    }

    for (const row of rows) {
      row.memberIds = membersByGroup[row.id as string] || [];
    }
  }

  return c.json({ groups: rows });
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

  // Verify membership
  const membership = await db
    .prepare("SELECT 1 FROM GroupMembers WHERE group_id = ? AND user_id = ?")
    .bind(groupId, userId)
    .first();
  if (!membership) {
    return c.json({ error: "You are not a member of this group" }, 403);
  }

  const group = await db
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
    }>();

  if (!group) {
    return c.json({ error: "Group not found" }, 404);
  }

  const members = await db
    .prepare(
      `SELECT u.id, u.email, u.name, u.username
       FROM GroupMembers gm
       JOIN Users u ON gm.user_id = u.id
       WHERE gm.group_id = ?
       ORDER BY u.name COLLATE NOCASE`,
    )
    .bind(groupId)
    .all();

  // --- Insights ---

  // Total spent across all expenses in this group (by everyone)
  const totalGroupExpenditure = await db
    .prepare(
      "SELECT COALESCE(SUM(amount), 0) as total FROM Expenses WHERE group_id = ?",
    )
    .bind(groupId)
    .first<{ total: number }>();

  // The current user's total share in this group
  const individualExpenditure = await db
    .prepare(
      `SELECT COALESCE(SUM(s.amount_owed), 0) as total
       FROM ExpenseSplits s
       JOIN Expenses e ON s.expense_id = e.id
       WHERE e.group_id = ? AND s.user_id = ?`,
    )
    .bind(groupId, userId)
    .first<{ total: number }>();

  // What others still owe the current user within this group
  const lent = await db
    .prepare(
      `SELECT COALESCE(SUM(s.amount_owed), 0) as total
       FROM ExpenseSplits s
       JOIN Expenses e ON s.expense_id = e.id
       WHERE e.group_id = ? AND e.payer_id = ? AND s.user_id != ? AND s.is_paid = 0`,
    )
    .bind(groupId, userId, userId)
    .first<{ total: number }>();

  // What the current user still owes others within this group
  const borrowed = await db
    .prepare(
      `SELECT COALESCE(SUM(s.amount_owed), 0) as total
       FROM ExpenseSplits s
       JOIN Expenses e ON s.expense_id = e.id
       WHERE e.group_id = ? AND s.user_id = ? AND e.payer_id != ? AND s.is_paid = 0`,
    )
    .bind(groupId, userId, userId)
    .first<{ total: number }>();

  const lentTotal = lent?.total ?? 0;
  const borrowedTotal = borrowed?.total ?? 0;

  // --- Expenses ---
  const expenses = await db
    .prepare(
      `SELECT e.id, e.payer_id, e.created_by, e.group_id, e.amount, e.name, e.description, e.created_at,
              p.name as payer_name
       FROM Expenses e
       JOIN Users p ON e.payer_id = p.id
       WHERE e.group_id = ?
       ORDER BY e.created_at DESC`,
    )
    .bind(groupId)
    .all();

  const rows = expenses.results as Array<Record<string, unknown>>;

  // Batch-fetch tags and splits for all returned expenses
  if (rows.length > 0) {
    const placeholders = rows.map(() => "?").join(",");
    const ids = rows.map((r) => r.id as string);
    const [tagRows, splitsByExpense] = await Promise.all([
      db
        .prepare(
          `SELECT et.expense_id, t.id, t.name
           FROM ExpenseTags et
           JOIN Tags t ON et.tag_id = t.id
           WHERE et.expense_id IN (${placeholders})`,
        )
        .bind(...ids)
        .all(),
      fetchSplitsByExpense(db, ids),
    ]);

    const tagsByExpense: Record<
      string,
      Array<{ id: string; name: string }>
    > = {};
    for (const tr of tagRows.results as Array<{
      expense_id: string;
      id: string;
      name: string;
    }>) {
      if (!tagsByExpense[tr.expense_id]) tagsByExpense[tr.expense_id] = [];
      tagsByExpense[tr.expense_id].push({ id: tr.id, name: tr.name });
    }

    for (const row of rows) {
      const id = row.id as string;
      (row as Record<string, unknown>).tags = tagsByExpense[id] || [];
      (row as Record<string, unknown>).splits = splitsByExpense[id] || [];
    }
  }

  return c.json({
    ...group,
    members: members.results,
    insights: {
      totalGroupExpenditure: totalGroupExpenditure?.total ?? 0,
      individualExpenditure: individualExpenditure?.total ?? 0,
      lent: lentTotal,
      borrowed: borrowedTotal,
      netBalance: lentTotal - borrowedTotal,
    },
    expenses: rows,
  });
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

