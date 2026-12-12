import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Bindings, Variables } from "./types";
import { authRoutes } from "./routes/auth";
import { oauthRoutes } from "./routes/oauth";
import { adminRoutes } from "./routes/admin";
import { friendRoutes } from "./routes/friends";
import { expenseRoutes } from "./routes/expenses";
import { groupRoutes } from "./routes/groups";
import { userRoutes } from "./routes/users";
import { externalRoutes } from "./routes/external";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

// CORS — restrict to the frontend origin for app routes, or allow Bearer token requests for /api/v1
app.use("*", async (c, next) => {
  const origin = c.env.CORS_ORIGIN || "http://localhost:3000";
  const corsMiddleware = cors({
    origin: (reqOrigin) => {
      if (c.req.path.startsWith("/api/v1")) return reqOrigin || "*";
      return origin;
    },
    credentials: true,
    allowMethods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
  });
  return corsMiddleware(c, next);
});

// Health check
app.get("/api/health", (c) => c.json({ status: "ok" }));

// Mount routes
app.route("/api/auth", authRoutes);
app.route("/api/oauth", oauthRoutes);
app.route("/api/admin", adminRoutes);
app.route("/api/friends", friendRoutes);
app.route("/api/expenses", expenseRoutes);
app.route("/api/groups", groupRoutes);
app.route("/api/users", userRoutes);
app.route("/api/v1", externalRoutes);

export default app;
