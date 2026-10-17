import { createClient, SupabaseClient } from "jsr:@supabase/supabase-js@2";

export type Severity = "INFO" | "WARN" | "ERROR" | "CRITICAL";

export interface LogEventParams {
  event_type: string;
  severity: Severity;
  workflow_id?: string;
  request_id: string;
  function_name: string;
  user_id?: string;
  merchant_id?: string;
  customer_id?: string;
  session_id?: string;
  resource_type?: string;
  resource_id?: string;
  metadata?: Record<string, unknown>;
}

let _client: SupabaseClient | null = null;

function getClient(): SupabaseClient {
  if (_client) return _client;
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRoleKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY env vars");
  }
  _client = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  return _client;
}

export async function log_event(params: LogEventParams): Promise<void> {
  try {
    const client = getClient();
    const { error } = await client.from("nx_logs").insert({
      event_type: params.event_type,
      severity: params.severity,
      workflow_id: params.workflow_id ?? null,
      request_id: params.request_id,
      function_name: params.function_name,
      user_id: params.user_id ?? null,
      merchant_id: params.merchant_id ?? null,
      customer_id: params.customer_id ?? null,
      session_id: params.session_id ?? null,
      resource_type: params.resource_type ?? null,
      resource_id: params.resource_id ?? null,
      metadata: params.metadata ?? {},
    });

    if (error) {
      console.error("[log_event] insert failed:", error.message, {
        event_type: params.event_type,
        request_id: params.request_id,
      });
    }
  } catch (err) {
    console.error("[log_event] unexpected failure:", err, {
      event_type: params?.event_type,
      request_id: params?.request_id,
    });
  }
}
