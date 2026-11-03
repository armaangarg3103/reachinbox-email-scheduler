# Restart test

Goal: emails scheduled for the future still go out **on time and exactly once** after the API and the worker are killed and restarted.

## Automated (about 4.5 minutes)

```bash
docker compose up -d --wait
cd backend
npm run restart-test
```

The script starts its own API (port 4100), worker and a local SMTP sink that counts deliveries per `Message-ID`. It then:

1. Schedules 10 emails, the first due in 150 s, 5 s apart.
2. After 15 s, `SIGKILL`s the API and the worker (a crash, no graceful shutdown).
3. Waits 30 s, then starts both again (boot reconciliation runs).
4. Waits for all 10 to be sent and checks: none sent before the kill or before its time, every email sent within 10 s of its reserved slot, and the SMTP server received each `Message-ID` exactly once (10 messages in total).

It exits non-zero if any check fails and deletes its own data.

## Manual (for the demo recording)

1. Run the API and worker (`npm run dev`, `npm run dev:worker`), log in, and compose a campaign from the dashboard with a start time 2-3 minutes ahead and a 10 s delay.
2. Open the **Scheduled** tab: the emails show as `scheduled`. Bull Board shows them in the delayed column.
3. Kill both processes (close the terminals, or `taskkill /F /IM node.exe` for the two backend terminals only).
4. Start them again. The delayed jobs are still in Redis (AOF); reconciliation re-adds any that are missing.
5. At the scheduled time the rows flip to **Sent**, once each. The worker log prints one Ethereal preview URL per email, and no email appears twice.

## Result

See the final summary of the run in the session notes / README ("Proving the guarantees").
