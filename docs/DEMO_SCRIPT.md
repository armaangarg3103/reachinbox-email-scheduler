# 5-minute demo recording plan

Setup before recording: Docker up, API + worker + frontend running, a tunnel running with Slack already configured (README, "Slack app"), a 20-row `recipients.csv` ready, a Slack channel visible in a second window, a terminal in `backend/` ready for the load test.

| Time | Screen | Say / do |
|---|---|---|
| 0:00-0:30 | Login page | "Real Google OAuth." Click **Sign in with Google**; land on the dashboard. Point at the avatar, name and email in the sidebar. |
| 0:30-1:00 | Sidebar | Click **Connect Slack**, pick the channel, come back with the "Slack connected" toast and the Connected status. "Per-user OAuth; no connection just means no alert, never an error." |
| 1:00-2:00 | Compose modal | Click **Compose New Email**. Subject and body, **Upload List** with the CSV: show "detected" and "invalid" counts. Choose a sender, start time a minute ahead, delay 5 s, hourly limit 5. Click **Schedule**; success toast. |
| 2:00-2:30 | Scheduled tab | Rows appear with scheduled time and status; the 5 s auto-refresh updates them. Try the search box (Elasticsearch). |
| 2:30-3:00 | Bull Board | Open the **Queue dashboard** link: delayed jobs, then active and completed as they run. "jobId equals the email id, which is what makes sends idempotent." |
| 3:00-3:30 | Sent tab | Rows move to Sent. Open an Ethereal preview URL from the worker log. Because the limit is 5, some rows show **rate_limited_delayed** with a time in the next hour: "rescheduled, not dropped." |
| 3:30-4:15 | Kill / restart | Schedule 5 more emails 2 minutes ahead. Kill the API and worker terminals, start them again. Show the jobs still in Bull Board, then watch them send on time, once each. (Or show the recorded output of `npm run restart-test`.) |
| 4:15-5:00 | Load test + Slack | Run `LOAD_USER_EMAIL=<your email> npm run load-test`. 1000 emails across 2 senders with a cap of 50 per hour: the Slack message arrives ("sender hit its hourly limit"), then the PASS lines: 50 sent per sender, 900 rescheduled, every delivery counted exactly once. |

Closing line: "No cron, Redis delayed jobs only; limits live in Redis so they hold across workers; the worker never sends twice."
