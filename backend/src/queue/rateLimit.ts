import { createRedis } from "../redis.js";

// Shared command connection for locks and rate-limit scripts (separate from BullMQ's own connections).
export const redis = createRedis();

export const HOUR_MS = 60 * 60 * 1000;

// KEYS[1] = sent:{sender}:{hour}  (SET of email ids sent in that hour)
// KEYS[2] = overflow:{sender}:{hour+1}  (how many emails were pushed into the next window)
// ARGV = emailId, limit, ttlSec. Returns {1, count} when allowed ({1, 0} for an email already counted),
// or {0, n} when the hour is full, n = this email's 1-based position in the next window's overflow queue.
const HOURLY_GATE = `
if redis.call('SISMEMBER', KEYS[1], ARGV[1]) == 1 then return {1, 0} end
if redis.call('SCARD', KEYS[1]) < tonumber(ARGV[2]) then
  redis.call('SADD', KEYS[1], ARGV[1])
  redis.call('EXPIRE', KEYS[1], ARGV[3])
  return {1, redis.call('SCARD', KEYS[1])}
end
local n = redis.call('INCR', KEYS[2])
redis.call('EXPIRE', KEYS[2], ARGV[3])
return {0, n}`;

// KEYS[1] = slot:{sender} (next free send time). ARGV = nowMs, gapMs. Returns the reserved slot.
const RESERVE_SLOT = `
local now, gap = tonumber(ARGV[1]), tonumber(ARGV[2])
local slot = math.max(now, tonumber(redis.call('GET', KEYS[1]) or '0'))
redis.call('SET', KEYS[1], slot + gap, 'PX', slot - now + gap + 3600000)
return slot`;

// Deletes the lock only if we still own it, so an expired-and-retaken lock is never released by the old holder.
const RELEASE_LOCK = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0`;

// Atomically counts an email against its sender's hour, or queues it for the next window when the hour is full.
export async function hourlyGate(senderId: string, hour: number, emailId: string, limit: number) {
  const [allowed, n] = (await redis.eval(
    HOURLY_GATE, 2, `sent:${senderId}:${hour}`, `overflow:${senderId}:${hour + 1}`, emailId, limit, 3 * 3600,
  )) as [number, number];
  return { allowed: allowed === 1, n };
}

// Atomically reserves the sender's next send slot, at least gapMs after the previous one.
export async function reserveSlot(senderId: string, nowMs: number, gapMs: number): Promise<number> {
  return Number(await redis.eval(RESERVE_SLOT, 1, `slot:${senderId}`, nowMs, gapMs));
}

// Takes the per-email send lock; returns false if another worker holds it.
export async function acquireLock(emailId: string, owner: string): Promise<boolean> {
  return (await redis.set(`lock:email:${emailId}`, owner, "PX", 60_000, "NX")) === "OK";
}

// Releases the per-email send lock if `owner` still holds it.
export async function releaseLock(emailId: string, owner: string): Promise<void> {
  await redis.eval(RELEASE_LOCK, 1, `lock:email:${emailId}`, owner);
}

// True while some worker holds the send lock for this email.
export async function isLocked(emailId: string): Promise<boolean> {
  return (await redis.exists(`lock:email:${emailId}`)) === 1;
}
