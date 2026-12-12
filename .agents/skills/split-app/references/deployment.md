# Split — Deployment & Operations Guide

## ⚠️ Mandatory Deployment Rule: Explicit Confirmation Required

**NEVER execute production deployments automatically.** 
Before running `npx wrangler deploy`, `npx wrangler pages deploy`, `npm run db:remote`, or updating remote Cloudflare secrets, the agent **must ask the user for confirmation and list the changes being deployed**.

---

## 1. Environment Variables & Secrets Reference

| Variable | Target | Type | Purpose | Example / Value |
| :--- | :--- | :--- | :--- | :--- |
| `JWT_SECRET` | Backend | Cloudflare Secret | Secret key used to sign HS256 JWT auth tokens | Set via `npx wrangler secret put JWT_SECRET` |
| `CORS_ORIGIN` | Backend | `wrangler.toml` or Secret | Allowed origin for frontend requests | `https://split.pages.dev` or `http://localhost:3000` |
| `NEXT_PUBLIC_API_URL` | Frontend | `.env.local` / Build Var | Base URL for API calls | `https://split-api.<subdomain>.workers.dev` |

---

## 2. Deploying the Backend (Cloudflare Worker)

*(Requires user confirmation prior to execution)*

```bash
cd backend

# 1. Login to Cloudflare
npx wrangler login

# 2. Check or create D1 database (if first time)
npx wrangler d1 list
# If needed: npx wrangler d1 create split-db

# 3. Apply schema to remote D1
npm run db:remote

# 4. Set production secrets
npx wrangler secret put JWT_SECRET
npx wrangler secret put CORS_ORIGIN

# 5. Deploy the Worker
npm run deploy
```

---

## 3. Deploying the Frontend (Cloudflare Pages)

*(Requires user confirmation prior to execution)*

```bash
cd frontend

# 1. Ensure NEXT_PUBLIC_API_URL is configured
# In frontend/.env.local:
# NEXT_PUBLIC_API_URL=https://split-api.<your-worker>.workers.dev

# 2. Build the static export
npm run build

# 3. Deploy out directory to Pages
npx wrangler pages deploy out --project-name=split
```

---

## 4. Post-Deployment Verification Checklist

1. **Verify Backend Health**:
   ```bash
   curl https://split-api.<your-worker>.workers.dev/api/health
   # Expected: {"status":"ok"}
   ```
2. **First User Bootstrap**:
   - Navigate to your deployed Pages URL (`https://split.pages.dev`).
   - Register the primary user. Verify it receives instant `is_approved = 1` and `is_admin = 1`.
3. **CORS Validation**:
   - Open browser developer tools → Network tab.
   - Perform a login request and check for `Access-Control-Allow-Origin` and `Access-Control-Allow-Credentials: true`.
4. **Log Streaming**:
   - Run `npx wrangler tail` in `backend/` to monitor live incoming requests and debug any edge exceptions.
