# Saldo hosted website (Sites)

Saldo runs as a public website on Freebuff Sites (Cloudflare Workers, D1, Sign in with Freebuff). All expenses are added by hand. There is no AI service, no receipt scanning, no photo upload and no R2 storage.

- **Site name:** Saldo — Receipt Scanner (legacy name; the app is a manual expense tracker)
- **Site ID:** `3f6a2c1d-8b4e-4f7a-9c2d-5e1b7a9d4c62`
- **Production URL:** https://saldo-receipt-scanner-46zihu.freebuff.site
- **Preview URL:** https://saldo-receipt-scanner-46zihu-preview.freebuff.site
- **Manifest for Sites:** `../deploy.json` at the workspace root (points at the build output below)

## How it works

| Part | Where |
| --- | --- |
| App (static) | `public/` in the deployment: `index.html`, `styles.css`, `core.js`, `app.js` copied from the project root, plus `manifest.webmanifest`, `icon-192.png` and `icon-512.png` from `site/src/static/` (home-screen icon) |
| Worker | `dist/worker.js` — bundle of `site/src/worker.js` + `@freebuff/auth` + `core.js` |
| Tracker state | D1 binding `DB`, table `states(user_id, revision, updated_at, state_json)`, keyed by `user.sub`, optimistic locking with `baseRevision` (409 + current state on conflict, merged in the browser) |
| Sign-in | `@freebuff/auth` (OIDC, cookie session). Every `/api/*` request needs `getUser`; writes also need `isSameOriginRequest`. `/api/*` responses are `private, no-store`. `/api/status` returns `user.id` = `user.sub`; the browser keys its per-account local cache on that id |

Endpoints: `GET /api/status`, `GET/PUT /api/state`.

Limit: all of one user's tracker data is one D1 row, and D1 allows at most 2 MB per row. Saves larger than about 1.9 MB are refused with HTTP 413 and a clear message (export a JSON backup, then remove old entries). A save that fails because the connection is down is kept in the browser and retried on the next save, focus or `online` event.

Old data: states saved before this version are upgraded on read. The one-time catalog upgrade adds the new standard categories (toiletries, cosmetics, household, clothing, electronics, sports, education, gifts, pets) and keeps existing names, colours, budgets and custom categories. Legacy `receipts` records and `receiptId` links are dropped.

## Build

```bash
cd expense-tracker
npm install            # installs @freebuff/auth, esbuild and wrangler
npm run site:build     # or: node site/build.mjs
```

Outputs `site/dist/worker.js` and `site/public/`. Both are generated and ignored by git.

## Local development (Workerd)

```bash
npm run site:dev       # build + wrangler dev on http://localhost:8787
```

`site/wrangler.jsonc` uses local D1 (`saldo-site-local`); local data lives in `site/.wrangler/`. It also sets the development auth vars (`FREEBUFF_CLIENT_ID=d2d4759c-4a9a-4e3c-8347-32fcb35b958b`, `APP_ORIGIN=http://localhost:8787`) and a **local-only sign-in bypass**: `DEV_USER_SUB=dev-local-user`.

The bypass in `site/src/worker.js` works only when `APP_ORIGIN` is a loopback `http://localhost`/`http://127.0.0.1` URL **and** `DEV_USER_SUB` is set. Deployed environments get an `https://…freebuff.site` `APP_ORIGIN` and no `DEV_USER_SUB`, so the bypass is always off there. To test the signed-out flow locally, override it: `npx wrangler dev --config site/wrangler.jsonc --port 8787 --ip 127.0.0.1 --var 'DEV_USER_SUB:'`.

## Deploy (Sites)

1. Build: `node site/build.mjs`.
2. Deploy the manifest `deploy.json` at the workspace root with the Sites tool (`environment: "preview"` first, then `"production"`).
3. `sites_setup` already enabled auth and added D1 `DB` for both environments. Deploy injects `FREEBUFF_CLIENT_ID`, `FREEBUFF_ISSUER` and `APP_ORIGIN`.
4. Publish with `sites {action:"set_published"}` for the environment you want live, then check with `sites {action:"inspect"}`.

No secrets or optional variables are needed. If an old `GEMINI_API_KEY` or `BASETEN_API_KEY` secret still exists in Sites → Saldo → Secrets, delete it; the Worker does not read it.

## Auth IDs (for reference, not secret)

- Production auth client ID: `c3b61179-e190-4af6-bbdf-1a9ee931ec9c`, callback `https://saldo-receipt-scanner-46zihu.freebuff.site/auth/freebuff/callback`
- Preview: same client ID, `APP_ORIGIN=https://saldo-receipt-scanner-46zihu-preview.freebuff.site`
- Local dev: client ID `d2d4759c-4a9a-4e3c-8347-32fcb35b958b`, callback `http://localhost:8787/auth/freebuff/callback`
