// One place for URLs the functions put into emails and redirects, so no function carries
// its own hardcoded copy (a stale copy is what breaks links after a hosting move).
const first = (v: string) => v.split(",").map((s) => s.trim()).filter(Boolean)[0] ?? "";

/** Public site URL, no trailing slash. First entry of APP_URL, else the production domain. */
export const APP_URL = (first(Deno.env.get("APP_URL") ?? "") || "https://dincharya.co.in").replace(/\/+$/, "");

/** Base URL of the Edge Functions, no trailing slash. Derived from SUPABASE_URL unless overridden. */
export const FUNCTIONS_URL = (Deno.env.get("FUNCTIONS_URL") || `${Deno.env.get("SUPABASE_URL") ?? ""}/functions/v1`).replace(/\/+$/, "");
