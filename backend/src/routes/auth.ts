import { Hono } from "hono";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import type { Bindings, Variables } from "../types";
import { uuid } from "../utils/helpers";
import { createJwt } from "../utils/jwt";
import { sendWelcomeNotification } from "../utils/email-notifications";

// --- Schemas ---

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1).max(100),
  username: z
    .string()
    .min(1)
    .max(50)
    .regex(
      /^[a-zA-Z0-9_.-]+$/,
      "Username may only contain letters, numbers, dots, underscores, and hyphens",
    ),
});

const loginSchema = z.object({
  identifier: z.string().min(1),
  password: z.string(),
});

// --- Helpers ---

async function hashPassword(password: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(password);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// --- Routes ---

export const authRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();

/**
 * POST /api/auth/register
 * Creates a user with is_approved = 0.
 * The first registered user automatically becomes admin (is_admin = 1, is_approved = 1).
 */
authRoutes.post("/register", zValidator("json", registerSchema), async (c) => {
  const { email, password, name, username } = c.req.valid("json");
  const db = c.env.DB;

  // Check if email already exists
  const existingEmail = await db
    .prepare("SELECT id FROM Users WHERE email = ?")
    .bind(email)
    .first();

  if (existingEmail) {
    return c.json({ error: "Email already registered" }, 409);
  }

  // Check if username is already taken
  const existingUsername = await db
    .prepare("SELECT id FROM Users WHERE username = ?")
    .bind(username)
    .first();

  if (existingUsername) {
    return c.json({ error: "Username already taken" }, 409);
  }

  const id = uuid();
  const passwordHash = await hashPassword(password);

  // Determine if this is the first user (will be auto-admin)
  const userCount = await db
    .prepare("SELECT COUNT(*) as count FROM Users")
    .first<{ count: number }>();

  const isFirstUser = userCount?.count === 0;

  await db
    .prepare(
      "INSERT INTO Users (id, email, password_hash, name, username, is_approved, is_admin, is_blocked) VALUES (?, ?, ?, ?, ?, 1, ?, 0)",
    )
    .bind(
      id,
      email,
      passwordHash,
      name,
      username,
      isFirstUser ? 1 : 0,
    )
    .run();

  c.executionCtx?.waitUntil
    ? c.executionCtx.waitUntil(sendWelcomeNotification(c.env, { name, email }))
    : sendWelcomeNotification(c.env, { name, email }).catch((err) =>
        console.error("[EMAIL] Welcome dispatch error:", err),
      );

  return c.json(
    {
      message: isFirstUser
        ? "Admin account created. You may now log in."
        : "Registration successful. You may now log in.",
    },
    201,
  );
});

/**
 * POST /api/auth/login
 * Rejects if is_blocked == 1. Returns a Set-Cookie with JWT.
 */
authRoutes.post("/login", zValidator("json", loginSchema), async (c) => {
  const { identifier, password } = c.req.valid("json");
  const db = c.env.DB;

  const user = await db
    .prepare(
      "SELECT id, email, password_hash, name, username, is_admin, is_blocked, theme, color_palette FROM Users WHERE LOWER(email) = LOWER(?) OR username = ?",
    )
    .bind(identifier, identifier)
    .first<{
      id: string;
      email: string;
      password_hash: string;
      name: string;
      username: string;
      is_admin: number;
      is_blocked: number;
      theme: string | null;
      color_palette: string | null;
    }>();

  if (!user) {
    return c.json({ error: "Invalid credentials" }, 401);
  }

  if (user.is_blocked) {
    return c.json(
      { error: "Your account has been blocked by an administrator." },
      403,
    );
  }

  if (user.password_hash === "OAUTH_ONLY_NO_PASSWORD") {
    return c.json(
      {
        error:
          "This account uses Google Sign-In. Please sign in with Google.",
      },
      400,
    );
  }

  const passwordHash = await hashPassword(password);
  if (passwordHash !== user.password_hash) {
    return c.json({ error: "Invalid credentials" }, 401);
  }

  const token = await createJwt(
    { userId: user.id, email: user.email, isAdmin: user.is_admin },
    c.env.JWT_SECRET,
  );

  const isHttps =
    c.req.url.startsWith("https://") ||
    c.env.CORS_ORIGIN?.startsWith("https://");
  const cookieFlags = isHttps
    ? "HttpOnly; Secure; SameSite=None; Path=/; Max-Age=86400"
    : "HttpOnly; SameSite=Lax; Path=/; Max-Age=86400";

  // Set JWT cookie
  c.header("Set-Cookie", `auth_token=${token}; ${cookieFlags}`);

  return c.json({
    message: "Login successful",
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      username: user.username,
      isAdmin: !!user.is_admin,
      theme: user.theme ?? null,
      colorPalette: user.color_palette ?? null,
    },
    token, // also return token for Authorization header usage
  });
});

/**
 * POST /api/auth/logout
 * Clears the auth cookie.
 */
authRoutes.post("/logout", (c) => {
  const isHttps =
    c.req.url.startsWith("https://") ||
    c.env.CORS_ORIGIN?.startsWith("https://");
  const cookieFlags = isHttps
    ? "HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0"
    : "HttpOnly; SameSite=Lax; Path=/; Max-Age=0";

  c.header("Set-Cookie", `auth_token=; ${cookieFlags}`);
  return c.json({ message: "Logged out" });
});

/**
 * GET /api/auth/me
 * Returns the current authenticated user's info.
 */
authRoutes.get("/me", async (c) => {
  const { getAuthPayload } = await import("../utils/jwt");
  const payload = await getAuthPayload(c, c.env.JWT_SECRET);
  if (!payload) {
    return c.json({ error: "Unauthorized" }, 401);
  }

  const db = c.env.DB;
  const user = await db
    .prepare(
      "SELECT id, email, name, username, is_admin, is_blocked, theme, color_palette FROM Users WHERE id = ?",
    )
    .bind(payload.userId)
    .first<{
      id: string;
      email: string;
      name: string;
      username: string;
      is_admin: number;
      is_blocked: number;
      theme: string | null;
      color_palette: string | null;
    }>();

  if (!user) {
    return c.json({ error: "User not found" }, 404);
  }

  if (user.is_blocked) {
    return c.json({ error: "Account blocked" }, 403);
  }

  return c.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      username: user.username,
      isAdmin: !!user.is_admin,
      theme: user.theme ?? null,
      colorPalette: user.color_palette ?? null,
    },
  });
});
