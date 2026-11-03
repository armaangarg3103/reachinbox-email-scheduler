import { Redis, type RedisOptions } from "ioredis";
import { config } from "./config.js";

// Opens a new ioredis connection to REDIS_URL. BullMQ workers must pass { maxRetriesPerRequest: null };
// producers keep the default so an API request fails fast instead of hanging while Redis is down.
export function createRedis(options: RedisOptions = {}): Redis {
  return new Redis(config.REDIS_URL, options);
}
