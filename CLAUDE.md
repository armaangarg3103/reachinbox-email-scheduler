# ReachInbox Email Scheduler

Hiring assignment: production-grade email scheduler + dashboard. 48h deadline.

## Stack (fixed)

- TypeScript everywhere.
- Backend: Express.js, BullMQ + Redis, PostgreSQL via Prisma, Nodemailer with Ethereal SMTP, Elasticsearch (official `@elastic/elasticsearch` client), Bull Board.
- Frontend: Next.js (App Router) + Tailwind + TypeScript.
- Infra: docker-compose.

## Layout

```
/backend
/frontend
docker-compose.yml
README.md
```

## Non-negotiable requirements

Never simplify these away, even in minimal/lazy mode.

- **No cron of any kind**: no crontab, node-cron, agenda, or setInterval-based schedulers. Scheduling uses BullMQ delayed jobs only.
- **Persistence**: after a restart, future emails still send on time. Nothing is re-sent or restarted.
- **Idempotency**: an email is never sent twice. `jobId` = email DB id, and the worker checks DB status and takes a Redis lock before the SMTP send.
- **Rate limits are configurable** from env/config and stored in Redis so they hold across multiple workers: worker concurrency, minimum delay between sends, and emails-per-hour per sender.
- **Hourly limit hit**: never drop or fail jobs. Reschedule them into the next hour window and keep their order.
- **Slack**: OAuth per user. Send a real Slack message when a sender hits the hourly limit. Do not crash if the user has not connected Slack.
- **Elasticsearch**: index scheduled and sent emails, and expose a search API.
- **Bull Board**: live dashboard.
- **Google OAuth**: real login.

## Code rules

- Put a short comment before every function saying what it does and how it works.
- Check current docs (Context7 MCP) for BullMQ, Prisma, Slack API, Elasticsearch and Next.js before using their APIs.
- Strict TypeScript, no `any`. Validate request bodies with zod.
- Small, readable modules. No dead code.
- Centralized config in `backend/src/config.ts`, read from env.
- Never commit secrets. Provide `.env.example` files.
- After each phase, run typecheck and tests and fix failures before calling the phase done.
