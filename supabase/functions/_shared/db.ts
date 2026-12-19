import { createClient } from "npm:@supabase/supabase-js@2";

/** Service-role client. Edge Functions only; never ship this key to a browser. */
export const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
