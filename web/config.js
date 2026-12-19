// The publishable key is safe to expose: row-level security limits it to reading reviewed content.
window.APP_CONFIG = {
  SUPABASE_URL: "https://eyfrpfstkcthxmhfiwpd.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_SVp8opK4C-O3v2pjBYEDTw_anXwup5e",
  FUNCTIONS_URL: "https://eyfrpfstkcthxmhfiwpd.supabase.co/functions/v1",
  // Cloudflare Turnstile site key (public). Leave empty until the widget exists in Cloudflare;
  // set it together with the TURNSTILE_SECRET function secret.
  TURNSTILE_SITE_KEY: ""
};
