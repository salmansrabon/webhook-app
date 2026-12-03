# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install
npx prisma generate && npx prisma db push   # create/sync prisma/webhookdb.db (setup-db.bat is the Windows equivalent)
npx tsx scripts/seed.ts                     # seed admin user (admin / admin123)
npm run dev                                 # next dev --turbopack on PORT=3010
npm run build                               # next build --turbopack
npm start                                   # production server on PORT=3010
npm run lint                                # eslint (flat config, next/core-web-vitals + next/typescript)
npx tsc --noEmit                            # typecheck; tsconfig is noEmit-only
```

No test framework is set up, so there is no test command to run a single test.

`.env` is gitignored and not present in a fresh clone. Prisma reads `DATABASE_URL` (for example `DATABASE_URL="file:./webhookdb.db"`, relative to `prisma/`), and NextAuth needs `NEXTAUTH_SECRET` plus `NEXTAUTH_URL=http://localhost:3010` in non-dev use. `WEBHOOK_PUBLIC_URL` (falling back to `NEXTAUTH_URL`) is optional but controls what host/port gets stored as the `Endpoint.url` key — see below.

## Architecture

Next.js 15 App Router, React 19, Tailwind v4 (PostCSS plugin, no tailwind config file), Prisma over SQLite, NextAuth v4 credentials provider. Path alias `@/*` maps to the repo root.

Data model (`prisma/schema.prisma`): `User` (username + bcrypt hash), `Endpoint` (unique `url`), `Request` (belongs to an endpoint, cascade delete). `headers`, `body`, and `response` are stored as JSON strings, so both writers and readers must `JSON.stringify` / `JSON.parse` them; `app/dashboard/page.tsx` parses them for display.

Prisma access goes through the singleton in `lib/prisma.ts`, which caches the client on `globalThis` outside production to survive dev hot reloads. Import `prisma` from there rather than constructing a `PrismaClient`.

### Webhook capture and live updates

`app/api/webhook/route.ts` accepts GET and POST from anyone, finds-or-creates an `Endpoint` keyed on `publicWebhookUrl(request)` (not the raw `request.url`), writes a `Request` row, and echoes the parsed body back. `publicWebhookUrl` prefers `WEBHOOK_PUBLIC_URL`/`NEXTAUTH_URL`, then falls back to the `x-forwarded-proto`/`x-forwarded-host`/`host` headers, then the raw request URL — this matters behind a reverse proxy, where `request.url` would otherwise key endpoints on an internal host/port callers never see. Differing query strings still produce separate `Endpoint` rows either way.

Real-time delivery uses Server-Sent Events. `app/api/events/route.ts` holds a module-level `Set<ReadableStreamDefaultController>` of connected clients and exports a non-handler `broadcast()` that the webhook route imports directly. Two consequences to keep in mind before changing this area:

- The client set lives in one process's memory. Multiple workers, or a serverless deploy, break broadcast delivery. Moving to a shared channel (Redis pub/sub, a polling fallback, or a long-lived custom server) is the real fix.
- Exporting `broadcast` from a route file is not a standard App Router pattern and couples the two routes. If it is extracted, it belongs in `lib/`, not in a route module.

The dashboard's `EventSource` handler (`app/dashboard/page.tsx`) does not add rows from the event payload; on `onmessage` it refetches `/api/requests` and re-selects the newest item, keeping the user's selection when they are not on the latest. `onerror` falls back to a 2s polling interval, and `onopen`/`onmessage` call `stopPolling()` to clear it once SSE is healthy again — preserve that pairing if you touch this effect, since it's what stops the interval from leaking on reconnect.

`/api/requests` paginates with a Prisma cursor (`?cursor=<id>&limit=`, default 50, max 200, ordered by `id desc`); the dashboard tracks `nextCursorRef` and fetches the next page on scroll. Keep server and client in sync if you change the page size or ordering.

### Auth

`middleware.ts` wraps `withAuth` and matches only `/dashboard/:path*`. `/api/webhook` is intentionally public. The remaining API routes (`/api/requests`, `/api/requests/[id]` DELETE, `/api/endpoints`, `/api/events`) are unauthenticated and reachable without a session; treat that as a known gap, not as intended design, when touching them.

`authOptions` is exported from `app/api/auth/[...nextauth]/route.ts` and uses the JWT session strategy with `/login` as the sign-in page. `app/page.tsx` is a client component that redirects to `/dashboard` or `/login` based on session state.

## README accuracy

`README.md` is stale in ways that will mislead: it still documents an `x-webhook-secret` header and a 403 without it (that validation was removed in 3f2fe04), it says port 3000 while the scripts use 3010, and its opening paragraph is garbled with a duplicated "Webhook Endpoint" section. Prefer this file over the README, and fix the README if you touch it.
