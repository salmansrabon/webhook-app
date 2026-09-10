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

`.env` is gitignored and not present in a fresh clone. Prisma reads `DATABASE_URL` (for example `DATABASE_URL="file:./webhookdb.db"`, relative to `prisma/`), and NextAuth needs `NEXTAUTH_SECRET` plus `NEXTAUTH_URL=http://localhost:3010` in non-dev use.

## Architecture

Next.js 15 App Router, React 19, Tailwind v4 (PostCSS plugin, no tailwind config file), Prisma over SQLite, NextAuth v4 credentials provider. Path alias `@/*` maps to the repo root.

Data model (`prisma/schema.prisma`): `User` (username + bcrypt hash), `Endpoint` (unique `url`), `Request` (belongs to an endpoint, cascade delete). `headers`, `body`, and `response` are stored as JSON strings, so both writers and readers must `JSON.stringify` / `JSON.parse` them; `app/dashboard/page.tsx` parses them for display.

Prisma access goes through the singleton in `lib/prisma.ts`, which caches the client on `globalThis` outside production to survive dev hot reloads. Import `prisma` from there rather than constructing a `PrismaClient`.

### Webhook capture and live updates

`app/api/webhook/route.ts` accepts GET and POST from anyone, upserts an `Endpoint` keyed on the full `request.url`, writes a `Request` row, and echoes the parsed body back. Because the key is the full URL, differing query strings produce separate `Endpoint` rows.

Real-time delivery uses Server-Sent Events. `app/api/events/route.ts` holds a module-level `Set<ReadableStreamDefaultController>` of connected clients and exports a non-handler `broadcast()` that the webhook route imports directly. Two consequences to keep in mind before changing this area:

- The client set lives in one process's memory. Multiple workers, or a serverless deploy, break broadcast delivery. Moving to a shared channel (Redis pub/sub, a polling fallback, or a long-lived custom server) is the real fix.
- Exporting `broadcast` from a route file is not a standard App Router pattern and couples the two routes. If it is extracted, it belongs in `lib/`, not in a route module.

The dashboard's `EventSource` handler does not add rows from the event payload; it refetches `/api/requests` and re-selects the newest item, keeping the user's selection when they are not on the latest. Its `onerror` branch starts a 2s polling interval but returns the cleanup function into nothing, so that interval leaks — fix it there rather than working around it.

### Auth

`middleware.ts` wraps `withAuth` and matches only `/dashboard/:path*`. `/api/webhook` is intentionally public. The remaining API routes (`/api/requests`, `/api/requests/[id]` DELETE, `/api/endpoints`, `/api/events`) are unauthenticated and reachable without a session; treat that as a known gap, not as intended design, when touching them.

`authOptions` is exported from `app/api/auth/[...nextauth]/route.ts` and uses the JWT session strategy with `/login` as the sign-in page. `app/page.tsx` is a client component that redirects to `/dashboard` or `/login` based on session state.

## README accuracy

`README.md` is stale in ways that will mislead: it still documents an `x-webhook-secret` header and a 403 without it (that validation was removed in 3f2fe04), it says port 3000 while the scripts use 3010, and its opening paragraph is garbled with a duplicated "Webhook Endpoint" section. Prefer this file over the README, and fix the README if you touch it.
