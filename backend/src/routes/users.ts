import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import type { Bindings, Variables } from "../types";
import { authRequired } from "../middleware/auth";
import {
  aggregateNetCounterparts,
  fetchTagNamesByExpense,
  formatConstituentExpenses,
  round2,
  type FriendUserRow,
  type NetSplitRow,
} from "../utils/balances";

export const userRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();

// All user routes require authentication
userRoutes.use("*", authRequired);

/**
 * GET /api/users/me/dashboard
 * Returns aggregated financial data:
 * - totalSpent: sum of all splits for this user
 * - iOwe: total unpaid splits where someone else paid
 * - othersOweMe: total unpaid splits where current user paid
 * - tagBreakdown: spending grouped by tag
 */
userRoutes.get("/me/dashboard", async (c) => {
  const currentUser = c.get("user");
  const db = c.env.DB;
  const userId = currentUser.userId;

  // Two index-backed queries run in parallel (avoids full-table scan from cross-table OR)
  const [mySplits, othersSplits] = await Promise.all([
    db
      .prepare(
        `SELECT
           COALESCE(SUM(s.amount_owed), 0) AS totalSpent,
           COALESCE(SUM(CASE WHEN s.is_paid = 0 AND e.payer_id != ? THEN s.amount_owed ELSE 0 END), 0) AS iOwe
         FROM ExpenseSplits s
         JOIN Expenses e ON s.expense_id = e.id
         WHERE s.user_id = ?`,
      )
      .bind(userId, userId)
      .first<{ totalSpent: number; iOwe: number }>(),
    db
      .prepare(
        `SELECT COALESCE(SUM(s.amount_owed), 0) AS othersOweMe
         FROM Expenses e
         JOIN ExpenseSplits s ON s.expense_id = e.id
         WHERE e.payer_id = ? AND s.is_paid = 0 AND s.user_id != ?`,
      )
      .bind(userId, userId)
      .first<{ othersOweMe: number }>(),
  ]);

  const totalSpent = mySplits?.totalSpent ?? 0;
  const iOwe = mySplits?.iOwe ?? 0;
  const othersOweMe = othersSplits?.othersOweMe ?? 0;

  return c.json({
    totalSpent,
    iOwe,
    othersOweMe,
    netBalance: othersOweMe - iOwe,
  });
});

/**
 * GET /api/users/me/balances
 * Returns aggregated financial breakdown grouped by counterpart user.
 * Query param: ?type=i_owe | others_owe | net | total_spent (default: i_owe)
 */
userRoutes.get("/me/balances", async (c) => {
  const currentUser = c.get("user");
  const db = c.env.DB;
  const userId = currentUser.userId;
  const type = c.req.query("type") || "i_owe";
  const includeSettled = c.req.query("includeSettled") === "true";

  if (type === "i_owe") {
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
         WHERE s.user_id = ? 
           AND s.is_paid = 0 
           AND e.payer_id != ?
         GROUP BY e.payer_id
         ORDER BY total_amount DESC`,
      )
      .bind(userId, userId)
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

  if (type === "others_owe") {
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
         WHERE e.payer_id = ? 
           AND s.is_paid = 0 
           AND s.user_id != ?
         GROUP BY s.user_id
         ORDER BY total_amount DESC`,
      )
      .bind(userId, userId)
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

  if (type === "net") {
    // Bilateral balance: calculate what they owe me vs what I owe them, with distinct expense counts
    const [othersOweRes, iOweRes, friendsRes] = await Promise.all([
      db
        .prepare(
          `SELECT s.user_id AS counterpart_id, u.name, u.username, u.email,
                  e.id AS expense_id, s.amount_owed
           FROM ExpenseSplits s
           JOIN Expenses e ON s.expense_id = e.id
           JOIN Users u ON s.user_id = u.id
           WHERE e.payer_id = ? AND s.is_paid = 0 AND s.user_id != ?`,
        )
        .bind(userId, userId)
        .all<NetSplitRow>(),
      db
        .prepare(
          `SELECT e.payer_id AS counterpart_id, p.name, p.username, p.email,
                  e.id AS expense_id, s.amount_owed
           FROM ExpenseSplits s
           JOIN Expenses e ON s.expense_id = e.id
           JOIN Users p ON e.payer_id = p.id
           WHERE s.user_id = ? AND s.is_paid = 0 AND e.payer_id != ?`,
        )
        .bind(userId, userId)
        .all<NetSplitRow>(),
      db
        .prepare(
          `SELECT u.id, u.name, u.username, u.email
           FROM Friends f
           JOIN Users u ON u.id = CASE WHEN f.user_id_1 = ? THEN f.user_id_2 ELSE f.user_id_1 END
           WHERE f.user_id_1 = ? OR f.user_id_2 = ?`,
        )
        .bind(userId, userId, userId)
        .all<FriendUserRow>(),
    ]);

    const counterparts = aggregateNetCounterparts({
      othersOweRows: othersOweRes.results || [],
      iOweRows: iOweRes.results || [],
      friendRows: friendsRes.results || [],
      includeSettled,
    });

    const total = round2(
      counterparts.reduce((sum, item) => sum + item.totalAmount, 0),
    );
    return c.json({ type, total, counterparts });
  }

  // total_spent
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
       WHERE s.user_id = ?
       GROUP BY e.payer_id
       ORDER BY total_amount DESC`,
    )
    .bind(userId)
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
 * GET /api/users/me/balances/:counterpartId/expenses
 * Returns the exact constituent expenses between current user and counterpart.
 * Query param: ?type=i_owe | others_owe | all (default: i_owe)
 */
userRoutes.get("/me/balances/:counterpartId/expenses", async (c) => {
  const currentUser = c.get("user");
  const db = c.env.DB;
  const userId = currentUser.userId;
  const counterpartId = c.req.param("counterpartId");
  const type = c.req.query("type") || "i_owe";

  // Fetch counterpart user info
  const counterpart = await db
    .prepare("SELECT id, name, username, email FROM Users WHERE id = ?")
    .bind(counterpartId)
    .first<{ id: string; name: string; username: string | null; email: string }>();

  if (!counterpart) {
    return c.json({ error: "Counterpart user not found" }, 404);
  }

  let query = "";
  let bindings: string[] = [];

  if (type === "i_owe") {
    // Unpaid expenses where counterpart is payer and current user owes money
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
      LEFT JOIN Groups g ON e.group_id = g.id
      WHERE e.payer_id = ?
        AND s.user_id = ?
        AND s.is_paid = 0
      ORDER BY e.created_at DESC
    `;
    bindings = [counterpartId, userId];
  } else if (type === "others_owe") {
    // Unpaid expenses where current user is payer and counterpart owes money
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
      LEFT JOIN Groups g ON e.group_id = g.id
      WHERE e.payer_id = ?
        AND s.user_id = ?
        AND s.is_paid = 0
      ORDER BY e.created_at DESC
    `;
    bindings = [userId, counterpartId];
  } else if (type === "net") {
    // Unpaid expenses in both directions for bilateral net breakdown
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
      LEFT JOIN Groups g ON e.group_id = g.id
      WHERE ((e.payer_id = ? AND s.user_id = ?)
         OR (e.payer_id = ? AND s.user_id = ?))
        AND s.is_paid = 0
      ORDER BY e.created_at DESC
    `;
    bindings = [counterpartId, userId, userId, counterpartId];
  } else {
    // Both directions including settled history (e.g. total_spent / all)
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
      LEFT JOIN Groups g ON e.group_id = g.id
      WHERE (e.payer_id = ? AND s.user_id = ?)
         OR (e.payer_id = ? AND s.user_id = ?)
      ORDER BY e.created_at DESC
    `;
    bindings = [counterpartId, userId, userId, counterpartId];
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
      userId: counterpart.id,
      name: counterpart.name,
      username: counterpart.username,
      email: counterpart.email,
    },
    type,
    total,
    expenses,
  });
});

/**
 * GET /api/users/me/tag-summary
 * Server-side tag & untagged aggregation across ALL historical expenses for the user.
 * Used by TagOverview so it stays accurate and deferred when Activity is paginated.
 */
userRoutes.get("/me/tag-summary", async (c) => {
  const currentUser = c.get("user");
  const db = c.env.DB;
  const userId = currentUser.userId;

  const [taggedRes, untaggedRes] = await Promise.all([
    db
      .prepare(
        `WITH MyExpenses AS (
           SELECT DISTINCT e.id, e.amount
           FROM Expenses e
           JOIN ExpenseSplits s ON s.expense_id = e.id
           WHERE s.user_id = ? OR e.payer_id = ?
         )
         SELECT t.id, t.name,
                COUNT(me.id) AS expenseCount,
                ROUND(SUM(me.amount), 2) AS totalAmount
         FROM MyExpenses me
         JOIN ExpenseTags et ON et.expense_id = me.id
         JOIN Tags t ON t.id = et.tag_id
         GROUP BY t.id, t.name
         ORDER BY expenseCount ASC, t.name ASC`,
      )
      .bind(userId, userId)
      .all<{
        id: string;
        name: string;
        expenseCount: number;
        totalAmount: number;
      }>(),
    db
      .prepare(
        `WITH MyExpenses AS (
           SELECT DISTINCT e.id, e.amount
           FROM Expenses e
           JOIN ExpenseSplits s ON s.expense_id = e.id
           WHERE s.user_id = ? OR e.payer_id = ?
         )
         SELECT COUNT(me.id) AS expenseCount,
                ROUND(COALESCE(SUM(me.amount), 0), 2) AS totalAmount
         FROM MyExpenses me
         WHERE NOT EXISTS (SELECT 1 FROM ExpenseTags et WHERE et.expense_id = me.id)`,
      )
      .bind(userId, userId)
      .first<{ expenseCount: number; totalAmount: number }>(),
  ]);

  return c.json({
    tags: (taggedRes.results || []).map((r) => ({
      id: r.id,
      name: r.name,
      expenseCount: Number(r.expenseCount) || 0,
      totalAmount: Number(r.totalAmount) || 0,
    })),
    untaggedCount: Number(untaggedRes?.expenseCount) || 0,
    untaggedTotal: Number(untaggedRes?.totalAmount) || 0,
  });
});

/**
 * GET /api/users/me/tags
 * Returns aggregated spending grouped by tag for the current user.
 */
userRoutes.get("/me/tags", async (c) => {
  const currentUser = c.get("user");
  const db = c.env.DB;
  const userId = currentUser.userId;

  const tagBreakdown = await db
    .prepare(
      `SELECT t.name, COALESCE(SUM(s.amount_owed), 0) as total
       FROM ExpenseSplits s
       JOIN ExpenseTags et ON s.expense_id = et.expense_id
       JOIN Tags t ON et.tag_id = t.id
       WHERE s.user_id = ?
       GROUP BY t.name
       ORDER BY total DESC`,
    )
    .bind(userId)
    .all();

  return c.json({ tags: tagBreakdown.results });
});

/**
 * GET /api/users/me/tag-suggestions
 * Returns unique tag names that the current user (or their friends) have used,
 * for autocomplete suggestions in the expense form.
 */
userRoutes.get("/me/tag-suggestions", async (c) => {
  const currentUser = c.get("user");
  const db = c.env.DB;
  const userId = currentUser.userId;

  const tags = await db
    .prepare(
      `SELECT DISTINCT t.id, t.name
       FROM Tags t
       INNER JOIN UserTags ut ON ut.tag_id = t.id
       WHERE ut.user_id = ?
          OR ut.user_id IN (
            SELECT u2.id FROM Users u2
            INNER JOIN Friends f ON (f.user_id_1 = u2.id OR f.user_id_2 = u2.id)
            WHERE (f.user_id_1 = ? OR f.user_id_2 = ?) AND u2.id != ?
          )
       ORDER BY t.name`,
    )
    .bind(userId, userId, userId, userId)
    .all();

  return c.json({ tags: tags.results });
});

/**
 * GET /api/users/search?q=<query>
 * Search for users by name or email (for adding friends or splitting).
 */
userRoutes.get("/search", async (c) => {
  const q = c.req.query("q") || "";
  const db = c.env.DB;

  if (q.length < 2) {
    return c.json({ users: [] });
  }

  const users = await db
    .prepare(
      "SELECT id, email, name FROM Users WHERE (name LIKE ? OR email LIKE ?) AND is_approved = 1 LIMIT 20",
    )
    .bind(`%${q}%`, `%${q}%`)
    .all();

  return c.json({ users: users.results });
});

const updateThemeSchema = z.object({
  theme: z.enum(["tactical", "material-you"]),
});

/**
 * PATCH /api/users/me/theme
 * Persists the authenticated user's selected UI theme.
 */
userRoutes.patch(
  "/me/theme",
  zValidator("json", updateThemeSchema),
  async (c) => {
    const currentUser = c.get("user");
    const { theme } = c.req.valid("json");
    const db = c.env.DB;

    await db
      .prepare("UPDATE Users SET theme = ? WHERE id = ?")
      .bind(theme, currentUser.userId)
      .run();

    return c.json({ theme });
  },
);

const updatePaletteSchema = z.object({
  palette: z.enum([
    "phosphor-green",
    "amber-crt",
    "cyber-cyan",
    "royal-violet",
    "cobalt-blue",
  ]),
});

/**
 * PATCH /api/users/me/palette
 * Persists the authenticated user's selected color palette.
 */
userRoutes.patch(
  "/me/palette",
  zValidator("json", updatePaletteSchema),
  async (c) => {
    const currentUser = c.get("user");
    const { palette } = c.req.valid("json");
    const db = c.env.DB;

    await db
      .prepare("UPDATE Users SET color_palette = ? WHERE id = ?")
      .bind(palette, currentUser.userId)
      .run();

    return c.json({ palette });
  },
);
