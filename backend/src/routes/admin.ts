import { Hono } from "hono";
import type { Bindings, Variables } from "../types";
import { authRequired, adminRequired } from "../middleware/auth";
import { sendUserBlockedNotification } from "../utils/email-notifications";

export const adminRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();

// All admin routes require authentication + admin role
adminRoutes.use("*", authRequired, adminRequired);

/**
 * GET /api/admin/users
 * Lists all users with their admin and blocked status.
 */
adminRoutes.get("/users", async (c) => {
  const db = c.env.DB;

  const users = await db
    .prepare(
      "SELECT id, email, name, username, is_admin, is_blocked FROM Users ORDER BY name",
    )
    .all();

  return c.json({ users: users.results });
});

/**
 * PATCH /api/admin/users/:id/block
 * Blocks a user from logging in or using the app.
 * Keeps all historical expenses, debts, and credits intact.
 */
adminRoutes.patch("/users/:id/block", async (c) => {
  const userId = c.req.param("id");
  const db = c.env.DB;
  const currentUser = c.get("user");

  // Prevent admin from blocking themselves
  if (currentUser.userId === userId) {
    return c.json({ error: "Cannot block your own account" }, 400);
  }

  // Verify the target user exists
  const target = await db
    .prepare("SELECT id, name, email, is_admin, is_blocked FROM Users WHERE id = ?")
    .bind(userId)
    .first<{
      id: string;
      name: string;
      email: string;
      is_admin: number;
      is_blocked: number;
    }>();

  if (!target) {
    return c.json({ error: "User not found" }, 404);
  }

  // Prevent blocking an administrator
  if (target.is_admin) {
    return c.json({ error: "Cannot block an administrator" }, 403);
  }

  if (target.is_blocked) {
    return c.json({ message: "User is already blocked" });
  }

  await db
    .prepare("UPDATE Users SET is_blocked = 1 WHERE id = ?")
    .bind(userId)
    .run();

  c.executionCtx?.waitUntil
    ? c.executionCtx.waitUntil(
        sendUserBlockedNotification(c.env, {
          name: target.name,
          email: target.email,
        }),
      )
    : sendUserBlockedNotification(c.env, {
        name: target.name,
        email: target.email,
      }).catch((err) =>
        console.error("[EMAIL] User blocked dispatch error:", err),
      );

  return c.json({ message: "User blocked successfully" });
});

/**
 * PATCH /api/admin/users/:id/unblock
 * Unblocks a previously blocked user, restoring their access.
 */
adminRoutes.patch("/users/:id/unblock", async (c) => {
  const userId = c.req.param("id");
  const db = c.env.DB;

  const target = await db
    .prepare("SELECT id, is_blocked FROM Users WHERE id = ?")
    .bind(userId)
    .first<{ id: string; is_blocked: number }>();

  if (!target) {
    return c.json({ error: "User not found" }, 404);
  }

  await db
    .prepare("UPDATE Users SET is_blocked = 0 WHERE id = ?")
    .bind(userId)
    .run();

  return c.json({ message: "User unblocked successfully" });
});
