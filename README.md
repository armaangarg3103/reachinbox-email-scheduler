# ReachInbox Email Scheduler

Production-grade email scheduler + dashboard: Express + BullMQ + Redis + Postgres (Prisma) + Elasticsearch on the backend, Next.js on the frontend. Deeper design notes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Recording plan: [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md).

## Prerequisites

- Node 20.12+ and npm
- Docker (Postgres 16, Redis 7 with AOF, Elasticsearch 8)
- A Google Cloud project (OAuth client), a Slack app, and internet access (Ethereal accounts are created on demand)
- A tunnel tool (`cloudflared` or `ngrok`) for the Slack OAuth callback

## Run it

```bash
docker compose up -d --wait          # Postgres, Redis, Elasticsearch

cd backend
cp .env.example .env                 # fill in the Google / Slack credentials and the two secrets
npm install
npm run db:migrate                   # prisma migrate deploy
npm run db:seed                      # optional: demo user + 3 Ethereal senders
npm run dev                          # API on :4000        (GET /health)
npm run dev:worker                   # worker, in a second terminal

cd ../frontend
cp .env.example .env.local
npm install
npm run dev                          # http://localhost:3000
```

Bull Board (live queue) is at `http://localhost:4000/admin/queues` and needs a logged-in session; the dashboard sidebar links to it.

Tests and checks: `cd backend && npm run typecheck && npm test` (needs the docker services running). Proof scripts: see [Proving the guarantees](#proving-the-guarantees).

## Setup guides

### Ethereal (SMTP)

No signup. A sender is an Ethereal account that the backend creates for you: `npm run db:seed` makes three, and in the compose modal choosing "new sender" creates one more (`POST /api/senders`). The SMTP password is stored AES-256-GCM encrypted (`SENDER_SECRET_KEY`). Every sent email logs an Ethereal preview URL (`email sent` log line in the worker); open it to see the message. Nothing is delivered to a real inbox.

### Google OAuth

Google Cloud Console → APIs & Services → Credentials → Create OAuth client ID (Web application). Add the authorized redirect URI `http://localhost:4000/auth/google/callback` (that is, `BACKEND_PUBLIC_URL/auth/google/callback`) and put the client id and secret in `backend/.env`. While the OAuth consent screen is in Testing, add your Google account as a test user.

### Slack app

Slack only redirects to HTTPS, so expose the backend with a tunnel:

```bash
cloudflared tunnel --url http://localhost:4000      # or: ngrok http 4000
```

1. api.slack.com/apps → Create New App → From scratch.
2. OAuth & Permissions → Scopes: add the bot-less **`incoming-webhook`** scope. Redirect URL: `https://<tunnel>/api/slack/callback`.
3. Copy the Client ID and Secret into `backend/.env` (`SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`).
4. Set `BACKEND_PUBLIC_URL` to the tunnel URL and restart the API. Also set `GOOGLE_CALLBACK_URL=http://localhost:4000/auth/google/callback` so the login cookie still lands on localhost (the same host as the frontend).
5. In the dashboard click **Connect Slack**, pick a channel, done.

The callback arrives on the tunnel domain, where the localhost session cookie is not sent. So `/api/slack/connect` stores a one-time `state → userId` in Redis (10 min TTL, `GETDEL` on use) and the callback identifies the user from that.

## Environment variables

Backend (`backend/.env`, validated with zod in `backend/src/config.ts`):

| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | `production` makes the session cookie `secure` |
| `PORT` | `4000` | API port |
| `DATABASE_URL` | required | Postgres connection |
| `REDIS_URL` | required | BullMQ, rate-limit ledger, locks, sessions, Slack state |
| `ELASTIC_URL` | required | Elasticsearch |
| `ELASTIC_INDEX` | `emails` | Index name (tests use `emails_test`) |
| `WORKER_CONCURRENCY` | `5` | Jobs a worker processes in parallel |
| `MIN_DELAY_BETWEEN_EMAILS_MS` | `2000` | Minimum gap between two sends from one sender |
| `MAX_EMAILS_PER_HOUR_PER_SENDER` | `200` | Hard hourly cap per sender (a campaign can set a lower one) |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | required | Google OAuth client |
| `GOOGLE_CALLBACK_URL` | `BACKEND_PUBLIC_URL/auth/google/callback` | Override while `BACKEND_PUBLIC_URL` is a tunnel |
| `SLACK_CLIENT_ID` / `SLACK_CLIENT_SECRET` | required | Slack app |
| `SESSION_SECRET` | required, 32+ chars | Signs the `sid` cookie |
| `SENDER_SECRET_KEY` | required, 64 hex | Encrypts sender SMTP passwords at rest |
| `FRONTEND_URL` | required | CORS origin and post-login redirect |
| `BACKEND_PUBLIC_URL` | required | Builds OAuth redirect URIs |

Frontend (`frontend/.env.local`): `NEXT_PUBLIC_BACKEND_URL` (default `http://localhost:4000`).

## Architecture

```
Next.js ──cookie──▶ Express API ──▶ Postgres (source of truth)
                       │  │ └────▶ Elasticsearch (search copy)
                       │  └──────▶ Redis ◀── BullMQ worker(s) ──▶ SMTP (Ethereal) / Slack webhook
                       └ Bull Board
```

- **Scheduling.** `POST /api/campaigns` writes the campaign and one `Email` row per recipient in a single transaction, then adds one BullMQ **delayed job** per email (`delay = scheduledAt − now`, `jobId` = email id). There is no cron, interval or polling scheduler anywhere; Redis wakes jobs up.
- **Restart persistence.** Delayed jobs live in Redis with AOF (`appendfsync everysec`), so pending emails survive a restart. Boot-time reconciliation re-adds any `scheduled` / `rate_limited_delayed` email whose job is missing (for example a crash between the DB commit and the enqueue); re-adding is a no-op when the job exists. Nothing is re-sent because sent emails are never touched.
- **Idempotency.** `jobId` = email id; the worker skips `sent`/`failed` rows; it takes `SET lock:email:{id} NX PX 60000` (released by compare-and-delete); and the DB claim `scheduled|rate_limited_delayed → processing` is a conditional `updateMany`, so a second worker gets `count = 0`.
- **Rate limiting (Redis, so it holds across workers).**
  - *Hourly cap:* a Lua script keeps a set of sent email ids per sender per UTC hour (`sent:{sender}:{hour}`) and admits an email only if the set has fewer than `min(campaign.hourlyLimit, MAX_EMAILS_PER_HOUR_PER_SENDER)` entries. Check-and-add is atomic, so parallel workers cannot overshoot. Default cap 200/hour/sender.
  - *Over the cap:* the email is never dropped or failed. It is marked `rate_limited_delayed`, and `moveToDelayed` (no attempt consumed) pushes it to the start of the next hour plus `(n−1) × gap`, where `n` comes from an atomic overflow counter (`overflow:{sender}:{hour+1}`). Overflow emails therefore get consecutive slots in the order they hit the limit.
  - *Minimum delay:* a second Lua script (`slot:{sender}`) hands out the next free send time per sender, at least `gap = max(campaign delay, MIN_DELAY_BETWEEN_EMAILS_MS)` apart (default **2 s between sends** from one sender). A job whose slot is in the future is delayed to it instead of sleeping in the worker.
  - *Concurrency:* `WORKER_CONCURRENCY` (default **5**) jobs per worker process; the Redis scripts keep the limits correct no matter how many workers run.
- **Slack.** Per-user OAuth (`incoming-webhook`) stores the webhook URL. When a sender first hits its hourly limit, `notifyRateLimitHit` posts one message per sender per hour (`SET slack:notified:{sender}:{hour} NX`), reading the connection fresh. No connection means a no-op; a revoked webhook (403/404/410) marks the connection inactive. It never throws into the send path.
- **Elasticsearch.** Every create and status change re-indexes the email from its Postgres row (fire-and-forget, failures are logged and never break sending). `GET /api/emails/search?q=&status=` runs a `multi_match` over recipient, subject and body, scoped to the logged-in user. `npm run es:reindex` rebuilds the index.
- **Crash during a send: at-most-once.** `processing` is set only immediately before the SMTP call. If the process dies mid-call, delivery is unknowable, so on restart that email is marked `failed` ("interrupted during send, delivery unknown") and is not resent. A possible duplicate is judged worse than a visible failure. Each message has a deterministic `Message-ID` (`<emailId@reachinbox.local>`).

## Proving the guarantees

Both scripts run from `backend/`, start their own worker/API and a local SMTP sink that counts deliveries per `Message-ID`, and clean up after themselves. Docker services must be up.

```bash
npm run load-test      # 1000 emails, 2 senders, cap 50/hour  (~2.5 min)
npm run restart-test   # kill -9 API + worker, restart, check on-time exactly-once (~4.5 min)
```

Results and the manual procedure: [scripts/restartTest.md](scripts/restartTest.md).

## Feature checklist

| Requirement | Status | Where |
|---|---|---|
| Schedule emails with BullMQ delayed jobs, no cron | Done | `campaigns/scheduleCampaign.ts` |
| Survives restarts, no re-send | Done (tested) | AOF Redis, `queue/reconcile.ts`, `scripts/restartTest.ts` |
| Never sent twice | Done (tested) | jobId + lock + conditional claim, `scripts/loadTest.ts` |
| Configurable concurrency / min delay / hourly cap | Done | `config.ts`, env table above |
| Limits in Redis, hold across workers | Done | Lua in `queue/rateLimit.ts` |
| Hourly limit reschedules, keeps order, never drops | Done (see trade-offs) | `queue/processEmail.ts` |
| Slack OAuth per user + message on limit hit | Done; real round trip needs your Slack app | `slack.ts` |
| No crash without Slack connected | Done (tested) | `slack.test.ts` |
| Elasticsearch index + search API | Done (tested) | `search.ts`, `routes/emails.ts` |
| Bull Board | Done | `/admin/queues`, behind login |
| Google OAuth login, session cookie | Done; real round trip needs your Google client | `auth.ts` |
| Dashboard: Scheduled / Sent tabs, search, compose with CSV, toasts, auto-refresh | Written; see trade-offs | `frontend/src` |
| Docker compose, `.env.example`, no secrets committed | Done | `docker-compose.yml`, `.env.example` files |

## Assumptions and trade-offs

- **Hour windows are UTC clock hours**, not a rolling hour. Simple and exact in Redis; a burst can straddle a boundary (200 at 10:59 and 200 at 11:00).
- **Overflow order is arrival order at the limit.** Emails of one campaign are picked up by up to `WORKER_CONCURRENCY` workers at once, so two neighbours can swap. The load test measures this honestly.
- **A job that waits for its slot across an hour boundary is counted again in the new hour.** Conservative: never over the limit, may under-use it.
- **At-most-once on crash** (above) instead of at-least-once.
- **Ethereal only**: sender SMTP host/port are configurable per sender in the DB, but the UI creates Ethereal senders.
- **Auth is Google-only**; the Figma's email/password form is intentionally dropped. Tests use an `x-test-user-id` header honoured only when `NODE_ENV=test`.
- **Elasticsearch is a best-effort copy**; Postgres is authoritative, and `es:reindex` repairs drift.
- **Real Google and Slack round trips** were not exercised in automated tests (they are stubbed); they need your credentials.
