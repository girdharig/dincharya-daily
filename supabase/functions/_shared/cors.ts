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
  return {
    "Access-Control-Allow-Origin": origin ? (allowed ? origin : "") : (APP_URL || "*"),
    "Access-Control-Allow-Headers": "content-type, authorization, apikey",
    "Access-Control-Allow-Methods": methods,
    "Vary": "Origin",
  };
}
