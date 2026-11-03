# Architecture

Email scheduler + dashboard. Postgres is the source of truth, Redis holds the job queue and the rate-limit ledger, and Elasticsearch is a search index that can be rebuilt from Postgres.

## 1. Components

```mermaid
flowchart LR
  subgraph Browser
    FE[Next.js app<br/>App Router + Tailwind]
  end

  subgraph Backend
    API[Express API<br/>auth, campaigns, search<br/>Bull Board at /admin/queues]
    W[Worker process<br/>BullMQ Worker x N]
  end

  PG[(PostgreSQL<br/>Prisma)]
  R[(Redis<br/>AOF on, noeviction)]
  ES[(Elasticsearch)]
  SMTP[Ethereal SMTP]
  SL[Slack<br/>OAuth v2 + incoming webhook]
  G[Google OAuth]

  FE -- REST + httpOnly session cookie --> API
  API -- OAuth code exchange --> G
  API -- OAuth code exchange --> SL
  API -- users, campaigns, emails --> PG
  API -- reserve slots, add delayed jobs --> R
  API -- search --> ES
  API -- limit-hit alert --> SL

  W -- consume jobs, send guard, locks --> R
  W -- status updates --> PG
  W -- index status --> ES
  W -- send --> SMTP
  W -- limit-hit alert --> SL
```

| Process | Responsibility |
|---|---|
| **api** | Google login, Slack connect, sender CRUD, campaign scheduling (including slot reservation), email list/search, Bull Board. Never sends mail. |
| **worker** | Separate Node entrypoint, same codebase. Runs reconciliation once at boot, then the BullMQ `Worker` (concurrency from env). Sends mail and posts safety-net Slack alerts. Can run as several replicas. |
| **postgres** | Users, connections, senders, campaigns, emails. |
| **redis** | The BullMQ `emails` queue (delayed jobs), the per-sender slot ledger, the per-hour sent sets, send locks, Slack dedupe keys, OAuth `state` values. |
| **elasticsearch** | One `emails` index for full-text search across subject, body and recipient. |

docker-compose runs `postgres`, `redis` (`--appendonly yes --appendfsync everysec --maxmemory-policy noeviction`; BullMQ requires `noeviction`), `elasticsearch` (single-node, security off for local dev), `api`, `worker` and `frontend`.

**Auth.** The backend owns Google OAuth: `/auth/google` redirects to Google, and `/auth/google/callback` exchanges the code with `google-auth-library`, verifies the ID token, upserts the `User`, and sets a signed httpOnly `SameSite=Lax` cookie. The frontend calls the API with `credentials: "include"`. Bull Board is mounted behind the same auth middleware.

## 2. Data model (Prisma)

```prisma
model User {
  id         String           @id @default(uuid())
  googleId   String           @unique
  name       String
  email      String           @unique
  avatarUrl  String?
  createdAt  DateTime         @default(now())
  slack      SlackConnection?
  senders    Sender[]
  campaigns  Campaign[]
}

model SlackConnection {
  id         String   @id @default(uuid())
  userId     String   @unique
  user       User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  webhookUrl String   // secret: never returned to the frontend
  teamName   String
  channel    String
  createdAt  DateTime @default(now())
}

model Sender {
  id                String     @id @default(uuid())
  userId            String
  user              User       @relation(fields: [userId], references: [id], onDelete: Cascade)
  name              String
  fromEmail         String
  smtpHost          String     @default("smtp.ethereal.email")
  smtpPort          Int        @default(587)
  smtpUser          String
  smtpPassEncrypted String     // AES-256-GCM with SENDER_SECRET_KEY
  createdAt         DateTime   @default(now())
  campaigns         Campaign[]
  @@index([userId])
}

model Campaign {
  id             String   @id @default(uuid())
  userId         String
  user           User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  senderId       String
  sender         Sender   @relation(fields: [senderId], references: [id])
  subject        String
  body           String
  startTime      DateTime
  delayBetweenMs Int
  hourlyLimit    Int
  createdAt      DateTime @default(now())
  emails         Email[]
  @@index([userId])
}

enum EmailStatus {
  scheduled
  processing
  sent
  failed
  rate_limited_delayed
}

model Email {
  id          String      @id            // uuid generated in app, also the BullMQ jobId
  campaignId  String
  campaign    Campaign    @relation(fields: [campaignId], references: [id], onDelete: Cascade)
  sequence    Int                         // index in campaign; the order emails are reserved in
  recipient   String
  scheduledAt DateTime                    // the reserved slot (actual planned send time)
  status      EmailStatus @default(scheduled)
  sentAt      DateTime?
  error       String?
  messageId   String?
  attempts    Int         @default(0)
  @@unique([campaignId, sequence])
  @@index([status, scheduledAt])          // reconciliation scan
}
```

Email ids are `crypto.randomUUID()` values created in the app before insert, so the API knows every jobId without a second query. BullMQ rejects digit-only ids and ids containing `:`, and UUIDs avoid both.

## 3. Scheduling flow

`POST /api/campaigns` (zod-validated: subject, body, `startTime` in the future, `delayBetweenMs >= 0`, `hourlyLimit >= 1`, a `senderId` the user owns, 1..N valid recipient emails).

Effective values for the campaign:
- `limit = min(campaign.hourlyLimit, MAX_EMAILS_PER_HOUR_PER_SENDER)`
- `gap = max(campaign.delayBetweenMs, MIN_DELAY_BETWEEN_EMAILS_MS)`, where config requires `MIN_DELAY_BETWEEN_EMAILS_MS >= 1` so that no two slots for a sender are equal.

Steps:
1. For each recipient `i` in input order: `id = randomUUID()`, `dueAt = startTime + i * delayBetweenMs`.
2. **Reserve slots in sequence order.** Call `allocateSlots` (§5) in chunks of 500 due times, awaiting each chunk before sending the next. The result is one slot per email, plus the list of hour windows that turned out to be full.
3. In one `prisma.$transaction`: create the `Campaign`, then `email.createMany` in chunks of 1000 rows (`sequence = i`, `scheduledAt = slot`, `status = rate_limited_delayed` if the slot's hour is later than `dueAt`'s hour, otherwise `scheduled`).
4. After commit: `queue.addBulk` in chunks of 500, each job `{ name: "send", data: { emailId }, opts: { jobId: email.id, delay: slot - now, attempts: 3, backoff: { type: "exponential", delay: 30000 }, removeOnComplete: true, removeOnFail: 1000 } }`.
5. For each full hour returned in step 2, send a Slack alert (§8, deduped). This runs without blocking the response, inside `try/catch`.
6. Bulk-index the emails into Elasticsearch. This is best-effort: a failure is logged and never fails the request.
7. Return `201` with the campaign id, the email count, and how many emails were pushed to later hours.

Failure cases:
- **The transaction fails after step 2:** the reserved slots are wasted. Capacity is undercounted (fewer sends fit in the hour), never overcounted.
- **The API crashes between step 3 and step 4:** the rows exist with their slots, and boot reconciliation (§4) enqueues them.
- **A step-4 retry or reconciliation re-adds jobs:** this is a no-op, because BullMQ ignores a job whose `jobId` already exists.

## 4. Restart story and crash handling

Two layers:

1. **Redis persistence.** Delayed jobs are entries in Redis sorted sets keyed by an absolute timestamp. With AOF (`appendfsync everysec`), a restart of Redis, the API or the worker loses at most about 1 s of Redis writes, and delayed jobs fire at their original times.
2. **Boot reconciliation.** It runs once at worker boot, before `worker.run()` (`autorun: false`). It is not a timer. It is guarded by `SET reconcile:lock NX PX 300000`, so when several replicas boot together, only one of them reconciles. The others start working right away; they are protected by the late-job guard below.
   - **Stuck sends:** rows in `processing` whose send lock `lock:email:{id}` is absent are marked `failed` with `error = "interrupted during send, delivery unknown"`. A row whose lock is still held belongs to a live worker that is mid-send, so it is left alone.
   - **Overdue sends are re-slotted, not released all at once.** Rows in `scheduled` or `rate_limited_delayed` with `scheduledAt < now` are paged in `(scheduledAt, sequence)` order, 500 at a time. Each run of rows from the same campaign goes through `allocateSlots` with every due time set to `now`, using that campaign's `gap` and `limit`. That gives them fresh, strictly increasing slots that respect the minimum gap and the hourly limit, in their original order. Then for each row:
     - `scheduledAt` is updated to the new slot, and the status becomes `rate_limited_delayed` if the slot is in a later hour.
     - The job is moved to that slot: `job.changeDelay(slot - now)` if it is still delayed; `job.remove()` + `add` if it is waiting; skipped if it is active, because the send guard and lock handle it; `add` if it is missing.
   - **Future sends:** the remaining `scheduled` and `rate_limited_delayed` rows go through `queue.addBulk` with `jobId = email.id` and `delay = scheduledAt - now`. A job that still exists is a no-op; a missing job is re-created at its reserved slot.
   - Rows in `sent` or `failed` are never selected, so nothing that finished is re-sent.

   **Late-job guard (backup).** When a job starts more than `max(gap, 5 s)` after its `scheduledAt`, for example while a replica that skipped reconciliation is draining a backlog, the worker re-slots it through `allocateSlots([now])` and moves it to delayed instead of sending it. So an overdue burst never bypasses the minimum gap or the hourly limit. Reconciliation remains the main path, because it re-slots in exact `sequence` order, while the guard sees jobs in pickup order.

**Worker processor:**

```
process(job, token):
  email = load email + campaign + sender
  if missing or status in (sent, failed): return                  # already finished
  if not SET lock:email:{id} <token> NX PX 60000:                   # another worker holds it
      job.moveToDelayed(now + 5000, token); throw DelayedError
  try:
    if email.status == processing:                                  # the previous holder died mid-send
        mark failed "interrupted during send, delivery unknown"; return
    if now - email.scheduledAt > max(gap, 5000):                    # late-job guard
        slot = allocateSlots(senderId, [now]); update scheduledAt
        job.moveToDelayed(slot, token); throw DelayedError
    sent = sendGuard(senderId, hour(now), email.id, limit)          # safety net, §5
    if sent == limit: alert Slack "limit reached at send time" (§8)
    if sent == 0:
        slot, fullHours = allocateSlots(senderId, [now])
        update email: scheduledAt = slot, status = rate_limited_delayed
        alert Slack for fullHours (§8)
        job.moveToDelayed(slot, token); throw DelayedError
    n = updateMany(id, status in (scheduled, rate_limited_delayed) -> processing, attempts++)
    if n == 0: return                                               # lost a race
    info = smtp.sendMail(..., messageId: <{email.id}@reachinbox.local>)   # immediately after
    update email: sent, sentAt, messageId; ES partial update
  catch SMTP error:
    update email: status = scheduled (or failed on the last attempt), error = message
    rethrow                                                         # BullMQ retries with backoff
  finally:
    release lock (compare-and-delete Lua)
```

`processing` is set **only** immediately before `sendMail`. So a row is `processing` only while an SMTP call might be in flight, and every other crash point leaves the row `scheduled` or `rate_limited_delayed`, which retries normally. Nodemailer's connection, greeting and socket timeouts (about 20 s) are kept below the 60 s lock TTL, so a live send always finishes or errors before its lock can expire.

**Trade-off (also in the README):** exactly-once delivery over SMTP is impossible. If the process dies after the SMTP server accepted the message but before the row was marked `sent`, we can't tell whether it was delivered. We choose **at-most-once**: the row becomes `failed` ("interrupted during send, delivery unknown") and is never resent automatically. The deterministic Message-ID lets receivers detect duplicates if someone resends by hand.

## 5. Hourly limit: slot allocator + send-time safety net

There are two Redis structures, each used by one Lua script:

| Key | Holds | Written by |
|---|---|---|
| `slot:{senderId}` | The next free send time (ms) | `allocateSlots` |
| `ratelimit:{senderId}:{epochHour}` | How many slots have been **reserved** in that hour | `allocateSlots` |
| `sent:{senderId}:{epochHour}` | The SET of email ids **sent** in that hour | `sendGuard` |

`epochHour = floor(ms / 3600000)`, which is the same window as `yyyyMMddHH` in UTC.

**`allocateSlots`** is one atomic call per chunk. It is used at schedule time and on the safety-net path:

```lua
-- KEYS[1] = slot:{senderId}
-- ARGV[1] = senderId, ARGV[2] = nowMs, ARGV[3] = gapMs, ARGV[4] = limit, ARGV[5..] = due times in sequence order
-- Returns { slot_1 .. slot_n, -1, fullHour_1 .. fullHour_k }
local now, gap, limit = tonumber(ARGV[2]), tonumber(ARGV[3]), tonumber(ARGV[4])
local nextFree = tonumber(redis.call('GET', KEYS[1]) or '0')
local out, full, seen = {}, {}, {}
for i = 5, #ARGV do
  local slot = math.max(tonumber(ARGV[i]), nextFree, now)
  while true do
    local hour = math.floor(slot / 3600000)
    local key = 'ratelimit:' .. ARGV[1] .. ':' .. hour
    if tonumber(redis.call('GET', key) or '0') < limit then
      redis.call('INCR', key)
      redis.call('EXPIRE', key, math.ceil((hour + 2) * 3600 - now / 1000))
      break
    end
    if not seen[hour] then seen[hour] = true; full[#full + 1] = hour end
    slot = (hour + 1) * 3600000          -- window full: first ms of the next hour
  end
  out[#out + 1] = slot
  nextFree = slot + gap
end
redis.call('SET', KEYS[1], nextFree, 'PX', math.max(1, nextFree - now) + 3600000)
out[#out + 1] = -1
for _, h in ipairs(full) do out[#out + 1] = h end
return out
```

**`sendGuard`** runs at send time and checks the **actual** hour of sending:

```lua
-- KEYS[1] = sent:{senderId}:{epochHour of now}; ARGV[1] = emailId, ARGV[2] = limit, ARGV[3] = ttlSec
-- Returns 0 if the hour is full, otherwise the hour's send count including this email (-1 for an email already counted)
if redis.call('SISMEMBER', KEYS[1], ARGV[1]) == 1 then return -1 end  -- a retry of an email already counted
if redis.call('SCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('SADD', KEYS[1], ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[3])
return redis.call('SCARD', KEYS[1])
```

When the returned count equals `limit`, this email used the hour's last send, and the worker sends the send-time Slack alert (§8). A retry returns -1, so it can't fire the alert a second time.

It uses a SET rather than a counter, so an SMTP retry of the same email doesn't count twice. Normally it never trips, because the allocator already placed at most `limit` emails in each hour. It exists for degraded cases: Redis lost ledger keys (the AOF 1 s window), the limit was lowered after scheduling, or a retry's backoff pushed an email into a full hour.

**Shared allocator for multiple campaigns.** The ledger is keyed by sender only, so every campaign on a sender draws from the same timeline and the same hourly buckets:
- Each reservation advances `nextFree` by its own campaign's `gap`, so the gap after an email is the gap of that email's campaign.
- Each reservation checks the bucket against its own campaign's `limit`. A campaign never places an email into an hour that already holds that many sends from any campaign on the sender. So no hour ever exceeds the largest limit among the campaigns using it, and never exceeds `MAX_EMAILS_PER_HOUR_PER_SENDER`.
- Two campaigns scheduled at the same moment interleave chunk by chunk, but each one's own slots stay strictly increasing.

**Order guarantee with `WORKER_CONCURRENCY > 1`.** Yes, order is guaranteed, because it is fixed before any worker runs:
1. Slots are assigned at schedule time, in `sequence` order, by a single-threaded Lua script. For one sender they are strictly increasing, at least `gap ≥ 1 ms` apart.
2. Each job is a delayed job keyed by its slot. BullMQ promotes delayed jobs to waiting in timestamp order, and workers take waiting jobs from the head of the queue. So job *k+1* can't be taken before job *k*, however many workers there are.
3. Workers never reserve or reorder on the normal path; they only send.

What this promises is **dispatch order** (the SMTP call for *k* starts before *k+1*). **Completion order** also holds whenever the gap is longer than an SMTP call (default gap 2 s, while Ethereal sends take well under 1 s). It holds unless workers are so backlogged that two of a sender's jobs are overdue at the same time; then they start in order but may finish within milliseconds of each other in either order.

Order is deliberately given up only in two degraded cases, and nothing is dropped in either:
- An SMTP failure retries with backoff, so the failed email goes out after later ones.
- A safety-net trip puts the email behind every slot already reserved.

## 6. Minimum delay between sends

`allocateSlots` enforces it per sender: consecutive slots are at least `gap = max(campaign.delayBetweenMs, MIN_DELAY_BETWEEN_EMAILS_MS)` apart. This is the primary control.

A safety net sits on top: the BullMQ worker option `limiter: { max: GLOBAL_RATE_MAX, duration: GLOBAL_RATE_DURATION_MS }`, which is shared by every worker on the queue.

| | Per-sender slots (Lua) | Global BullMQ limiter |
|---|---|---|
| Scope | One sender | The whole queue, all senders |
| Precision | Exact spacing per sender, decided at schedule time | Coarse throughput cap |
| Cost | 1 Lua call per 500 emails | Free (built in) |
| Covers | A sender's SMTP etiquette | Bursts across many senders, overdue backlogs after downtime, bugs |

The global limiter can't do per-sender spacing (per-group limits are a BullMQ Pro feature), so it is set loosely, for example 50 jobs/s. If it were set to the per-sender gap, every sender would be throttled together. Its main job is the case right after downtime: many slots are overdue at once, and without it the workers would burst them all.

## 7. 1000+ emails at once

Config: `MAX_EMAILS_PER_HOUR_PER_SENDER=200`, `MIN_DELAY_BETWEEN_EMAILS_MS=2000`, `WORKER_CONCURRENCY=5`. One sender, a campaign of 1000 recipients, `startTime=10:00:00Z`, `delayBetweenMs=0` (all due at the same moment).

**At schedule time (09:50):** 2 `allocateSlots` calls (500 each), 1 transaction (1 campaign row + 1 × 1000-row insert), 2 × `addBulk(500)`. One Slack alert per full hour (10, 11, 12 and 13). All of this takes well under a second. The slots, computed now and stored in `Email.scheduledAt`:

| Emails | Hour window | Slots | Initial status |
|---|---|---|---|
| 1–200 | 10:00 | 10:00:00 → 10:06:38 (every 2 s) | scheduled |
| 201–400 | 11:00 | 11:00:00 → 11:06:38 | rate_limited_delayed |
| 401–600 | 12:00 | 12:00:00 → 12:06:38 | rate_limited_delayed |
| 601–800 | 13:00 | 13:00:00 → 13:06:38 | rate_limited_delayed |
| 801–1000 | 14:00 | 14:00:00 → 14:06:38 | rate_limited_delayed |

**At send time:** each job becomes due at its own slot, 2 s after the previous one, and a single worker picks it up and sends it. The other 4 workers stay free for other senders. There are no moves, no reordering and no failures, and the last email goes out at 14:06:38. Each hour holds exactly 200 sends, so `sendGuard` never trips.

**Same thing with `delayBetweenMs=10000`:** `dueAt_k = 10:00 + 10k s`.
- Emails 1–200 get 10:00:00–10:33:10.
- Email 201 (due 10:33:20) finds hour 10 full and gets 11:00:00. Emails 202–400 get 11:00:10–11:33:10.
- Email 401 (due 11:06:40) finds hour 11 full and gets 12:00:00.
- Emails 801–1000 get 14:00:00–14:33:10.

Every slot is later than the one before.

**After a 2-hour outage (workers down 10:00–12:00, Redis up):** at boot, reconciliation finds emails 1–400 overdue. It re-slots them in `sequence` order with due time = now (12:00:05). The ledger's `nextFree` is already past 14:06:38 and hours 12–14 hold 200 reservations each, so:
- Emails 1–200 get 15:00:00–15:06:38.
- Emails 201–400 get 16:00:00–16:06:38.
- Emails 401–1000 keep their original slots (hours 12–14).

Every hour holds at most 200 sends, spaced 2 s apart. Nothing is released all at once, dropped, or sent twice. Order holds within the re-slotted group, but emails that missed their hour go out after the ones that didn't. The alternative, shifting every later email back, would delay the whole campaign by the length of the outage. If you'd rather keep strict order across an outage, reconciliation can re-slot *every* pending email of an affected sender instead; that is the same code with a different `WHERE`.

**Many senders at once:** each sender has its own ledger, so they don't block each other. Total throughput is limited by `WORKER_CONCURRENCY` × replicas and the global limiter.

## 8. Slack

**Connect (OAuth v2):**
1. `GET /api/slack/connect` (logged in): create a random `state`, store `SET oauth:slack:{state} {userId} EX 600`, and redirect to `https://slack.com/oauth/v2/authorize?client_id=…&scope=incoming-webhook&redirect_uri=…&state=…`. The user picks a channel in Slack.
2. `GET /api/slack/callback?code&state`: `GETDEL` the state (this rejects missing, expired or reused values, which blocks CSRF), then `POST https://slack.com/api/oauth.v2.access` with `client_id`, `client_secret`, `code` and `redirect_uri`. Check `ok`, then upsert `SlackConnection { webhookUrl: incoming_webhook.url, channel: incoming_webhook.channel, teamName: team.name }` and redirect to the dashboard.
3. `DELETE /api/slack` disconnects. The webhook URL is a secret: the API returns only `teamName` and `channel`.

**Two triggers, each deduped separately, once per sender per hour window:**

| Trigger | Where | Dedupe key | Message |
|---|---|---|---|
| **Planning:** `allocateSlots` returns full hours, meaning it had to push an email into a later window because the current one was full | API at schedule time (§3 step 5); worker on the safety-net, late-job and reconciliation paths (§4) | `slack:notified:plan:{senderId}:{hour}` | "Sender X is at its limit of N/h for 10:00–11:00 UTC; M emails moved to later windows." |
| **Real send:** `sendGuard` returns `limit`, meaning the hour's last allowed email is about to go out | Worker | `slack:notified:sent:{senderId}:{hour}` | "Sender X has now sent N/N for 10:00–11:00 UTC; further emails wait for the next hour." |

**Notify (`notifyHourlyLimit(kind, senderId, hour, text)`):**
1. `SET slack:notified:{kind}:{senderId}:{hour} 1 NX EX 7200`. If the key already exists, stop: one alert per kind, per sender, per hour window, across all API and worker processes.
2. Load the sender owner's `SlackConnection`. If there is none, stop quietly (this is the "not connected" case).
3. `fetch(webhookUrl, { method: "POST", body: { text }, signal: AbortSignal.timeout(5000) })`.
4. Handle the result:
   - `2xx`: done.
   - `no_service`, `no_active_hooks`, `channel_not_found`, `channel_is_archived`, `action_prohibited`, `team_disabled`, `invalid_token`: the webhook is revoked or dead. Delete the `SlackConnection` and log it, so the UI shows "Not connected".
   - A network error, timeout or `5xx`: `DEL` the dedupe key so the next trigger tries again, and log it.
5. The whole call runs in `try/catch` and never throws into the request or the processor, so a Slack outage can't delay or fail scheduling or sending.

**Live demo (limit 5/h):** connect Slack, then schedule a campaign with `hourlyLimit: 5`, `delayBetweenMs: 2000` and 8 recipients. The planning message arrives **immediately**. About 8 s later, when email 5 goes out, the real-send message arrives. The dashboard shows emails 1–5 `sent` and 6–8 `rate_limited_delayed` at the next hour. Scheduling again into the same hour sends no further messages (dedupe). Use another hour or another sender to repeat the demo.

## 9. Elasticsearch

- Index `emails`, document id = `email.id`, so re-indexing overwrites instead of duplicating. Mapping: `userId`, `campaignId`, `status` and `recipient.keyword` as `keyword`; `subject`, `body` and `recipient` as `text`; `scheduledAt` and `sentAt` as `date`.
- Writes go out on schedule (bulk) and on every status change (partial update). They are best-effort: Postgres is the truth, and `npm run reindex` rebuilds the index from the DB.
- `GET /api/emails/search?q=&status=&from=&to=&page=` (zod-validated) runs a `bool` query: `multi_match` on subject, body and recipient, plus filters on `status` and the date range. It **always** filters on the caller's `userId`.

## 10. Config (`backend/src/config.ts`, zod-parsed env, fails fast at boot)

`DATABASE_URL`, `REDIS_URL`, `ELASTIC_URL`, `PORT`, `FRONTEND_URL`, `BACKEND_PUBLIC_URL`, `SESSION_SECRET`, `SENDER_SECRET_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `WORKER_CONCURRENCY` (default 5), `MIN_DELAY_BETWEEN_EMAILS_MS` (default 2000, min 1), `MAX_EMAILS_PER_HOUR_PER_SENDER` (default 200), `GLOBAL_RATE_MAX` (default 50), `GLOBAL_RATE_DURATION_MS` (default 1000).

## Decisions (approved)

1. A per-sender slot allocator replaces per-window offset counters. Slots are reserved at schedule time in sequence order; `sendGuard` runs as a safety net at send time.
2. `Email.sequence`; UUID ids (also used as BullMQ jobIds).
3. Rate-limit keys use the epoch hour (the same window as UTC `yyyyMMddHH`).
4. `processing` is set only right before SMTP. A send interrupted by a crash becomes `failed` ("interrupted during send, delivery unknown"), never resent automatically (at-most-once).
5. Google OAuth lives in the backend (`google-auth-library` plus a signed httpOnly cookie).
6. Sender SMTP passwords are encrypted at rest with `SENDER_SECRET_KEY`.
