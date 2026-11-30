const APP_URL = Deno.env.get("APP_URL") ?? "";
const APP_ORIGINS = new Set(
  APP_URL.split(",").map((origin) => origin.trim()).filter(Boolean),
);
const BUILTIN_ORIGINS = new Set([
  "https://dincharya.co.in",
  "https://www.dincharya.co.in",
  "https://dincharya-daily.netlify.app",
]);

export function corsHeaders(req: Request, methods = "GET, POST, OPTIONS"): Record<string, string> {
  const origin = req.headers.get("Origin");
  const allowed = origin && (
    BUILTIN_ORIGINS.has(origin) ||
    APP_ORIGINS.has(origin) ||
    /^https:\/\/deploy-preview-\d+--dincharya-daily\.netlify\.app$/.test(origin)
  );
  // Echo only a known origin. A stale APP_URL must never make browsers accept
  // responses from the wrong host or cause the production site to fail CORS.
  const allowOrigin = origin ? (allowed ? origin : null) : (APP_ORIGINS.values().next().value || "*");
  return {
    ...(allowOrigin ? {"Access-Control-Allow-Origin": allowOrigin} : {}),
    "Access-Control-Allow-Headers": "content-type, authorization, apikey",
    "Access-Control-Allow-Methods": methods,
    "Vary": "Origin",
  };
}
