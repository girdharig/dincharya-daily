// CORS allowlist shared by every browser-facing function.
// APP_URL may hold several origins separated by commas.
const APP_ORIGINS = new Set(
  (Deno.env.get("APP_URL") ?? "").split(",").map((origin) => origin.trim().replace(/\/+$/, "")).filter(Boolean),
);
// The site moved from Netlify to Cloudflare Pages. If you add a staging or preview origin, list it
// in the APP_URL secret (comma-separated) rather than here.
const BUILTIN_ORIGINS = new Set([
  "https://dincharya.co.in",
  "https://www.dincharya.co.in",
]);

export function corsHeaders(req: Request, methods = "GET, POST, OPTIONS"): Record<string, string> {
  const origin = req.headers.get("Origin");
  const allowed = !!origin && (BUILTIN_ORIGINS.has(origin) || APP_ORIGINS.has(origin));
  // Echo only a known origin. Requests with no Origin header (mail clients doing one-click
  // unsubscribe, webhooks, curl) don't need CORS at all, so they get no allow-origin header.
  return {
    ...(allowed ? { "Access-Control-Allow-Origin": origin! } : {}),
    "Access-Control-Allow-Headers": "content-type, authorization, apikey",
    "Access-Control-Allow-Methods": methods,
    "Vary": "Origin",
  };
}
