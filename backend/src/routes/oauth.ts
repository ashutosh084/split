import { Hono } from "hono";
import type { Bindings, Variables } from "../types";
import { uuid } from "../utils/helpers";
import { createJwt } from "../utils/jwt";
import { sendWelcomeNotification } from "../utils/email-notifications";

export const oauthRoutes = new Hono<{
  Bindings: Bindings;
  Variables: Variables;
}>();

/**
 * Generate a random hex string for CSRF state.
 */
function generateRandomState(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Extract a cookie by name from the Cookie header.
 */
function getCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * GET /api/oauth/google/login
 * Initiates the Google OAuth 2.0 flow with a state parameter for CSRF protection.
 */
oauthRoutes.get("/google/login", (c) => {
  const clientId = c.env.GOOGLE_CLIENT_ID;
  const redirectUri = c.env.GOOGLE_REDIRECT_URI;

  if (!clientId || !redirectUri) {
    return c.json(
      { error: "Google OAuth is not configured on this server" },
      500,
    );
  }

  const state = generateRandomState();
  const isHttps =
    c.req.url.startsWith("https://") ||
    c.env.CORS_ORIGIN?.startsWith("https://");
  const stateCookieFlags = isHttps
    ? "HttpOnly; Secure; SameSite=Lax; Path=/api/oauth; Max-Age=300"
    : "HttpOnly; SameSite=Lax; Path=/api/oauth; Max-Age=300";

  c.header("Set-Cookie", `oauth_state=${state}; ${stateCookieFlags}`);

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    access_type: "online",
    prompt: "select_account",
    state,
  });

  return c.redirect(
    `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
  );
});

/**
 * GET /api/oauth/google/callback
 * Handles Google OAuth callback, verifies state, exchanges code for user profile,
 * links or registers the user, and sets the JWT session cookie.
 */
oauthRoutes.get("/google/callback", async (c) => {
  const frontendOrigin = c.env.CORS_ORIGIN || "http://localhost:3000";
  const url = new URL(c.req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const errorParam = url.searchParams.get("error");

  const isHttps =
    c.req.url.startsWith("https://") ||
    c.env.CORS_ORIGIN?.startsWith("https://");
  const clearStateCookie = isHttps
    ? "oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/api/oauth; Max-Age=0"
    : "oauth_state=; HttpOnly; SameSite=Lax; Path=/api/oauth; Max-Age=0";

  // Check for Google error (e.g. user cancelled)
  if (errorParam) {
    c.header("Set-Cookie", clearStateCookie);
    return c.redirect(
      `${frontendOrigin}/?auth_error=${encodeURIComponent(errorParam)}`,
    );
  }

  // Validate CSRF state
  const cookieHeader = c.req.header("Cookie");
  const savedState = getCookie(cookieHeader, "oauth_state");

  if (!state || !savedState || state !== savedState) {
    c.header("Set-Cookie", clearStateCookie);
    return c.redirect(`${frontendOrigin}/?auth_error=csrf_state_mismatch`);
  }

  c.header("Set-Cookie", clearStateCookie);

  if (!code) {
    return c.redirect(`${frontendOrigin}/?auth_error=missing_code`);
  }

  const clientId = c.env.GOOGLE_CLIENT_ID;
  const clientSecret = c.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = c.env.GOOGLE_REDIRECT_URI;

  if (!clientId || !clientSecret || !redirectUri) {
    return c.redirect(`${frontendOrigin}/?auth_error=oauth_not_configured`);
  }

  // 1. Exchange authorization code for tokens
  let tokenData: { access_token?: string; id_token?: string };
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }).toString(),
    });

    if (!tokenRes.ok) {
      console.error("[OAuth] Token exchange failed:", await tokenRes.text());
      return c.redirect(`${frontendOrigin}/?auth_error=token_exchange_failed`);
    }

    tokenData = await tokenRes.json();
  } catch (err) {
    console.error("[OAuth] Token exchange exception:", err);
    return c.redirect(`${frontendOrigin}/?auth_error=token_exchange_failed`);
  }

  if (!tokenData.access_token) {
    return c.redirect(`${frontendOrigin}/?auth_error=invalid_token_response`);
  }

  // 2. Fetch user profile from Google UserInfo endpoint
  let profile: { sub: string; email: string; name?: string };
  try {
    const userinfoRes = await fetch(
      "https://www.googleapis.com/oauth2/v3/userinfo",
      {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      },
    );

    if (!userinfoRes.ok) {
      console.error("[OAuth] UserInfo fetch failed:", await userinfoRes.text());
      return c.redirect(`${frontendOrigin}/?auth_error=userinfo_fetch_failed`);
    }

    profile = await userinfoRes.json();
  } catch (err) {
    console.error("[OAuth] UserInfo fetch exception:", err);
    return c.redirect(`${frontendOrigin}/?auth_error=userinfo_fetch_failed`);
  }

  if (!profile.sub || !profile.email) {
    return c.redirect(`${frontendOrigin}/?auth_error=profile_incomplete`);
  }

  const db = c.env.DB;
  const email = profile.email.toLowerCase().trim();
  const name = profile.name?.trim() || email.split("@")[0];

  // 3. Check if this Google sub is already linked in OAuthAccounts
  const oauthRow = await db
    .prepare(
      "SELECT user_id FROM OAuthAccounts WHERE provider = 'google' AND provider_account_id = ?",
    )
    .bind(profile.sub)
    .first<{ user_id: string }>();

  let targetUserId: string;
  let targetUserEmail: string;
  let targetIsAdmin: number;

  if (oauthRow) {
    // Existing linked OAuth account
    const existingUser = await db
      .prepare(
        "SELECT id, email, is_admin, is_blocked FROM Users WHERE id = ?",
      )
      .bind(oauthRow.user_id)
      .first<{
        id: string;
        email: string;
        is_admin: number;
        is_blocked: number;
      }>();

    if (!existingUser) {
      return c.redirect(`${frontendOrigin}/?auth_error=user_not_found`);
    }

    if (existingUser.is_blocked) {
      return c.redirect(`${frontendOrigin}/?auth_error=account_blocked`);
    }

    targetUserId = existingUser.id;
    targetUserEmail = existingUser.email;
    targetIsAdmin = existingUser.is_admin;
  } else {
    // Check if an existing local account has this email
    const existingUser = await db
      .prepare(
        "SELECT id, email, is_admin, is_blocked FROM Users WHERE LOWER(email) = LOWER(?)",
      )
      .bind(email)
      .first<{
        id: string;
        email: string;
        is_admin: number;
        is_blocked: number;
      }>();

    if (existingUser) {
      // Link Google to existing user
      if (existingUser.is_blocked) {
        return c.redirect(`${frontendOrigin}/?auth_error=account_blocked`);
      }

      await db
        .prepare(
          "INSERT INTO OAuthAccounts (id, user_id, provider, provider_account_id, email) VALUES (?, ?, 'google', ?, ?)",
        )
        .bind(uuid(), existingUser.id, profile.sub, email)
        .run();

      targetUserId = existingUser.id;
      targetUserEmail = existingUser.email;
      targetIsAdmin = existingUser.is_admin;
    } else {
      // Create a brand new user
      const newUserId = uuid();

      // Check if this is the first user (will become admin)
      const userCount = await db
        .prepare("SELECT COUNT(*) as count FROM Users")
        .first<{ count: number }>();
      const isFirstUser = userCount?.count === 0;

      // Derive username from email prefix
      let rawUsername = email.split("@")[0].replace(/[^a-zA-Z0-9_.-]/g, "");
      if (rawUsername.length < 3) rawUsername = `user_${rawUsername}`;

      // Ensure username uniqueness
      const usernameExists = await db
        .prepare("SELECT id FROM Users WHERE username = ?")
        .bind(rawUsername)
        .first();

      const finalUsername = usernameExists
        ? `${rawUsername}.${Math.floor(1000 + Math.random() * 9000)}`
        : rawUsername;

      await db
        .prepare(
          "INSERT INTO Users (id, email, password_hash, name, username, is_approved, is_admin, is_blocked) VALUES (?, ?, 'OAUTH_ONLY_NO_PASSWORD', ?, ?, 1, ?, 0)",
        )
        .bind(
          newUserId,
          email,
          name,
          finalUsername,
          isFirstUser ? 1 : 0,
        )
        .run();

      await db
        .prepare(
          "INSERT INTO OAuthAccounts (id, user_id, provider, provider_account_id, email) VALUES (?, ?, 'google', ?, ?)",
        )
        .bind(uuid(), newUserId, profile.sub, email)
        .run();

      c.executionCtx?.waitUntil
        ? c.executionCtx.waitUntil(
            sendWelcomeNotification(c.env, { name, email }),
          )
        : sendWelcomeNotification(c.env, { name, email }).catch((err) =>
            console.error("[EMAIL] OAuth welcome dispatch error:", err),
          );

      targetUserId = newUserId;
      targetUserEmail = email;
      targetIsAdmin = isFirstUser ? 1 : 0;
    }
  }

  // 4. Create and issue JWT cookie
  const token = await createJwt(
    { userId: targetUserId, email: targetUserEmail, isAdmin: targetIsAdmin },
    c.env.JWT_SECRET,
  );

  const authCookieFlags = isHttps
    ? "HttpOnly; Secure; SameSite=None; Path=/; Max-Age=86400"
    : "HttpOnly; SameSite=Lax; Path=/; Max-Age=86400";

  c.header("Set-Cookie", `auth_token=${token}; ${authCookieFlags}`);

  return c.redirect(`${frontendOrigin}/?token=${token}`);
});
