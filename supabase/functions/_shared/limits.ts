import { db } from "./db.ts";

/**
 * Counts one hit against `key` in a fixed window and says whether the caller is still
 * within `max`. Backed by the take_rate_limit() SQL function so concurrent requests can't
 * race past the limit. If the limiter itself fails, `failOpen` decides what happens:
 * true for public forms (don't lock real people out), false for anything that guards a
 * secret (admin login).
 */
export async function allow(key: string, windowSeconds: number, max: number, failOpen = true): Promise<boolean> {
  const { data, error } = await db.rpc("take_rate_limit", { p_key: key, p_window_seconds: windowSeconds, p_max: max });
  if (error) {
    console.error("rate limiter error", error.message);
    return failOpen;
  }
  return data === true;
}
