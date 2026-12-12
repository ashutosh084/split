import { createMiddleware } from "hono/factory";
import type { Bindings, Variables } from "../types";

/**
 * Middleware for authenticating third-party / external API calls
 * using a static secret Bearer token configured in Cloudflare environment bindings.
 */
export const apiKeyAuth = createMiddleware<{
  Bindings: Bindings;
  Variables: Variables;
}>(async (c, next) => {
  const authHeader = c.req.header("Authorization");
  const expectedKey = c.env.THIRD_PARTY_API_KEY;

  if (!expectedKey) {
    return c.json(
      { error: "API key authentication is not configured on the server." },
      500,
    );
  }

  const token = authHeader?.replace(/^Bearer\s+/i, "").trim();

  if (!token || token !== expectedKey) {
    return c.json(
      {
        error:
          "Unauthorized: Missing or invalid API key in Authorization header. Expected 'Authorization: Bearer <API_KEY>'.",
      },
      401,
    );
  }

  await next();
});
