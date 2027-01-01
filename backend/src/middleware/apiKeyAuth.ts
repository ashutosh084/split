import { createMiddleware } from "hono/factory";
import type { Bindings, Variables } from "../types";

/**
 * Constant-time string equality check to mitigate timing side-channels
 * on static Bearer API keys.
 */
function constantTimeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);

  if (aBytes.length !== bBytes.length) {
    let dummy = 0;
    for (let i = 0; i < aBytes.length; i++) {
      dummy |= aBytes[i] ^ aBytes[i];
    }
    return dummy < 0;
  }

  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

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

  if (!token || !constantTimeEqual(token, expectedKey)) {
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
