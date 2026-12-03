---
name: pr-review
description: Use when reviewing a pull request against this webhook-app repo (Next.js 15 / Prisma / NextAuth webhook capture tool) — checks correctness, security exposure on the deliberately public vs. accidentally-unauth routes, JSON serialization of request/response fields, SSE/polling resource leaks, and Prisma singleton usage specific to this codebase.
---

# webhook-app PR review

Repo-specific checklist. Read `CLAUDE.md` at repo root first for full architecture context; this skill lists the failure modes worth flagging on a diff.

## Checklist

1. **Prisma access** — any new `new PrismaClient()` is a bug. Must import the singleton from `lib/prisma.ts`. Flag as correctness/bug.

2. **JSON fields** — `Endpoint.headers`/`body`/`response` on `Request` are stored as JSON strings. Any writer must `JSON.stringify`, any reader must `JSON.parse`. A PR that writes a field one way and reads it the other (or passes an object straight to Prisma without stringifying) is a bug.

3. **Unauthenticated routes** — `middleware.ts` only guards `/dashboard/:path*`. `/api/webhook` is intentionally public. `/api/requests`, `/api/requests/[id]` (DELETE), `/api/endpoints`, `/api/events` are *unintentionally* unauthenticated — a known gap, not a design choice. If a PR adds a new API route, or adds data exposure/deletion to one of these existing ones, flag the missing auth check explicitly (don't treat the existing gap as precedent that excuses new exposure).

4. **Endpoint keying** — `Endpoint` is upserted on the full `request.url`, so differing query strings create separate `Endpoint` rows. If a PR changes this keying or normalizes the URL, confirm that's intentional (it changes how endpoints get grouped) and not an accidental behavior change.

5. **SSE broadcast (`app/api/events/route.ts`)** — the connected-clients `Set<ReadableStreamDefaultController>` is module-level, in-process memory. Any change here that assumes delivery works across multiple workers/instances, or a serverless deploy, is broken by construction — flag it rather than approving silently. Also flag if `broadcast()` gets exported from a route file into more call sites without moving it to `lib/` first (route-to-route imports are already a known wart; don't let it spread).

6. **EventSource / polling cleanup (dashboard)** — the dashboard's SSE `onerror` handler starts a polling `setInterval` fallback. Any new timer, interval, or subscription added in client components must have its cleanup actually wired into the `useEffect` return (or equivalent) — look for a `return` that doesn't return the teardown function. This exact leak shape already exists once in this codebase; don't let a PR add a second instance of it.

7. **No test suite** — there is no test framework configured. Don't request "add a unit test" as a blocking ask; instead ask for a manual verification note (commands run, screenshot, or curl output) when the change affects request handling or the dashboard.

8. **README drift** — `README.md` is known stale (wrong port, a removed `x-webhook-secret` header check, a garbled intro section). If a PR touches `README.md`, check whether it's fixing or further entrenching that drift; if a PR changes the webhook route's public contract or auth behavior and doesn't touch the README, flag the doc as now further out of sync.

## Output

Post one PR comment. Group findings by severity (bug / security / nit), each with a one-line pointer to file:line and the concrete failure scenario — not just "this looks wrong." If nothing in the checklist applies and the diff is clean, say so briefly; don't manufacture nits to look thorough.
