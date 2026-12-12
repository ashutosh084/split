import type { JwtPayload } from "./utils/jwt";

/**
 * Shared Hono bindings and variables for the Split API.
 */

export type Bindings = {
  DB: D1Database;
  JWT_SECRET: string;
  CORS_ORIGIN: string;
  GEMINI_API_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REDIRECT_URI?: string;
  ZEPTOMAIL_API_KEY?: string;
  ZEPTOMAIL_FROM_ADDRESS?: string;
  ZEPTOMAIL_API_URL?: string;
  THIRD_PARTY_API_KEY?: string;
};

export type Variables = {
  user: JwtPayload;
};
